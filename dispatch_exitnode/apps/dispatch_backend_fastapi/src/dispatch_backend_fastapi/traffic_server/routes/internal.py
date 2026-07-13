from __future__ import annotations

from datetime import datetime
from time import time

from fastapi import APIRouter, Body, Depends, Query, Request
from fastapi.responses import JSONResponse, PlainTextResponse

from ...common.config import TrafficServerSettings, get_traffic_server_settings
from ...common.internal_auth import verify_internal_auth
from ...common.models import HealthPayload, utc_now_iso
from ...traffic_policy.models import KickDirectiveInput, SubscriptionRegistration, UsageReportPayload
from ...traffic_policy.service import TrafficPolicyService, get_traffic_policy_service


router = APIRouter()
STARTED_AT = utc_now_iso()


async def internal_auth_dependency(
    request: Request,
    settings: TrafficServerSettings = Depends(get_traffic_server_settings),
) -> None:
    await verify_internal_auth(
        request,
        shared_secret=settings.dispatch_internal_shared_secret,
        max_skew_ms=settings.dispatch_internal_auth_max_skew_ms,
    )


def _error_response(status_code: int, message: str, **extra: object) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content={
            "ok": False,
            "error": message,
            **extra,
        },
    )


@router.get("/health", response_model=HealthPayload)
@router.get("/api/health", response_model=HealthPayload)
def api_health(
    settings: TrafficServerSettings = Depends(get_traffic_server_settings),
    traffic_policy_service: TrafficPolicyService = Depends(get_traffic_policy_service),
) -> HealthPayload:
    started_at_dt = datetime.fromisoformat(STARTED_AT.replace("Z", "+00:00"))
    return HealthPayload(
        service="traffic_server",
        migration_stage=(
            settings.migration_stage
            if settings.migration_stage != "skeleton"
            else "phase_1_traffic_server"
        ),
        timestamp=utc_now_iso(),
        started_at=STARTED_AT,
        uptime_seconds=max(0, int(time() - started_at_dt.timestamp())),
        storage=traffic_policy_service.get_storage_status(),
    )


@router.get("/metrics", response_class=PlainTextResponse)
@router.get("/api/metrics", response_class=PlainTextResponse)
def metrics(
    settings: TrafficServerSettings = Depends(get_traffic_server_settings),
    traffic_policy_service: TrafficPolicyService = Depends(get_traffic_policy_service),
) -> str:
    storage = traffic_policy_service.get_storage_status()
    lines = [
        "# HELP traffic_server_migration_stage_info Traffic server migration stage.",
        "# TYPE traffic_server_migration_stage_info gauge",
        (
            'traffic_server_migration_stage_info{stage="'
            f'{settings.migration_stage if settings.migration_stage != "skeleton" else "phase_1_traffic_server"}"'
            "} 1"
        ),
    ]
    for table_name, count in (storage.get("tables") or {}).items():
        lines.append(f'traffic_server_table_rows{{table="{table_name}"}} {int(count)}')
    for status, count in (storage.get("quota_status") or {}).items():
        lines.append(f'traffic_server_quotas{{status="{status}"}} {int(count)}')
    return "\n".join(lines) + "\n"


@router.post("/internal/usage/report", dependencies=[Depends(internal_auth_dependency)])
def usage_report(
    body: UsageReportPayload,
    traffic_policy_service: TrafficPolicyService = Depends(get_traffic_policy_service),
) -> dict[str, object]:
    result = traffic_policy_service.record_usage(body)
    return {
        "ok": True,
        "acknowledged": True,
        "inserted": bool(result["inserted"]),
        "subscription_id": body.subscription_id,
        "policy_status": result["policy_status"],
    }


@router.post("/internal/subscriptions/register", dependencies=[Depends(internal_auth_dependency)])
def register_subscription(
    body: SubscriptionRegistration,
    traffic_policy_service: TrafficPolicyService = Depends(get_traffic_policy_service),
) -> dict[str, object]:
    traffic_policy_service.register_subscription(body)
    return {"ok": True, "registered": True, "subscription_id": body.subscription_id}


