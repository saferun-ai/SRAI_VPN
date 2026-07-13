from __future__ import annotations

import json
import os
import urllib.parse
import urllib.error
import urllib.request

from ..common.internal_auth import build_internal_auth_headers
from .models import SubscriptionRegistrationPayload


def traffic_server_url() -> str | None:
    configured = (os.environ.get("TRAFFIC_SERVER_URL") or "").strip()
    return configured or "http://127.0.0.1:4201"


def _shared_secret() -> str:
    return (os.environ.get("DISPATCH_INTERNAL_SHARED_SECRET") or "").strip()


def _request_json(
    *,
    method: str,
    path: str,
    body: dict[str, object] | None = None,
) -> tuple[bool, dict[str, object] | None, str | None]:
    base_url = traffic_server_url()
    if not base_url:
        return False, None, None

    encoded_body = json.dumps(body).encode() if body is not None else b""
    headers = dict(build_internal_auth_headers(method, path, encoded_body, _shared_secret()))
    if body is not None:
        headers["content-type"] = "application/json"

    request = urllib.request.Request(
        f"{base_url}{path}",
        data=encoded_body if body is not None else None,
        headers=headers,
        method=method,
    )
    try:
        with urllib.request.urlopen(request, timeout=5) as response:
            raw = response.read().decode().strip()
            return True, json.loads(raw) if raw else None, None
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode().strip()
        try:
            parsed = json.loads(raw) if raw else {}
        except json.JSONDecodeError:
            parsed = None
        error_message = parsed.get("error") if isinstance(parsed, dict) else raw or f"traffic_server returned {exc.code}"
        return True, parsed if isinstance(parsed, dict) else None, str(error_message)
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
        return True, None, str(exc)


def register_subscription_with_traffic_server(payload: SubscriptionRegistrationPayload) -> dict[str, object]:
    attempted, data, error = _request_json(
        method="POST",
        path="/internal/subscriptions/register",
        body=payload.model_dump(),
    )
    if not attempted:
        return {"attempted": False, "delivered": False, "error": None}
    if error:
        return {"attempted": True, "delivered": False, "error": error}
    return {"attempted": True, "delivered": bool((data or {}).get("registered", True)), "error": None}


def fetch_traffic_token_authorization(subscription_id: str, token_id: str) -> dict[str, object]:
    attempted, data, error = _request_json(
        method="GET",
        path=f"/internal/auth/token/{urllib.parse.quote(subscription_id)}/{urllib.parse.quote(token_id)}",
    )
    if not attempted:
        return {"attempted": False, "ok": True, "status": None, "reason": None, "quota": None}
    if error or not isinstance(data, dict) or "auth" not in data:
        return {
            "attempted": True,
            "ok": False,
            "status": None,
            "reason": error or "traffic_server returned invalid payload",
            "quota": None,
        }
    auth = data["auth"] if isinstance(data["auth"], dict) else {}
    return {
        "attempted": True,
        "ok": bool(auth.get("can_auth")),
        "status": auth.get("status"),
        "reason": auth.get("reason"),
        "quota": auth.get("quota"),
    }


def fetch_traffic_subscription_states(subscription_ids: list[str]) -> dict[str, object]:
    unique_ids = list(dict.fromkeys(value for value in subscription_ids if value))
    if not unique_ids:
        return {"attempted": False, "states": [], "error": None}

    attempted, data, error = _request_json(
        method="POST",
        path="/internal/subscriptions/state",
        body={"subscription_ids": unique_ids},
    )
    if not attempted:
        return {"attempted": False, "states": [], "error": None}
    if error or not isinstance(data, dict):
        return {"attempted": True, "states": [], "error": error or "traffic_server returned invalid payload"}
    states = data.get("subscriptions")
    return {
        "attempted": True,
        "states": states if isinstance(states, list) else [],
        "error": None,
    }
