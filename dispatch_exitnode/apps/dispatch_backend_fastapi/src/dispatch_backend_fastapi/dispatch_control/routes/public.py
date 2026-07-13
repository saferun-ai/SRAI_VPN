from datetime import datetime
from time import time

from fastapi import APIRouter, Body, Depends, Query, Request
from fastapi.responses import JSONResponse, PlainTextResponse

from ...catalog.service import CatalogService, get_catalog_service
from ...commerce.service import CommerceService, get_commerce_service
from ...common.config import DispatchControlSettings, get_dispatch_control_settings
from ...common.models import HealthPayload, utc_now_iso
from ...identity.service import IdentityService, get_identity_service
from ...subscriptions.service import SubscriptionService, get_subscription_service
from ..models import (
    AuthNonceRequest,
    AuthVerifyRequest,
    OrderPrepareRequest,
    OrderSubmitPaymentRequest,
    SubscriptionQuota,
    SubscriptionSummary,
    SubscriptionTrafficState,
)
from ..rate_limit import LimitRule, MemorySlidingWindowLimiter, first_hit, retry_after_seconds
from ..store import DispatchControlStore, get_dispatch_control_store
from ..traffic_bridge import fetch_traffic_subscription_states, register_subscription_with_traffic_server


router = APIRouter()
limiter = MemorySlidingWindowLimiter()


def _error_response(status_code: int, message: str, **extra: object) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content={
            "ok": False,
            "error": message,
            **extra,
        },
    )


def _client_key(request: Request) -> str:
    return (request.client.host if request.client else "unknown").strip().lower()


def _wallet_key(wallet_address: str) -> str:
    return wallet_address.strip().lower()


def _merge_subscription_summary(
    summary: SubscriptionSummary,
    traffic_state: dict[str, object] | None,
    traffic_error: str | None = None,
) -> SubscriptionSummary:
    if traffic_state is None:
        return summary.model_copy(
            update={
                "traffic": summary.traffic.model_copy(
                    update={"note": traffic_error or summary.traffic.note}
                )
            }
        )

    token_policies = traffic_state.get("token_policies")
    active_token_status = None
    if summary.active_token and isinstance(token_policies, list):
        for policy in token_policies:
            if (
                isinstance(policy, dict)
                and policy.get("token_id") == summary.active_token.token_id
            ):
                active_token_status = policy.get("status")
                break

    merged_status = (
        summary.status
        if summary.status in {"expired", "cancelled"}
        else str(traffic_state.get("status") or summary.status)
    )
    return summary.model_copy(
        update={
            "status": merged_status,
            "quota": SubscriptionQuota(
                total_bytes=int((traffic_state.get("quota") or {}).get("total_bytes", summary.quota.total_bytes)),
                used_bytes=int((traffic_state.get("quota") or {}).get("used_bytes", summary.quota.used_bytes)),
                remaining_bytes=int(
                    (traffic_state.get("quota") or {}).get("remaining_bytes", summary.quota.remaining_bytes)
                ),
            ),
            "active_token": (
                summary.active_token.model_copy(update={"status": str(active_token_status or summary.active_token.status)})
                if summary.active_token
                else None
            ),
            "traffic": SubscriptionTrafficState(
                source="traffic_server",
                synced=True,
                updated_at=traffic_state.get("updated_at"),
                note=(
                    "Live quota from traffic_server: quota exceeded."
                    if traffic_state.get("status") == "quota_exceeded"
                    else "Live quota from traffic_server."
                ),
            ),
        }
    )


def _hydrate_subscription_summaries(subscriptions: list[SubscriptionSummary]) -> list[SubscriptionSummary]:
    if not subscriptions:
        return subscriptions
    traffic_state_result = fetch_traffic_subscription_states(
        [subscription.subscription_id for subscription in subscriptions]
    )
    states = {
        str(state.get("subscription_id")): state
        for state in traffic_state_result.get("states", [])
        if isinstance(state, dict) and state.get("subscription_id")
    }
    error = (
        str(traffic_state_result.get("error"))
        if traffic_state_result.get("error") is not None
        else None
    )
    return [
        _merge_subscription_summary(
            subscription,
            states.get(subscription.subscription_id),
            error,
        )
        for subscription in subscriptions
    ]


