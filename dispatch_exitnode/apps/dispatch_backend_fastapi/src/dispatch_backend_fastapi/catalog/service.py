from __future__ import annotations

from functools import lru_cache

from ..common.models import Plan
from ..dispatch_control.store import DispatchControlStore, get_dispatch_control_store


class CatalogService:
    def __init__(self, store: DispatchControlStore) -> None:
        self.store = store

    def list_plans(self, include_inactive: bool = False) -> list[Plan]:
        return self.store.get_plans(include_inactive=include_inactive)

    def get_plan(self, plan_id: str, *, require_active: bool = False) -> Plan:
        return self.store.get_plan(plan_id, require_active=require_active)

    def upsert_plan(self, plan: Plan) -> Plan:
        return self.store.upsert_plan(plan)

    def set_plan_status(self, plan_id: str, status: str) -> Plan:
        return self.store.set_plan_status(plan_id, status)


@lru_cache(maxsize=1)
def get_catalog_service() -> CatalogService:
    return CatalogService(get_dispatch_control_store())
