from __future__ import annotations

from fastapi import APIRouter, Body, Depends, Query
from fastapi.responses import JSONResponse

from ...admin.service import AdminService, get_admin_service
from ...common.models import Plan
from ...dispatch_control.models import ExitNodeRegistrationInput


router = APIRouter(prefix="/api/admin")


def _error_response(status_code: int, message: str, **extra: object) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content={
            "ok": False,
            "error": message,
            **extra,
        },
    )


def _require_admin(
    *,
    session_id: str,
    wallet_address: str | None,
    admin_service: AdminService,
) -> JSONResponse | None:
    try:
        admin_service.require_admin_session(session_id, wallet_address)
    except ValueError as exc:
        return _error_response(401, str(exc))
    return None


@router.get("/session", response_model=None)
def admin_session(
    session_id: str = Query(...),
    wallet_address: str | None = Query(default=None),
    admin_service: AdminService = Depends(get_admin_service),
) -> JSONResponse | dict[str, object]:
    unauthorized = _require_admin(
        session_id=session_id,
        wallet_address=wallet_address,
        admin_service=admin_service,
    )
    if unauthorized is not None:
        return unauthorized
    return {"ok": True, **admin_service.get_session_snapshot(session_id, wallet_address)}


@router.get("/dashboard", response_model=None)
def admin_dashboard(
    session_id: str = Query(...),
    wallet_address: str | None = Query(default=None),
    admin_service: AdminService = Depends(get_admin_service),
) -> JSONResponse | dict[str, object]:
    unauthorized = _require_admin(
        session_id=session_id,
        wallet_address=wallet_address,
        admin_service=admin_service,
    )
    if unauthorized is not None:
        return unauthorized
    return {"ok": True, "dashboard": admin_service.dashboard_snapshot()}


@router.get("/users", response_model=None)
def admin_users(
    session_id: str = Query(...),
    wallet_address: str | None = Query(default=None),
    admin_service: AdminService = Depends(get_admin_service),
) -> JSONResponse | dict[str, object]:
    unauthorized = _require_admin(
        session_id=session_id,
        wallet_address=wallet_address,
        admin_service=admin_service,
    )
    if unauthorized is not None:
        return unauthorized
    return {"ok": True, "users": admin_service.list_users()}


@router.get("/users/{wallet_address}", response_model=None)
def admin_user_detail(
    wallet_address: str,
    session_id: str = Query(...),
    admin_service: AdminService = Depends(get_admin_service),
) -> JSONResponse | dict[str, object]:
    unauthorized = _require_admin(
        session_id=session_id,
        wallet_address=None,
        admin_service=admin_service,
    )
    if unauthorized is not None:
        return unauthorized
    detail = admin_service.get_user(wallet_address)
    if detail is None:
        return _error_response(404, "user not found")
    return {"ok": True, "user": detail}


@router.get("/orders", response_model=None)
def admin_orders(
    session_id: str = Query(...),
    wallet_address: str | None = Query(default=None),
    admin_service: AdminService = Depends(get_admin_service),
) -> JSONResponse | dict[str, object]:
    unauthorized = _require_admin(
        session_id=session_id,
        wallet_address=wallet_address,
        admin_service=admin_service,
    )
    if unauthorized is not None:
        return unauthorized
    return {
        "ok": True,
        "orders": [order.model_dump() for order in admin_service.list_orders()],
    }


@router.get("/subscriptions", response_model=None)
def admin_subscriptions(
    session_id: str = Query(...),
    wallet_address: str | None = Query(default=None),
    admin_service: AdminService = Depends(get_admin_service),
) -> JSONResponse | dict[str, object]:
    unauthorized = _require_admin(
        session_id=session_id,
        wallet_address=wallet_address,
        admin_service=admin_service,
    )
    if unauthorized is not None:
        return unauthorized
    return {
        "ok": True,
        "subscriptions": [item.model_dump() for item in admin_service.list_subscriptions()],
    }


@router.get("/exit-nodes", response_model=None)
def admin_exit_nodes(
    session_id: str = Query(...),
    wallet_address: str | None = Query(default=None),
    status: str | None = Query(default=None),
    admin_service: AdminService = Depends(get_admin_service),
) -> JSONResponse | dict[str, object]:
    unauthorized = _require_admin(
        session_id=session_id,
        wallet_address=wallet_address,
        admin_service=admin_service,
    )
    if unauthorized is not None:
        return unauthorized
    return {
        "ok": True,
        "exit_nodes": [item.model_dump() for item in admin_service.list_exit_nodes(status)],
    }


