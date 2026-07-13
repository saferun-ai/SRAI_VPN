from fastapi import APIRouter, Body, Depends, Request
from fastapi.responses import JSONResponse

from ...common.config import DispatchControlSettings, get_dispatch_control_settings
from ...common.internal_auth import verify_internal_auth
from ...exit_registry.service import ExitRegistryService, get_exit_registry_service
from ...subscriptions.service import SubscriptionService, get_subscription_service
from ..models import ExitNodeRegistrationInput
from ..traffic_bridge import fetch_traffic_token_authorization


router = APIRouter()


async def internal_auth_dependency(
    request: Request,
    settings: DispatchControlSettings = Depends(get_dispatch_control_settings),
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


@router.get("/internal/subscriptions/{subscription_id}/registration", dependencies=[Depends(internal_auth_dependency)], response_model=None)
def get_subscription_registration(
    subscription_id: str,
    subscription_service: SubscriptionService = Depends(get_subscription_service),
) -> JSONResponse | dict[str, object]:
    registration = subscription_service.get_subscription_registration(subscription_id)
    if registration is None:
        return _error_response(404, "subscription not found")
    return {"ok": True, "registration": registration.model_dump()}


@router.get("/internal/exit-nodes", dependencies=[Depends(internal_auth_dependency)])
def list_exit_nodes(
    status: str | None = None,
    exit_registry_service: ExitRegistryService = Depends(get_exit_registry_service),
) -> dict[str, object]:
    return {
        "ok": True,
        "exit_nodes": [node.model_dump() for node in exit_registry_service.list_exit_nodes(status)],
    }


@router.get("/internal/exit-nodes/{node_id}", dependencies=[Depends(internal_auth_dependency)], response_model=None)
def get_exit_node(
    node_id: str,
    exit_registry_service: ExitRegistryService = Depends(get_exit_registry_service),
) -> JSONResponse | dict[str, object]:
    exit_node = exit_registry_service.get_exit_node(node_id)
    if exit_node is None:
        return _error_response(404, "exit node not found")
    return {"ok": True, "exit_node": exit_node.model_dump()}


@router.put("/internal/exit-nodes/{node_id}", dependencies=[Depends(internal_auth_dependency)], response_model=None)
def register_exit_node(
    node_id: str,
    body: dict[str, object] | None = Body(default=None),
    exit_registry_service: ExitRegistryService = Depends(get_exit_registry_service),
) -> JSONResponse | dict[str, object]:
    payload = dict(body or {})
    payload["node_id"] = node_id
    try:
        exit_node = exit_registry_service.register_exit_node(ExitNodeRegistrationInput(**payload))
    except ValueError as exc:
        return _error_response(400, str(exc))
    return {
        "ok": True,
        "registered": True,
        "exit_node": exit_node.model_dump(),
    }


@router.post("/internal/exit-nodes/{node_id}/heartbeat", dependencies=[Depends(internal_auth_dependency)], response_model=None)
def heartbeat_exit_node(
    node_id: str,
    exit_registry_service: ExitRegistryService = Depends(get_exit_registry_service),
) -> JSONResponse | dict[str, object]:
    try:
        exit_node = exit_registry_service.heartbeat_exit_node(node_id)
    except ValueError as exc:
        return _error_response(400, str(exc))
    if exit_node is None:
        return _error_response(404, "exit node not found")
    return {"ok": True, "heartbeat": True, "exit_node": exit_node.model_dump()}


@router.post("/internal/exit-nodes/{node_id}/disable", dependencies=[Depends(internal_auth_dependency)], response_model=None)
def disable_exit_node(
    node_id: str,
    exit_registry_service: ExitRegistryService = Depends(get_exit_registry_service),
) -> JSONResponse | dict[str, object]:
    try:
        exit_node = exit_registry_service.disable_exit_node(node_id)
    except ValueError as exc:
        return _error_response(400, str(exc))
    if exit_node is None:
        return _error_response(404, "exit node not found")
    return {"ok": True, "disabled": True, "exit_node": exit_node.model_dump()}


@router.post("/internal/auth/verify-token", dependencies=[Depends(internal_auth_dependency)], response_model=None)
def verify_token(
    body: dict[str, object] | None = Body(default=None),
    subscription_service: SubscriptionService = Depends(get_subscription_service),
) -> JSONResponse | dict[str, object]:
    token = str((body or {}).get("token") or "")
    if not token:
        return _error_response(400, "token is required")

    local_decision = subscription_service.verify_token_record(token)
    if not local_decision.accepted or not local_decision.subscription_id or not local_decision.token_id:
        return {"ok": True, "decision": local_decision.model_dump()}

    traffic_decision = fetch_traffic_token_authorization(
        local_decision.subscription_id,
        local_decision.token_id,
    )
    if traffic_decision.get("attempted") and not traffic_decision.get("ok"):
        status = str(traffic_decision.get("status") or "")
        code = "PAYME" if status == "quota_exceeded" else "REJECT"
        return {
            "ok": True,
            "decision": local_decision.model_copy(
                update={
                    "accepted": False,
                    "code": code,
                    "reason": str(traffic_decision.get("reason") or "traffic policy denied token"),
                }
            ).model_dump(),
            "traffic_policy": traffic_decision,
        }

    if traffic_decision.get("attempted") and traffic_decision.get("status") not in {None, "active"}:
        status = str(traffic_decision.get("status") or "")
        code = "PAYME" if status == "quota_exceeded" else "REJECT"
        return {
            "ok": True,
            "decision": local_decision.model_copy(
                update={
                    "accepted": False,
                    "code": code,
                    "reason": str(traffic_decision.get("reason") or f"traffic policy status={status}"),
                }
            ).model_dump(),
            "traffic_policy": traffic_decision,
        }

    return {
        "ok": True,
        "decision": local_decision.model_dump(),
        "traffic_policy": traffic_decision,
    }
