from __future__ import annotations

import hashlib
import hmac
import time
from collections.abc import Mapping

from fastapi import HTTPException, Request, status


HEADER_TIMESTAMP = "x-dispatch-timestamp"
HEADER_CONTENT_SHA256 = "x-dispatch-content-sha256"
HEADER_SIGNATURE = "x-dispatch-signature"


def _sha256_hex(value: bytes) -> str:
    return hashlib.sha256(value).hexdigest()


def _signature_payload(method: str, path: str, timestamp: str, body_sha256: str) -> bytes:
    return "\n".join([method.upper(), path, timestamp, body_sha256]).encode()


def build_internal_auth_headers(
    method: str,
    path: str,
    body: bytes = b"",
    shared_secret: str = "",
) -> Mapping[str, str]:
    secret = shared_secret.strip()
    if not secret:
        return {}

    timestamp = str(int(time.time() * 1000))
    body_sha256 = _sha256_hex(body)
    signature = hmac.new(
        secret.encode(),
        _signature_payload(method, path, timestamp, body_sha256),
        hashlib.sha256,
    ).hexdigest()
    return {
        HEADER_TIMESTAMP: timestamp,
        HEADER_CONTENT_SHA256: body_sha256,
        HEADER_SIGNATURE: signature,
    }


async def verify_internal_auth(
    request: Request,
    shared_secret: str,
    max_skew_ms: int,
) -> None:
    secret = shared_secret.strip()
    if not secret:
        return

    timestamp = request.headers.get(HEADER_TIMESTAMP, "").strip()
    body_sha256 = request.headers.get(HEADER_CONTENT_SHA256, "").strip().lower()
    signature = request.headers.get(HEADER_SIGNATURE, "").strip().lower()
    if not timestamp or not body_sha256 or not signature:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="missing internal auth headers",
        )

    try:
        timestamp_ms = int(timestamp)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="internal auth timestamp outside allowed window",
        ) from exc

    if abs(int(time.time() * 1000) - timestamp_ms) > max_skew_ms:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="internal auth timestamp outside allowed window",
        )

    body = await request.body()
    expected_body_sha256 = _sha256_hex(body)
    if not hmac.compare_digest(body_sha256, expected_body_sha256):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="internal auth body hash mismatch",
        )

    path = request.url.path
    if request.url.query:
        path = f"{path}?{request.url.query}"
    expected_signature = hmac.new(
        secret.encode(),
        _signature_payload(request.method, path, timestamp, body_sha256),
        hashlib.sha256,
    ).hexdigest()
    if not hmac.compare_digest(signature, expected_signature):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="invalid internal auth signature",
        )
