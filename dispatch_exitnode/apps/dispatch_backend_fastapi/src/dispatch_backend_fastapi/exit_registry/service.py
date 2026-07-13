from __future__ import annotations

from functools import lru_cache

from ..dispatch_control.models import ExitNode, ExitNodeRegistrationInput
from ..dispatch_control.store import DispatchControlStore, get_dispatch_control_store


class ExitRegistryService:
    def __init__(self, store: DispatchControlStore) -> None:
        self.store = store

    def list_exit_nodes(self, status: str | None = None) -> list[ExitNode]:
        return self.store.list_exit_nodes(status)

    def get_exit_node(self, node_id: str) -> ExitNode | None:
        return self.store.get_exit_node(node_id)

    def register_exit_node(self, input_model: ExitNodeRegistrationInput) -> ExitNode:
        return self.store.register_exit_node(input_model)

    def heartbeat_exit_node(self, node_id: str) -> ExitNode | None:
        return self.store.heartbeat_exit_node(node_id)

    def disable_exit_node(self, node_id: str) -> ExitNode | None:
        return self.store.disable_exit_node(node_id)


@lru_cache(maxsize=1)
def get_exit_registry_service() -> ExitRegistryService:
    return ExitRegistryService(get_dispatch_control_store())
