from __future__ import annotations

from functools import lru_cache

from ..dispatch_control.models import (
    Order,
    SubscriptionFeedResponse,
    SubscriptionRegistrationPayload,
    SubscriptionSummary,
    TokenAuthRecord,
    VpnConsumeRecord,
)
from ..dispatch_control.store import DispatchControlStore, get_dispatch_control_store


class SubscriptionService:
    def __init__(self, store: DispatchControlStore) -> None:
        self.store = store

    def list_orders(self, wallet_address: str | None = None) -> list[Order]:
        return self.store.list_orders(wallet_address)

    def get_order(self, order_id: str) -> Order | None:
        return self.store.get_order(order_id)

    def list_subscriptions(self, wallet_address: str | None = None) -> list[SubscriptionSummary]:
        return self.store.list_subscriptions(wallet_address)

    def get_subscription(self, subscription_id: str) -> SubscriptionSummary | None:
        return self.store.get_subscription(subscription_id)

    def get_subscription_feed(self, subscription_id: str, access: str) -> SubscriptionFeedResponse:
        return self.store.get_subscription_feed(subscription_id, access)

    def rotate_subscription_token(self, subscription_id: str) -> SubscriptionSummary:
        return self.store.rotate_subscription_token(subscription_id)

    def get_subscription_registration(self, subscription_id: str) -> SubscriptionRegistrationPayload | None:
        return self.store.get_subscription_registration(subscription_id)

    def verify_token_record(self, token: str) -> TokenAuthRecord:
        return self.store.verify_token_record(token)

    def get_vpn_consume_by_provider_payment_id(self, provider_payment_id: str) -> VpnConsumeRecord | None:
        return self.store.get_vpn_consume_by_provider_payment_id(provider_payment_id)

    def get_vpn_consume_by_tx_hash(self, tx_hash: str) -> VpnConsumeRecord | None:
        return self.store.get_vpn_consume_by_tx_hash(tx_hash)


@lru_cache(maxsize=1)
def get_subscription_service() -> SubscriptionService:
    return SubscriptionService(get_dispatch_control_store())