def _hydrate_subscription_summary(subscription: SubscriptionSummary | None) -> SubscriptionSummary | None:
    if subscription is None:
        return None
    hydrated = _hydrate_subscription_summaries([subscription])
    return hydrated[0] if hydrated else subscription


def _rate_limit_rules(settings: DispatchControlSettings) -> dict[str, tuple[LimitRule, LimitRule]]:
    return {
        "auth_nonce": (
            LimitRule(
                window_ms=settings.dispatch_rate_limit_nonce_window_ms,
                max_hits=settings.dispatch_rate_limit_nonce_max_per_ip,
            ),
            LimitRule(
                window_ms=settings.dispatch_rate_limit_nonce_window_ms,
                max_hits=settings.dispatch_rate_limit_nonce_max_per_wallet,
            ),
        ),
        "auth_verify": (
            LimitRule(
                window_ms=settings.dispatch_rate_limit_verify_window_ms,
                max_hits=settings.dispatch_rate_limit_verify_max_per_ip,
            ),
            LimitRule(
                window_ms=settings.dispatch_rate_limit_verify_window_ms,
                max_hits=settings.dispatch_rate_limit_verify_max_per_wallet,
            ),
        ),
        "payment_submit": (
            LimitRule(
                window_ms=settings.dispatch_rate_limit_payment_submit_window_ms,
                max_hits=settings.dispatch_rate_limit_payment_submit_max_per_ip,
            ),
            LimitRule(
                window_ms=settings.dispatch_rate_limit_payment_submit_window_ms,
                max_hits=settings.dispatch_rate_limit_payment_submit_max_per_session,
            ),
            LimitRule(
                window_ms=settings.dispatch_rate_limit_payment_submit_window_ms,
                max_hits=settings.dispatch_rate_limit_payment_submit_max_per_order,
            ),
        ),
    }


@router.get("/api/health", response_model=HealthPayload)
def api_health(
    settings: DispatchControlSettings = Depends(get_dispatch_control_settings),
    store: DispatchControlStore = Depends(get_dispatch_control_store),
) -> HealthPayload:
    started_at = store.get_started_at()
    started_at_dt = datetime.fromisoformat(started_at.replace("Z", "+00:00"))
    uptime_seconds = max(0, int(time() - started_at_dt.timestamp()))
    return HealthPayload(
        service="dispatch_control",
        migration_stage=(
            settings.migration_stage
            if settings.migration_stage != "skeleton"
            else "phase_1_dispatch_control"
        ),
        timestamp=utc_now_iso(),
        started_at=started_at,
        uptime_seconds=uptime_seconds,
        storage=store.get_storage_status(),
    )


@router.get("/metrics", response_class=PlainTextResponse)
@router.get("/api/metrics", response_class=PlainTextResponse)
def metrics(
    store: DispatchControlStore = Depends(get_dispatch_control_store),
    settings: DispatchControlSettings = Depends(get_dispatch_control_settings),
) -> str:
    storage = store.get_storage_status()
    tables = storage.get("tables", {})
    stage = (
        settings.migration_stage
        if settings.migration_stage != "skeleton"
        else "phase_1_dispatch_control"
    )
    lines = [
        "# HELP dispatch_control_migration_stage_info Dispatch control migration stage.",
        "# TYPE dispatch_control_migration_stage_info gauge",
        f'dispatch_control_migration_stage_info{{stage="{stage}"}} 1',
    ]
    for table_name, count in tables.items():
        lines.append(
            f'dispatch_control_table_rows{{table="{table_name}"}} {int(count)}'
        )
    return "\n".join(lines) + "\n"


@router.get("/api/plans", response_model=None)
def list_plans(
    wallet_address: str = Query(...),
    session_id: str = Query(...),
    identity_service: IdentityService = Depends(get_identity_service),
    catalog_service: CatalogService = Depends(get_catalog_service),
) -> JSONResponse | dict[str, object]:
    try:
        identity_service.require_wallet_session(session_id, wallet_address)
    except ValueError as exc:
        return _error_response(401, str(exc))
    return {
        "ok": True,
        "plans": [plan.model_dump() for plan in catalog_service.list_plans()],
    }