@router.get("/internal/policy/{subscription_id}", dependencies=[Depends(internal_auth_dependency)], response_model=None)
def get_policy(
    subscription_id: str,
    traffic_policy_service: TrafficPolicyService = Depends(get_traffic_policy_service),
) -> JSONResponse | dict[str, object]:
    snapshot = traffic_policy_service.get_policy(subscription_id)
    if snapshot is None:
        return _error_response(404, "subscription not found")
    return snapshot.model_dump()


@router.get(
    "/internal/subscriptions/{subscription_id}/state",
    dependencies=[Depends(internal_auth_dependency)],
    response_model=None,
)
def get_subscription_state(
    subscription_id: str,
    traffic_policy_service: TrafficPolicyService = Depends(get_traffic_policy_service),
) -> JSONResponse | dict[str, object]:
    snapshot = traffic_policy_service.get_subscription_state(subscription_id)
    if snapshot is None:
        return _error_response(404, "subscription not found")
    return {"ok": True, "subscription": snapshot.model_dump()}


@router.post("/internal/subscriptions/state", dependencies=[Depends(internal_auth_dependency)], response_model=None)
def get_subscription_states(
    body: dict[str, object] | None = Body(default=None),
    traffic_policy_service: TrafficPolicyService = Depends(get_traffic_policy_service),
) -> JSONResponse | dict[str, object]:
    ids = (body or {}).get("subscription_ids")
    if not isinstance(ids, list):
        return _error_response(400, "subscription_ids array is required")
    snapshots = traffic_policy_service.get_subscription_states(
        [str(value) for value in ids if isinstance(value, str)]
    )
    return {
        "ok": True,
        "subscriptions": [snapshot.model_dump() for snapshot in snapshots],
    }


@router.get(
    "/internal/auth/token/{subscription_id}/{token_id}",
    dependencies=[Depends(internal_auth_dependency)],
    response_model=None,
)
def get_token_auth_state(
    subscription_id: str,
    token_id: str,
    traffic_policy_service: TrafficPolicyService = Depends(get_traffic_policy_service),
) -> JSONResponse | dict[str, object]:
    auth = traffic_policy_service.get_token_auth_state(subscription_id, token_id)
    if auth is None:
        return _error_response(404, "subscription not found")
    return {"ok": True, "auth": auth.model_dump()}


@router.get("/internal/tokens/{token_id}/binding", dependencies=[Depends(internal_auth_dependency)], response_model=None)
def get_token_binding(
    token_id: str,
    traffic_policy_service: TrafficPolicyService = Depends(get_traffic_policy_service),
) -> JSONResponse | dict[str, object]:
    binding = traffic_policy_service.get_token_binding(token_id)
    if binding is None:
        return _error_response(404, "token binding not found")
    return {"ok": True, "binding": binding.model_dump()}


@router.post("/internal/kicks/enqueue", dependencies=[Depends(internal_auth_dependency)])
def enqueue_kick(
    body: KickDirectiveInput,
    traffic_policy_service: TrafficPolicyService = Depends(get_traffic_policy_service),
) -> dict[str, object]:
    directive = traffic_policy_service.enqueue_kick_directive(body)
    return {"ok": True, "directive": directive.model_dump()}


@router.get("/internal/kicks/pull/{exit_node_id}", dependencies=[Depends(internal_auth_dependency)])
def pull_kicks(
    exit_node_id: str,
    limit: int = Query(default=100),
    traffic_policy_service: TrafficPolicyService = Depends(get_traffic_policy_service),
) -> dict[str, object]:
    bounded_limit = max(1, min(int(limit), 500))
    directives = traffic_policy_service.pull_kick_directives(exit_node_id, bounded_limit)
    return {"ok": True, "directives": [directive.model_dump() for directive in directives]}


@router.post("/internal/kicks/ack", dependencies=[Depends(internal_auth_dependency)], response_model=None)
def ack_kicks(
    body: dict[str, object] | None = Body(default=None),
    traffic_policy_service: TrafficPolicyService = Depends(get_traffic_policy_service),
) -> JSONResponse | dict[str, object]:
    ids = (body or {}).get("directive_ids")
    if not isinstance(ids, list):
        return _error_response(400, "directive_ids array is required")
    filtered = [int(value) for value in ids if isinstance(value, int) or (isinstance(value, str) and value.isdigit())]
    return {"ok": True, "acked": traffic_policy_service.ack_kick_directives(filtered)}
