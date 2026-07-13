from __future__ import annotations

from functools import lru_cache

from .models import KickDirectiveInput, SubscriptionRegistration, UsageReportPayload
from .repository import TrafficPolicyRepository, get_traffic_policy_repository


class TrafficPolicyService:
    def __init__(self, repository: TrafficPolicyRepository) -> None:
        self.repository = repository

    def record_usage(self, payload: UsageReportPayload) -> dict[str, object]:
        return self.repository.record_usage(payload)

    def register_subscription(self, payload: SubscriptionRegistration) -> None:
        self.repository.register_subscription(payload)

    def get_policy(self, subscription_id: str):
        return self.repository.get_policy(subscription_id)

    def get_subscription_state(self, subscription_id: str):
        return self.repository.get_subscription_state(subscription_id)

    def get_subscription_states(self, subscription_ids: list[str]):
        return self.repository.get_subscription_states(subscription_ids)

    def get_token_auth_state(self, subscription_id: str, token_id: str):
        return self.repository.get_token_auth_state(subscription_id, token_id)

    def get_token_binding(self, token_id: str):
        return self.repository.get_token_binding(token_id)

    def enqueue_kick_directive(self, payload: KickDirectiveInput):
        return self.repository.enqueue_kick_directive(payload)

    def pull_kick_directives(self, exit_node_id: str, limit: int):
        return self.repository.pull_kick_directives(exit_node_id, limit)

    def ack_kick_directives(self, directive_ids: list[int]) -> int:
        return self.repository.ack_kick_directives(directive_ids)

    def get_storage_status(self) -> dict[str, object]:
        return self.repository.get_storage_status()


@lru_cache(maxsize=1)
def get_traffic_policy_service() -> TrafficPolicyService:
    return TrafficPolicyService(get_traffic_policy_repository())
