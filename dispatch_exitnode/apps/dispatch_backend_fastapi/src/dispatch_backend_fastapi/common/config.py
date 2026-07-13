from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


APP_ROOT = Path(__file__).resolve().parents[3]


def _strip_quotes(value: str) -> str:
    trimmed = value.strip()
    if len(trimmed) >= 2 and trimmed[0] == trimmed[-1] and trimmed[0] in {"'", '"'}:
        return trimmed[1:-1]
    return trimmed


def _candidate_env_files() -> list[Path]:
    explicit = os.environ.get("DISPATCH_BACKEND_ENV_FILE")
    candidates: list[Path] = []
    if explicit and explicit.strip():
        candidates.append(Path(explicit).expanduser().resolve())
    candidates.extend(
        [
            APP_ROOT / ".env",
            APP_ROOT / ".env.local",
        ]
    )
    return candidates


def _load_env_files() -> None:
    for path in _candidate_env_files():
        if not path.exists() or not path.is_file():
            continue
        for raw_line in path.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            normalized_key = key.strip()
            if not normalized_key or normalized_key in os.environ:
                continue
            os.environ[normalized_key] = _strip_quotes(value)


_load_env_files()


class BaseDispatchSettings(BaseSettings):
    dispatch_internal_shared_secret: str = ""
    dispatch_internal_auth_max_skew_ms: int = 300_000
    migration_stage: str = "skeleton"

    model_config = SettingsConfigDict(extra="ignore")


class DispatchControlSettings(BaseDispatchSettings):
    port: int = 4000
    public_base_url: str = "http://127.0.0.1:4000"
    dispatch_cors_allowed_origins: str | None = None
    dispatch_control_db_path: str | None = None
    dispatch_db_path: str | None = None
    dispatch_admin_wallets: str | None = None
    payment_network: str = "base-test"
    payment_mode: str = "base_ivpn_settlement_consume"
    base_rpc_url: str | None = "https://sepolia.base.org"
    base_chain_id: int = 84532
    ivpn_token_symbol: str = "IVPN"
    ivpn_token_address: str | None = "0x2e50fC68a0666b5d044d158461fB5f4A531Da18E"
    ivpn_settlement_address: str | None = "0x226f856D1dfaa1B095f9F724c3594E21Bb093CAf"
    payment_recipient_address: str | None = None
    ivpn_token_decimals: int = 6
    payment_confirmations: int = 1
    payment_window_seconds: int = 60 * 60
    payment_order_timestamp_skew_seconds: int = 5 * 60
    payment_accept_unverified: bool = False
    order_settlement_interval_ms: int = 5_000
    order_settlement_batch_size: int = 10
    dispatch_wallet_nonce_ttl_ms: int = 10 * 60 * 1000
    dispatch_wallet_session_ttl_ms: int = 24 * 60 * 60 * 1000
    siwe_scheme: str | None = None
    siwe_domain: str | None = None
    siwe_uri: str | None = None
    siwe_chain_id: int = 84532
    siwe_statement: str | None = None
    siwe_resources: str | None = None
    dispatch_rate_limit_nonce_window_ms: int = 5 * 60 * 1000
    dispatch_rate_limit_nonce_max_per_ip: int = 30
    dispatch_rate_limit_nonce_max_per_wallet: int = 5
    dispatch_rate_limit_verify_window_ms: int = 5 * 60 * 1000
    dispatch_rate_limit_verify_max_per_ip: int = 60
    dispatch_rate_limit_verify_max_per_wallet: int = 10
    dispatch_rate_limit_payment_submit_window_ms: int = 60 * 1000
    dispatch_rate_limit_payment_submit_max_per_ip: int = 20
    dispatch_rate_limit_payment_submit_max_per_session: int = 20
    dispatch_rate_limit_payment_submit_max_per_order: int = 20

    def cors_allowed_origins(self) -> list[str]:
        if self.dispatch_cors_allowed_origins:
            return [
                origin.strip()
                for origin in self.dispatch_cors_allowed_origins.split(",")
                if origin.strip()
            ]
        return [
            "http://127.0.0.1:4173",
            "http://localhost:4173",
            "http://127.0.0.1:4273",
            "http://localhost:4273",
        ]


class TrafficServerSettings(BaseDispatchSettings):
    port: int = 4201
    traffic_db_path: str | None = None


@lru_cache(maxsize=1)
def get_dispatch_control_settings() -> DispatchControlSettings:
    return DispatchControlSettings()


@lru_cache(maxsize=1)
def get_traffic_server_settings() -> TrafficServerSettings:
    return TrafficServerSettings()