@router.post("/api/auth/nonce", response_model=None)
def auth_nonce(
    body: AuthNonceRequest,
    request: Request,
    settings: DispatchControlSettings = Depends(get_dispatch_control_settings),
    identity_service: IdentityService = Depends(get_identity_service),
) -> JSONResponse | dict[str, object]:
    rules = _rate_limit_rules(settings)["auth_nonce"]
    hit = first_hit(
        [
            limiter.consume(f"auth_nonce:ip:{_client_key(request)}", rules[0]),
            limiter.consume(f"auth_nonce:wallet:{_wallet_key(body.wallet_address)}", rules[1]),
        ]
    )
    if hit is not None:
        return _error_response(
            429,
            "rate limit exceeded",
            bucket=hit.bucket,
            retry_after_seconds=retry_after_seconds(hit.retry_after_ms),
        )
    try:
        payload = identity_service.create_nonce(body.wallet_address)
    except ValueError as exc:
        return _error_response(400, str(exc))
    return {"ok": True, **payload.model_dump()}


@router.post("/api/auth/verify", response_model=None)
def auth_verify(
    body: AuthVerifyRequest,
    request: Request,
    settings: DispatchControlSettings = Depends(get_dispatch_control_settings),
    identity_service: IdentityService = Depends(get_identity_service),
) -> JSONResponse | dict[str, object]:
    rules = _rate_limit_rules(settings)["auth_verify"]
    hit = first_hit(
        [
            limiter.consume(f"auth_verify:ip:{_client_key(request)}", rules[0]),
            limiter.consume(f"auth_verify:wallet:{_wallet_key(body.wallet_address)}", rules[1]),
        ]
    )
    if hit is not None:
        return _error_response(
            429,
            "rate limit exceeded",
            bucket=hit.bucket,
            retry_after_seconds=retry_after_seconds(hit.retry_after_ms),
        )
    try:
        session = identity_service.verify_wallet_signature(
            wallet_address=body.wallet_address,
            nonce=body.nonce,
            message=body.message,
            signature=body.signature,
        )
    except ValueError as exc:
        return _error_response(401, str(exc))
    except RuntimeError as exc:
        return _error_response(500, str(exc))
    return {"ok": True, "session": session.model_dump()}


@router.post("/api/orders/prepare", response_model=None)
def order_prepare(
    body: OrderPrepareRequest,
    identity_service: IdentityService = Depends(get_identity_service),
    commerce_service: CommerceService = Depends(get_commerce_service),
) -> JSONResponse | dict[str, object]:
    try:
        identity_service.require_wallet_session(body.session_id, body.wallet_address)
        order, payment_quote = commerce_service.prepare_order(
            wallet_address=body.wallet_address,
            plan_id=body.plan_id,
        )
    except ValueError as exc:
        return _error_response(400 if "unknown plan" in str(exc) else 401, str(exc))
    return {
        "ok": True,
        "order": order.model_dump(),
        "payment_quote": payment_quote.model_dump(),
    }


