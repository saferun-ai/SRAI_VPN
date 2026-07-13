from __future__ import annotations

from collections import Counter
from datetime import UTC, datetime
from decimal import Decimal, InvalidOperation
from functools import lru_cache

from ..catalog.service import CatalogService, get_catalog_service
from ..common.models import Plan, utc_now_iso
from ..dispatch_control.models import ExitNode, Order, SubscriptionSummary, WalletSession
from ..dispatch_control.store import DispatchControlStore, get_dispatch_control_store
from ..exit_registry.service import ExitRegistryService, get_exit_registry_service
from ..identity.service import IdentityService, get_identity_service
from ..subscriptions.service import SubscriptionService, get_subscription_service


def _count_by_status(items: list[object], attr_name: str) -> dict[str, int]:
    counter: Counter[str] = Counter()
    for item in items:
        counter[str(getattr(item, attr_name))] += 1
    return dict(sorted(counter.items()))


def _decimal_or_zero(value: str) -> Decimal:
    try:
        return Decimal(value)
    except (InvalidOperation, TypeError):
        return Decimal("0")


def _parse_iso_timestamp(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None


class AdminService:
    def __init__(
        self,
        *,
        store: DispatchControlStore,
        catalog_service: CatalogService,
        identity_service: IdentityService,
        subscription_service: SubscriptionService,
        exit_registry_service: ExitRegistryService,
    ) -> None:
        self.store = store
        self.catalog_service = catalog_service
        self.identity_service = identity_service
        self.subscription_service = subscription_service
        self.exit_registry_service = exit_registry_service

    def require_admin_session(self, session_id: str, wallet_address: str | None = None) -> WalletSession:
        return self.identity_service.require_admin_session(session_id, wallet_address)

    def get_session_snapshot(self, session_id: str, wallet_address: str | None = None) -> dict[str, object]:
        session = self.require_admin_session(session_id, wallet_address)
        return {
            "session": session.model_dump(),
            "capabilities": [
                "manage_plans",
                "manage_exit_nodes",
                "manage_users",
                "inspect_orders",
                "inspect_subscriptions",
                "inspect_dashboard",
            ],
        }

    def dashboard_snapshot(self) -> dict[str, object]:
        plans = self.catalog_service.list_plans(include_inactive=True)
        exit_nodes = self.exit_registry_service.list_exit_nodes()
        orders = self.subscription_service.list_orders()
        subscriptions = self.subscription_service.list_subscriptions()
        users = self.list_users()
        plan_index = {plan.id: plan for plan in plans}
        confirmed_ivpn = sum(
            (_decimal_or_zero(plan_index[order.plan_id].price_amount) for order in orders if order.status == "confirmed" and order.plan_id in plan_index),
            Decimal("0"),
        )
        return {
            "generated_at": utc_now_iso(),
            "counts": {
                "users": len(users),
                "orders": len(orders),
                "subscriptions": len(subscriptions),
                "active_subscriptions": sum(1 for item in subscriptions if item.status == "active"),
                "exit_nodes": len(exit_nodes),
                "active_exit_nodes": sum(1 for item in exit_nodes if item.status == "active"),
                "plans": len(plans),
                "active_plans": sum(1 for item in plans if item.status == "active"),
            },
            "orders_by_status": _count_by_status(orders, "status"),
            "subscriptions_by_status": _count_by_status(subscriptions, "status"),
            "exit_nodes_by_status": _count_by_status(exit_nodes, "status"),
            "plans_by_status": _count_by_status(plans, "status"),
            "settlement": {
                "confirmed_orders": sum(1 for item in orders if item.status == "confirmed"),
                "confirmed_ivpn_amount": format(confirmed_ivpn.normalize(), "f") if confirmed_ivpn != 0 else "0",
            },
            "storage": self.store.get_storage_status(),
        }

    def list_users(self) -> list[dict[str, object]]:
        sessions = self.identity_service.list_wallet_sessions()
        orders = self.subscription_service.list_orders()
        subscriptions = self.subscription_service.list_subscriptions()
        now = datetime.now(UTC)
        wallets = set(self.identity_service.admin_wallets)
        wallets.update(item.wallet_address for item in sessions)
        wallets.update(item.wallet_address for item in orders)
        wallets.update(item.wallet_address for item in subscriptions)

        result: list[dict[str, object]] = []
        for wallet in sorted(wallets):
            wallet_sessions = [item for item in sessions if item.wallet_address == wallet]
            wallet_orders = [item for item in orders if item.wallet_address == wallet]
            wallet_subscriptions = [item for item in subscriptions if item.wallet_address == wallet]
            result.append(
                {
                    "wallet_address": wallet,
                    "role": self.identity_service.resolve_human_role(wallet),
                    "session_count": len(wallet_sessions),
                    "active_session_count": sum(
                        1
                        for item in wallet_sessions
                        if (_parse_iso_timestamp(item.expires_at) or now) > now
                    ),
                    "order_count": len(wallet_orders),
                    "confirmed_order_count": sum(1 for item in wallet_orders if item.status == "confirmed"),
                    "subscription_count": len(wallet_subscriptions),
                    "active_subscription_count": sum(1 for item in wallet_subscriptions if item.status == "active"),
                    "last_session_at": wallet_sessions[0].created_at if wallet_sessions else None,
                    "last_order_at": wallet_orders[0].created_at if wallet_orders else None,
                    "last_subscription_at": wallet_subscriptions[0].created_at if wallet_subscriptions else None,
                }
            )
        result.sort(
            key=lambda item: (
                0 if item["role"] == "admin" else 1,
                -(
                    _parse_iso_timestamp(
                        str(item["last_subscription_at"] or item["last_order_at"] or item["last_session_at"] or "")
                    ).timestamp()
                    if _parse_iso_timestamp(
                        str(item["last_subscription_at"] or item["last_order_at"] or item["last_session_at"] or "")
                    )
                    else 0
                ),
            )
        )
        return result

    def get_user(self, wallet_address: str) -> dict[str, object] | None:
        normalized_wallet = wallet_address.strip().lower()
        users = {item["wallet_address"]: item for item in self.list_users()}
        if normalized_wallet not in users:
            return None
        sessions = [item.model_dump() for item in self.identity_service.list_wallet_sessions() if item.wallet_address == normalized_wallet]
        orders = [item.model_dump() for item in self.subscription_service.list_orders(normalized_wallet)]
        subscriptions = [item.model_dump() for item in self.subscription_service.list_subscriptions(normalized_wallet)]
        return {
            "summary": users[normalized_wallet],
            "sessions": sessions,
            "orders": orders,
            "subscriptions": subscriptions,
        }

    def list_orders(self) -> list[Order]:
        return self.subscription_service.list_orders()

    def list_subscriptions(self) -> list[SubscriptionSummary]:
        return self.subscription_service.list_subscriptions()

    def list_exit_nodes(self, status: str | None = None) -> list[ExitNode]:
        return self.exit_registry_service.list_exit_nodes(status)

    def register_exit_node(self, payload) -> ExitNode:
        return self.exit_registry_service.register_exit_node(payload)

    def disable_exit_node(self, node_id: str) -> ExitNode | None:
        return self.exit_registry_service.disable_exit_node(node_id)

    def list_plans(self) -> list[Plan]:
        return self.catalog_service.list_plans(include_inactive=True)

    def upsert_plan(self, plan: Plan) -> Plan:
        return self.catalog_service.upsert_plan(plan)

    def set_plan_status(self, plan_id: str, status: str) -> Plan:
        return self.catalog_service.set_plan_status(plan_id, status)


@lru_cache(maxsize=1)
def get_admin_service() -> AdminService:
    return AdminService(
        store=get_dispatch_control_store(),
        catalog_service=get_catalog_service(),
        identity_service=get_identity_service(),
        subscription_service=get_subscription_service(),
        exit_registry_service=get_exit_registry_service(),
    )