@router.put("/exit-nodes/{node_id}", response_model=None)
def admin_register_exit_node(
    node_id: str,
    body: dict[str, object] | None = Body(default=None),
    admin_service: AdminService = Depends(get_admin_service),
) -> JSONResponse | dict[str, object]:
    payload = dict(body or {})
    session_id = str(payload.pop("session_id", "") or "")
    unauthorized = _require_admin(
        session_id=session_id,
        wallet_address=None,
        admin_service=admin_service,
    )
    if unauthorized is not None:
        return unauthorized
    payload["node_id"] = node_id
    try:
        exit_node = admin_service.register_exit_node(ExitNodeRegistrationInput(**payload))
    except ValueError as exc:
        return _error_response(400, str(exc))
    return {"ok": True, "exit_node": exit_node.model_dump()}


@router.post("/exit-nodes/{node_id}/disable", response_model=None)
def admin_disable_exit_node(
    node_id: str,
    body: dict[str, object] | None = Body(default=None),
    admin_service: AdminService = Depends(get_admin_service),
) -> JSONResponse | dict[str, object]:
    payload = dict(body or {})
    session_id = str(payload.get("session_id") or "")
    unauthorized = _require_admin(
        session_id=session_id,
        wallet_address=None,
        admin_service=admin_service,
    )
    if unauthorized is not None:
        return unauthorized
    try:
        exit_node = admin_service.disable_exit_node(node_id)
    except ValueError as exc:
        return _error_response(400, str(exc))
    if exit_node is None:
        return _error_response(404, "exit node not found")
    return {"ok": True, "exit_node": exit_node.model_dump()}


@router.get("/plans", response_model=None)
def admin_plans(
    session_id: str = Query(...),
    wallet_address: str | None = Query(default=None),
    admin_service: AdminService = Depends(get_admin_service),
) -> JSONResponse | dict[str, object]:
    unauthorized = _require_admin(
        session_id=session_id,
        wallet_address=wallet_address,
        admin_service=admin_service,
    )
    if unauthorized is not None:
        return unauthorized
    return {"ok": True, "plans": [plan.model_dump() for plan in admin_service.list_plans()]}


@router.post("/plans", response_model=None)
def admin_create_plan(
    body: dict[str, object] | None = Body(default=None),
    admin_service: AdminService = Depends(get_admin_service),
) -> JSONResponse | dict[str, object]:
    payload = dict(body or {})
    session_id = str(payload.pop("session_id", "") or "")
    unauthorized = _require_admin(
        session_id=session_id,
        wallet_address=None,
        admin_service=admin_service,
    )
    if unauthorized is not None:
        return unauthorized
    try:
        plan = admin_service.upsert_plan(Plan(**payload))
    except ValueError as exc:
        return _error_response(400, str(exc))
    return {"ok": True, "plan": plan.model_dump()}


@router.put("/plans/{plan_id}", response_model=None)
def admin_update_plan(
    plan_id: str,
    body: dict[str, object] | None = Body(default=None),
    admin_service: AdminService = Depends(get_admin_service),
) -> JSONResponse | dict[str, object]:
    payload = dict(body or {})
    session_id = str(payload.pop("session_id", "") or "")
    unauthorized = _require_admin(
        session_id=session_id,
        wallet_address=None,
        admin_service=admin_service,
    )
    if unauthorized is not None:
        return unauthorized
    payload["id"] = plan_id
    try:
        plan = admin_service.upsert_plan(Plan(**payload))
    except ValueError as exc:
        return _error_response(400, str(exc))
    return {"ok": True, "plan": plan.model_dump()}


@router.post("/plans/{plan_id}/disable", response_model=None)
def admin_disable_plan(
    plan_id: str,
    body: dict[str, object] | None = Body(default=None),
    admin_service: AdminService = Depends(get_admin_service),
) -> JSONResponse | dict[str, object]:
    payload = dict(body or {})
    session_id = str(payload.get("session_id") or "")
    unauthorized = _require_admin(
        session_id=session_id,
        wallet_address=None,
        admin_service=admin_service,
    )
    if unauthorized is not None:
        return unauthorized
    try:
        plan = admin_service.set_plan_status(plan_id, "disabled")
    except ValueError as exc:
        return _error_response(400, str(exc))
    return {"ok": True, "plan": plan.model_dump()}


@router.post("/plans/{plan_id}/activate", response_model=None)
def admin_activate_plan(
    plan_id: str,
    body: dict[str, object] | None = Body(default=None),
    admin_service: AdminService = Depends(get_admin_service),
) -> JSONResponse | dict[str, object]:
    payload = dict(body or {})
    session_id = str(payload.get("session_id") or "")
    unauthorized = _require_admin(
        session_id=session_id,
        wallet_address=None,
        admin_service=admin_service,
    )
    if unauthorized is not None:
        return unauthorized
    try:
        plan = admin_service.set_plan_status(plan_id, "active")
    except ValueError as exc:
        return _error_response(400, str(exc))
    return {"ok": True, "plan": plan.model_dump()}