@router.post("/api/orders/{order_id}/submit-payment", response_model=None)
def order_submit_payment(
    order_id: str,
    body: OrderSubmitPaymentRequest,
    request: Request,
    settings: DispatchControlSettings = Depends(get_dispatch_control_settings),
    identity_service: IdentityService = Depends(get_identity_service),
    commerce_service: CommerceService = Depends(get_commerce_service),
) -> JSONResponse | dict[str, object]:
    rules = _rate_limit_rules(settings)["payment_submit"]
    hit = first_hit(
        [
            limiter.consume(f"payment_submit:ip:{_client_key(request)}", rules[0]),
            limiter.consume(f"payment_submit:session:{body.session_id}", rules[1]),
            limiter.consume(f"payment_submit:order:{order_id}", rules[2]),
        ]
    )
    if hit is not None:
        return _error_response(
            429,
            "rate limit exceeded",
            bucket=hit.bucket,
            retry_after_seconds=retry_after_seconds(hit.retry_after_ms),
        )
    order = commerce_service.store.get_order(order_id)
    if order is None:
        return _error_response(404, "order not found")
    try:
        identity_service.require_wallet_session(body.session_id, order.wallet_address)
        result = commerce_service.submit_order_payment(order_id=order_id, tx_hash=body.tx_hash)
    except ValueError as exc:
        return _error_response(400, str(exc))
    return {
        "ok": True,
        "order": result["order"].model_dump(),
        "subscription": result["subscription"].model_dump() if result["subscription"] is not None else None,
        "payment_verification": (
            result["payment_verification"].model_dump()
            if result["payment_verification"] is not None
            else None
        ),
        "traffic_registration": (
            result["traffic_registration"].model_dump()
            if result["traffic_registration"] is not None
            else None
        ),
        "traffic_bridge": result["traffic_bridge"],
    }


@router.get("/api/orders", response_model=None)
def list_orders(
    wallet_address: str = Query(...),
    session_id: str = Query(...),
    identity_service: IdentityService = Depends(get_identity_service),
    subscription_service: SubscriptionService = Depends(get_subscription_service),
) -> JSONResponse | dict[str, object]:
    try:
        identity_service.require_wallet_session(session_id, wallet_address)
    except ValueError as exc:
        return _error_response(401, str(exc))
    return {
        "ok": True,
        "orders": [order.model_dump() for order in subscription_service.list_orders(wallet_address)],
    }


@router.get("/api/orders/{order_id}", response_model=None)
def get_order(
    order_id: str,
    session_id: str = Query(...),
    identity_service: IdentityService = Depends(get_identity_service),
    subscription_service: SubscriptionService = Depends(get_subscription_service),
) -> JSONResponse | dict[str, object]:
    order = subscription_service.get_order(order_id)
    if order is None:
        return _error_response(404, "order not found")
    try:
        identity_service.require_wallet_session(session_id, order.wallet_address)
    except ValueError as exc:
        return _error_response(401, str(exc))
    return {"ok": True, "order": order.model_dump()}


@router.get("/api/subscriptions", response_model=None)
def list_subscriptions(
    wallet_address: str = Query(...),
    session_id: str = Query(...),
    identity_service: IdentityService = Depends(get_identity_service),
    subscription_service: SubscriptionService = Depends(get_subscription_service),
) -> JSONResponse | dict[str, object]:
    try:
        identity_service.require_wallet_session(session_id, wallet_address)
    except ValueError as exc:
        return _error_response(401, str(exc))
    subscriptions = _hydrate_subscription_summaries(subscription_service.list_subscriptions(wallet_address))
    return {
        "ok": True,
        "subscriptions": [subscription.model_dump() for subscription in subscriptions],
    }


@router.get("/api/subscriptions/{subscription_id}", response_model=None)
def get_subscription(
    subscription_id: str,
    session_id: str = Query(...),
    identity_service: IdentityService = Depends(get_identity_service),
    subscription_service: SubscriptionService = Depends(get_subscription_service),
) -> JSONResponse | dict[str, object]:
    subscription = _hydrate_subscription_summary(subscription_service.get_subscription(subscription_id))
    if subscription is None:
        return _error_response(404, "subscription not found")
    try:
        identity_service.require_wallet_session(session_id, subscription.wallet_address)
    except ValueError as exc:
        return _error_response(401, str(exc))
    return {"ok": True, "subscription": subscription.model_dump()}


