from __future__ import annotations

import secrets
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from urllib.parse import urljoin, urlparse

from .models import WalletNonceResponse, WalletSiwePayload


DEFAULT_PUBLIC_BASE_URL = "http://127.0.0.1:4000"
DEFAULT_CHAIN_ID = 8453
DEFAULT_STATEMENT = "Sign in to Dispatch ExitNode to manage wallet-backed exit subscriptions."
DEFAULT_RESOURCE_PATHS = ["/api/plans", "/api/subscriptions"]


@dataclass(frozen=True)
class SiweConfig:
    scheme: str
    domain: str
    uri: str
    chain_id: int
    statement: str
    resources: list[str]


def _base_url(public_base_url: str) -> str:
    return public_base_url.strip() or DEFAULT_PUBLIC_BASE_URL


def _parsed_base_url(public_base_url: str):
    return urlparse(_base_url(public_base_url))


def _default_resources(public_base_url: str) -> list[str]:
    base = _base_url(public_base_url)
    return [urljoin(base, path) for path in DEFAULT_RESOURCE_PATHS]


def _request_id(nonce: str) -> str:
    return f"dispatch-wallet-login:{nonce}"


def load_siwe_config(
    *,
    public_base_url: str,
    scheme: str | None = None,
    domain: str | None = None,
    uri: str | None = None,
    chain_id: int = DEFAULT_CHAIN_ID,
    statement: str | None = None,
    resources: list[str] | None = None,
) -> SiweConfig:
    parsed = _parsed_base_url(public_base_url)
    resolved_scheme = (scheme or parsed.scheme or "http").strip()
    resolved_domain = (domain or parsed.netloc or parsed.path).strip()
    resolved_uri = (uri or _base_url(public_base_url)).strip()
    if chain_id <= 0:
        raise ValueError("invalid SIWE chain_id")
    return SiweConfig(
        scheme=resolved_scheme,
        domain=resolved_domain,
        uri=resolved_uri,
        chain_id=chain_id,
        statement=(statement or DEFAULT_STATEMENT).strip(),
        resources=[resource for resource in (resources or _default_resources(public_base_url)) if resource.strip()],
    )


def _build_message(wallet_address: str, nonce: str, issued_at: str, expires_at: str, config: SiweConfig) -> str:
    lines = [
        f"{config.scheme}://{config.domain} wants you to sign in with your Ethereum account:",
        wallet_address,
        "",
        config.statement,
        "",
        f"URI: {config.uri}",
        "Version: 1",
        f"Chain ID: {config.chain_id}",
        f"Nonce: {nonce}",
        f"Issued At: {issued_at}",
        f"Expiration Time: {expires_at}",
        f"Request ID: {_request_id(nonce)}",
    ]
    if config.resources:
        lines.append("Resources:")
        lines.extend(f"- {resource}" for resource in config.resources)
    return "\n".join(lines)


def create_wallet_login_nonce(wallet_address: str, ttl_ms: int, config: SiweConfig) -> WalletNonceResponse:
    issued_at_dt = datetime.now(UTC)
    expires_at_dt = issued_at_dt + timedelta(milliseconds=ttl_ms)
    issued_at = issued_at_dt.isoformat()
    expires_at = expires_at_dt.isoformat()
    nonce = secrets.token_urlsafe(18)
    return WalletNonceResponse(
        wallet_address=wallet_address,
        nonce=nonce,
        message=_build_message(wallet_address, nonce, issued_at, expires_at, config),
        issued_at=issued_at,
        expires_at=expires_at,
        used=False,
        siwe=WalletSiwePayload(
            scheme=config.scheme,
            domain=config.domain,
            uri=config.uri,
            chain_id=config.chain_id,
            statement=config.statement,
            issued_at=issued_at,
            expires_at=expires_at,
            request_id=_request_id(nonce),
            resources=list(config.resources),
        ),
    )
