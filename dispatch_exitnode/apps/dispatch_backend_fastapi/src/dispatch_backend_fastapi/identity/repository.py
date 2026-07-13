from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache
from threading import RLock

from ..common.config import get_dispatch_control_settings
from ..dispatch_control.models import WalletNonceResponse, WalletSession
from ..dispatch_control.schema import (
    open_dispatch_database,
    prepare_dispatch_schema,
    resolve_dispatch_db_path,
)


@dataclass(frozen=True)
class WalletNonceRecord:
    wallet_address: str
    nonce: str
    message: str
    issued_at: str | None
    expires_at: str
    used: bool


class IdentityRepository:
    def __init__(self, db_path: str | None) -> None:
        self.db_path = resolve_dispatch_db_path(db_path)
        self.db = open_dispatch_database(self.db_path)
        prepare_dispatch_schema(self.db)
        self._lock = RLock()

    def upsert_wallet_nonce(self, payload: WalletNonceResponse) -> None:
        with self._lock:
            self.db.execute(
                """
                INSERT OR REPLACE INTO wallet_nonces (
                  wallet_address,
                  nonce,
                  message,
                  issued_at,
                  expires_at,
                  used
                ) VALUES (?, ?, ?, ?, ?, 0)
                """,
                (
                    payload.wallet_address,
                    payload.nonce,
                    payload.message,
                    payload.issued_at,
                    payload.expires_at,
                ),
            )
            self.db.commit()

    def get_wallet_nonce(self, wallet_address: str) -> WalletNonceRecord | None:
        with self._lock:
            row = self.db.execute(
                "SELECT * FROM wallet_nonces WHERE wallet_address = ?",
                (wallet_address,),
            ).fetchone()
        if row is None:
            return None
        return WalletNonceRecord(
            wallet_address=str(row["wallet_address"]),
            nonce=str(row["nonce"]),
            message=str(row["message"]),
            issued_at=str(row["issued_at"]) if row["issued_at"] is not None else None,
            expires_at=str(row["expires_at"]),
            used=int(row["used"]) == 1,
        )

    def delete_wallet_nonce(self, wallet_address: str) -> None:
        with self._lock:
            self.db.execute(
                "DELETE FROM wallet_nonces WHERE wallet_address = ?",
                (wallet_address,),
            )
            self.db.commit()

    def mark_wallet_nonce_used_and_insert_session(
        self,
        wallet_address: str,
        session: WalletSession,
    ) -> None:
        with self._lock:
            self.db.execute(
                "UPDATE wallet_nonces SET used = 1 WHERE wallet_address = ?",
                (wallet_address,),
            )
            self.db.execute(
                """
                INSERT INTO wallet_sessions (
                  session_id,
                  wallet_address,
                  role,
                  created_at,
                  expires_at
                ) VALUES (?, ?, ?, ?, ?)
                """,
                (
                    session.session_id,
                    session.wallet_address,
                    session.role,
                    session.created_at,
                    session.expires_at,
                ),
            )
            self.db.commit()

    def get_wallet_session(self, session_id: str) -> WalletSession | None:
        with self._lock:
            row = self.db.execute(
                "SELECT * FROM wallet_sessions WHERE session_id = ?",
                (session_id,),
            ).fetchone()
        if row is None:
            return None
        return WalletSession(
            session_id=str(row["session_id"]),
            wallet_address=str(row["wallet_address"]),
            role=str(row["role"] or "user"),
            created_at=str(row["created_at"]),
            expires_at=str(row["expires_at"]),
        )

    def list_wallet_sessions(self) -> list[WalletSession]:
        with self._lock:
            rows = self.db.execute(
                """
                SELECT *
                FROM wallet_sessions
                ORDER BY created_at DESC, session_id DESC
                """
            ).fetchall()
        return [
            WalletSession(
                session_id=str(row["session_id"]),
                wallet_address=str(row["wallet_address"]),
                role=str(row["role"] or "user"),
                created_at=str(row["created_at"]),
                expires_at=str(row["expires_at"]),
            )
            for row in rows
        ]

    def delete_wallet_session(self, session_id: str) -> None:
        with self._lock:
            self.db.execute(
                "DELETE FROM wallet_sessions WHERE session_id = ?",
                (session_id,),
            )
            self.db.commit()

    def cleanup_expired_wallet_auth_state(self, reference_time: str) -> dict[str, int]:
        with self._lock:
            nonce_result = self.db.execute(
                "DELETE FROM wallet_nonces WHERE expires_at <= ?",
                (reference_time,),
            )
            session_result = self.db.execute(
                "DELETE FROM wallet_sessions WHERE expires_at <= ?",
                (reference_time,),
            )
            self.db.commit()
        return {
            "nonces_deleted": int(nonce_result.rowcount if nonce_result.rowcount is not None else 0),
            "sessions_deleted": int(session_result.rowcount if session_result.rowcount is not None else 0),
        }


@lru_cache(maxsize=1)
def get_identity_repository() -> IdentityRepository:
    settings = get_dispatch_control_settings()
    return IdentityRepository(settings.dispatch_control_db_path or settings.dispatch_db_path)