@router.get("/api/subscriptions/{subscription_id}/feed", response_model=None)
def get_subscription_feed(
    subscription_id: str,
    access: str = Query(...),
    subscription_service: SubscriptionService = Depends(get_subscription_service),
) -> JSONResponse | dict[str, object]:
    try:
        feed = subscription_service.get_subscription_feed(subscription_id, access)
    except ValueError as exc:
        return _error_response(403, str(exc))
    traffic_state_result = fetch_traffic_subscription_states([subscription_id])
    traffic_states = traffic_state_result.get("states", [])
    traffic_state = next(
        (
            state
            for state in traffic_states
            if isinstance(state, dict) and state.get("subscription_id") == subscription_id
        ),
        None,
    )
    if isinstance(traffic_state, dict):
        merged_status = (
            feed.status
            if feed.status in {"expired", "cancelled"}
            else str(traffic_state.get("status") or feed.status)
        )
        quota = traffic_state.get("quota")
        if isinstance(quota, dict):
            feed = feed.model_copy(
                update={
                    "status": merged_status,
                    "quota": SubscriptionQuota(
                        total_bytes=int(quota.get("total_bytes", feed.quota.total_bytes)),
                        used_bytes=int(quota.get("used_bytes", feed.quota.used_bytes)),
                        remaining_bytes=int(quota.get("remaining_bytes", feed.quota.remaining_bytes)),
                    ),
                }
            )
    return feed.model_dump()


@router.get("/api/vpn/consume/{provider_payment_id}", response_model=None)
def get_vpn_consume_by_provider_payment_id(
    provider_payment_id: str,
    subscription_service: SubscriptionService = Depends(get_subscription_service),
) -> JSONResponse | dict[str, object]:
    try:
        record = subscription_service.get_vpn_consume_by_provider_payment_id(provider_payment_id)
    except ValueError:
        return JSONResponse(
            status_code=400,
            content={
                "errorCode": "INVALID_PROVIDER_PAYMENT_ID",
                "message": "invalid providerPaymentId",
                "requestId": f"consume-by-provider:{provider_payment_id}",
            },
        )
    if record is None:
        return JSONResponse(
            status_code=404,
            content={
                "errorCode": "CONSUME_NOT_FOUND",
                "message": "consume record not found",
                "requestId": f"consume-by-provider:{provider_payment_id}",
            },
        )
    return record.model_dump()


@router.get("/api/vpn/consume/by-tx/{tx_hash}", response_model=None)
def get_vpn_consume_by_tx_hash(
    tx_hash: str,
    subscription_service: SubscriptionService = Depends(get_subscription_service),
) -> JSONResponse | dict[str, object]:
    try:
        record = subscription_service.get_vpn_consume_by_tx_hash(tx_hash)
    except ValueError:
        return JSONResponse(
            status_code=400,
            content={
                "errorCode": "INVALID_TX_HASH",
                "message": "invalid txHash",
                "requestId": f"consume-by-tx:{tx_hash}",
            },
        )
    if record is None:
        return JSONResponse(
            status_code=404,
            content={
                "errorCode": "CONSUME_NOT_FOUND",
                "message": "consume record not found",
                "requestId": f"consume-by-tx:{tx_hash}",
            },
        )
    return record.model_dump()


@router.post("/api/subscriptions/{subscription_id}/rotate-token", response_model=None)
def rotate_subscription_token(
    subscription_id: str,
    session_id: str = Query(None),
    body: dict[str, object] | None = Body(default=None),
    identity_service: IdentityService = Depends(get_identity_service),
    subscription_service: SubscriptionService = Depends(get_subscription_service),
) -> JSONResponse | dict[str, object]:
    payload = body or {}
    effective_session_id = str(payload.get("session_id") or session_id or "")
    subscription = subscription_service.get_subscription(subscription_id)
    if subscription is None:
        return _error_response(404, "subscription not found")
    if not effective_session_id:
        return _error_response(400, "session_id is required")
    try:
        identity_service.require_wallet_session(effective_session_id, subscription.wallet_address)
        updated = subscription_service.rotate_subscription_token(subscription_id)
    except ValueError as exc:
        return _error_response(400 if "required" in str(exc) else 401, str(exc))

    registration = subscription_service.get_subscription_registration(subscription_id)
    traffic_bridge = (
        register_subscription_with_traffic_server(registration)
        if registration is not None
        else {"attempted": False, "delivered": False, "error": None}
    )
    hydrated = _hydrate_subscription_summary(updated)
    return {
        "ok": True,
        "subscription": hydrated.model_dump() if hydrated else updated.model_dump(),
        "traffic_registration": registration.model_dump() if registration else None,
        "traffic_bridge": traffic_bridge,
    }
