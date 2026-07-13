from __future__ import annotations

import re
import secrets
from datetime import UTC, datetime, timedelta
from functools import lru_cache

from ..common.config import DispatchControlSettings, get_dispatch_control_settings
from ..common.roles import HumanRole
from ..dispatch_control.models import WalletSession
from ..dispatch_control.siwe import create_wallet_login_nonce, load_siwe_config
from .repository import IdentityRepository, get_identity_repository


ADDRESS_RE = re.compile(r"^0x[a-fA-F0-9]{40}$")


def _normalize_address(address: str) -> str:
    normalized = address.strip().lower()
    if not ADDRESS_RE.fullmatch(normalized):
        raise ValueError("invalid wallet_address")
    return normalized


def _make_session_id() -> str:
    return f"sess_{secrets.token_hex(6)}"


def _now_iso() -> str:
    return datetime.now(UTC).isoformat()


def _plus_ms(ms: int) -> str:
    return (datetime.now(UTC) + timedelta(milliseconds=ms)).isoformat()


def _load_recover_account():
    try:
        from eth_account import Account
        from eth_account.messages import encode_defunct
    except ImportError as exc:  # pragma: no cover - dependency resolution
        raise RuntimeError("eth-account dependency is required for SIWE verification") from exc
    return Account, encode_defunct


def _parse_admin_wallets(value: str | None) -> set[str]:
    if not value:
        return set()
    return {
        _normalize_address(item)
        for item in value.split(",")
        if item.strip()
    }


class IdentityService:
    def __init__(self, repository: IdentityRepository, settings: DispatchControlSettings) -> None:
        self.repository = repository
        self.settings = settings
        self.admin_wallets = _parse_admin_wallets(settings.dispatch_admin_wallets)

    def resolve_human_role(self, wallet_address: str) -> HumanRole:
        normalized = _normalize_address(wallet_address)
        if normalized in self.admin_wallets:
            return HumanRole.ADMIN
        return HumanRole.USER

    def create_nonce(self, wallet_address: str):
        self.cleanup_expired_wallet_auth_state()
        normalized = _normalize_address(wallet_address)
        resources = None
        if self.settings.siwe_resources:
            resources = [
                value.strip()
                for value in self.settings.siwe_resources.split(",")
                if value.strip()
            ]
        config = load_siwe_config(
            public_base_url=self.settings.public_base_url,
            scheme=self.settings.siwe_scheme,
            domain=self.settings.siwe_domain,
            uri=self.settings.siwe_uri,
            chain_id=self.settings.siwe_chain_id,
            statement=self.settings.siwe_statement,
            resources=resources,
        )
        payload = create_wallet_login_nonce(
            normalized,
            self.settings.dispatch_wallet_nonce_ttl_ms,
            config,
        )
        self.repository.upsert_wallet_nonce(payload)
        return payload

    def verify_wallet_signature(
        self,
        *,
        wallet_address: str,
        nonce: str,
        message: str,
        signature: str,
    ):
        normalized = _normalize_address(wallet_address)
        nonce_record = self.repository.get_wallet_nonce(normalized)
        if nonce_record is None:
            raise ValueError("nonce not found")
        if nonce_record.used:
            raise ValueError("nonce already used")
        if nonce_record.nonce != nonce or nonce_record.message != message:
            raise ValueError("nonce payload mismatch")
        if datetime.fromisoformat(nonce_record.expires_at.replace("Z", "+00:00")) <= datetime.now(UTC):
            self.repository.delete_wallet_nonce(normalized)
            raise ValueError("nonce expired")

        account, encode_defunct = _load_recover_account()
        try:
            recovered = account.recover_message(
                encode_defunct(text=message),
                signature=signature,
            )
        except Exception as exc:  # pragma: no cover - library validation
            raise ValueError("wallet verification failed") from exc
        if _normalize_address(str(recovered)) != normalized:
            raise ValueError("signature does not match wallet")

        session = WalletSession(
            session_id=_make_session_id(),
            wallet_address=normalized,
            role=self.resolve_human_role(normalized),
            created_at=_now_iso(),
            expires_at=_plus_ms(self.settings.dispatch_wallet_session_ttl_ms),
        )
        self.repository.mark_wallet_nonce_used_and_insert_session(normalized, session)
        return session

    def require_wallet_session(self, session_id: str, wallet_address: str | None = None) -> WalletSession:
        session = self.repository.get_wallet_session(session_id)
        if session is None:
            raise ValueError("session not found")
        if datetime.fromisoformat(session.expires_at.replace("Z", "+00:00")) <= datetime.now(UTC):
            self.repository.delete_wallet_session(session.session_id)
            raise ValueError("session expired")
        if wallet_address and _normalize_address(wallet_address) != session.wallet_address:
            raise ValueError("session does not match wallet")
        return session

    def require_admin_session(self, session_id: str, wallet_address: str | None = None) -> WalletSession:
        session = self.require_wallet_session(session_id, wallet_address)
        if session.role != HumanRole.ADMIN:
            raise ValueError("admin session required")
        return session

    def list_wallet_sessions(self) -> list[WalletSession]:
        self.cleanup_expired_wallet_auth_state()
        return self.repository.list_wallet_sessions()

    def cleanup_expired_wallet_auth_state(self):
        return self.repository.cleanup_expired_wallet_auth_state(_now_iso())


@lru_cache(maxsize=1)
def get_identity_service() -> IdentityService:
    return IdentityService(
        get_identity_repository(),
        get_dispatch_control_settings(),
    )
