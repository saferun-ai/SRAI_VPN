from __future__ import annotations

from functools import lru_cache

from ..catalog.service import CatalogService, get_catalog_service
from ..dispatch_control.models import Order, PaymentQuote, PaymentVerification, SubscriptionRegistrationPayload, SubscriptionSummary
from ..dispatch_control.store import DispatchControlStore, get_dispatch_control_store
from ..dispatch_control.traffic_bridge import register_subscription_with_traffic_server
from ..payments.service import PaymentService, PaymentVerificationError, get_payment_service


class CommerceService:
    def __init__(
        self,
        store: DispatchControlStore,
        catalog_service: CatalogService,
        payment_service: PaymentService,
    ) -> None:
        self.store = store
        self.catalog_service = catalog_service
        self.payment_service = payment_service

    def prepare_order(self, *, wallet_address: str, plan_id: str) -> tuple[Order, PaymentQuote]:
        order = self.store.prepare_order(wallet_address=wallet_address, plan_id=plan_id)
        quote = self.payment_service.get_payment_quote(self.catalog_service.get_plan(plan_id), order=order)
        return order, quote

    def submit_order_payment(self, *, order_id: str, tx_hash: str) -> dict[str, object]:
        order = self.store.get_order(order_id)
        if order is None:
            raise ValueError("order not found")
        quote = self.payment_service.get_payment_quote(self.catalog_service.get_plan(order.plan_id), order=order)
        self.store.submit_order_payment(order_id=order_id, tx_hash=tx_hash, quote=quote)
        return self.attempt_order_settlement(order_id)

    def attempt_order_settlement(self, order_id: str) -> dict[str, object]:
        current_order = self.store.get_order(order_id)
        if current_order is None:
            raise ValueError("order not found")

        if not current_order.tx_hash:
            return self._snapshot_result(
                order=current_order,
                payment_verification=None,
                traffic_bridge={"attempted": False, "delivered": False, "error": None},
            )

        quote = self.payment_service.get_payment_quote(
            self.catalog_service.get_plan(current_order.plan_id),
            order=current_order,
        )
        try:
            payment_verification = self.payment_service.verify_order_payment(
                order=current_order,
                quote=quote,
                tx_hash=current_order.tx_hash,
            )
        except PaymentVerificationError as error:
            updated = self.store.record_payment_verification_failure(
                order_id=order_id,
                retryable=self.payment_service.is_retryable_payment_error(error),
                note=str(error),
                confirmations=error.confirmations,
                required_confirmations=error.required_confirmations,
            )
            return self._snapshot_result(
                order=updated,
                payment_verification=None,
                traffic_bridge={"attempted": False, "delivered": False, "error": None},
            )
        except ValueError as error:
            updated = self.store.record_payment_verification_failure(
                order_id=order_id,
                retryable=False,
                note=str(error),
                confirmations=current_order.payment.confirmations,
                required_confirmations=current_order.payment.required_confirmations,
            )
            return self._snapshot_result(
                order=updated,
                payment_verification=None,
                traffic_bridge={"attempted": False, "delivered": False, "error": None},
            )

        confirmed = self.store.confirm_order(
            order_id=order_id,
            tx_hash=current_order.tx_hash,
            payment_verification=payment_verification,
        )

        traffic_registration = confirmed["traffic_registration"]
        traffic_bridge = (
            register_subscription_with_traffic_server(traffic_registration)
            if isinstance(traffic_registration, SubscriptionRegistrationPayload)
            else {"attempted": False, "delivered": False, "error": None}
        )
        updated_order = self.store.record_traffic_registration_result(
            order_id=order_id,
            attempted=bool(traffic_bridge.get("attempted")),
            delivered=bool(traffic_bridge.get("delivered")),
            error=str(traffic_bridge.get("error")) if traffic_bridge.get("error") is not None else None,
        )
        return {
            "order": updated_order or confirmed["order"],
            "subscription": confirmed["subscription"],
            "traffic_registration": traffic_registration,
            "payment_verification": confirmed["payment_verification"],
            "traffic_bridge": traffic_bridge,
        }

    def _snapshot_result(
        self,
        *,
        order: Order,
        payment_verification: PaymentVerification | None,
        traffic_bridge: dict[str, object],
    ) -> dict[str, object]:
        subscription = self.store.get_subscription(order.subscription_id) if order.subscription_id else None
        traffic_registration = (
            self.store.get_subscription_registration(order.subscription_id)
            if order.subscription_id
            else None
        )
        return {
            "order": order,
            "subscription": subscription,
            "traffic_registration": traffic_registration,
            "payment_verification": payment_verification,
            "traffic_bridge": traffic_bridge,
        }


@lru_cache(maxsize=1)
def get_commerce_service() -> CommerceService:
    return CommerceService(
        get_dispatch_control_store(),
        get_catalog_service(),
        get_payment_service(),
    )
