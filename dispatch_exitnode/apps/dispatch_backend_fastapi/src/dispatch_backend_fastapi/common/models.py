from datetime import UTC, datetime
from typing import Literal

from pydantic import BaseModel, Field


class HealthPayload(BaseModel):
    ok: bool = True
    service: str
    migration_stage: str = "skeleton"
    timestamp: str
    started_at: str | None = None
    uptime_seconds: int | None = None
    storage: dict[str, object] | None = None


class Plan(BaseModel):
    id: str
    name: str
    description: str | None = None
    marketing_badge: str | None = None
    chain_id: Literal["base"] = "base"
    token_symbol: Literal["IVPN"] = "IVPN"
    price_amount: str
    quota_bytes: int
    duration_days: int
    regions: list[str] = Field(default_factory=list)
    node_pool_id: str | None = None
    status: Literal["active", "draft", "disabled"] = "active"
    featured: bool = False
    sort_order: int = 100
    highlights: list[str] = Field(default_factory=list)
    created_at: str | None = None
    updated_at: str | None = None


class StubPayload(BaseModel):
    ok: bool = False
    error: str
    migration_stage: str = "skeleton"
    endpoint: str


def utc_now_iso() -> str:
    return datetime.now(UTC).isoformat()
