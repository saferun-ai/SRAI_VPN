from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field


class UsageReportPayload(BaseModel):
    schema_version: int
    report_id: str
    exit_node_id: str
    binding_id: str | None = None
    subscription_id: str
    token_id: str
    wallet_address: str
    session_id: str
    client_identity: str | None = None
    auth_type: str
    window_started_at: str
    window_ended_at: str
    tx_bytes_delta: int
    rx_bytes_delta: int
    total_bytes_delta: int


class SubscriptionRegistration(BaseModel):
    schema_version: int = 1
    subscription_id: str
    wallet_address: str
    total_bytes: int
    token_ids: list[str] = Field(default_factory=list)


class QuotaSnapshot(BaseModel):
    total_bytes: int
    used_bytes: int
    remaining_bytes: int


class TokenPolicy(BaseModel):
    token_id: str
    subscription_id: str
    status: str
    reason: str
    kick_existing_sessions: bool


class PolicySnapshot(BaseModel):
    schema_version: int = 1
    exit_node_id: str
    version: int
    generated_at: str
    default_action: Literal["allow", "deny"]
    token_policies: list[TokenPolicy]


class SubscriptionStateSnapshot(BaseModel):
    schema_version: int = 1
    subscription_id: str
    wallet_address: str
    status: Literal["active", "quota_exceeded"]
    updated_at: str
    quota: QuotaSnapshot
    token_policies: list[TokenPolicy]


class TokenAuthState(BaseModel):
    can_auth: bool
    status: str
    reason: str
    quota: QuotaSnapshot


class TokenBinding(BaseModel):
    token_id: str
    subscription_id: str
    wallet_address: str
    token_status: str
    auth_type: Literal["lmq"] = "lmq"


class KickDirectiveInput(BaseModel):
    exit_node_id: str
    token_id: str
    subscription_id: str | None = None
    reason: str
    session_ids: list[str] = Field(default_factory=list)


class KickDirective(BaseModel):
    directive_id: int
    exit_node_id: str
    token_id: str
    subscription_id: str | None = None
    reason: str
    session_ids: list[str]
    status: Literal["pending", "acked"]
    issued_at: str
