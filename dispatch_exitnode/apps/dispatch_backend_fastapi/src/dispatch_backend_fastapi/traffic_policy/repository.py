from __future__ import annotations

import json
import sqlite3
from datetime import UTC, datetime
from functools import lru_cache
from threading import RLock

from ..common.config import get_traffic_server_settings
from .models import (
    KickDirective,
    KickDirectiveInput,
    PolicySnapshot,
    QuotaSnapshot,
    SubscriptionRegistration,
    SubscriptionStateSnapshot,
    TokenAuthState,
    TokenBinding,
    TokenPolicy,
    UsageReportPayload,
)
from .schema import (
    get_traffic_database_status,
    open_traffic_database,
    prepare_traffic_schema,
    resolve_traffic_db_path,
)


def _now_iso() -> str:
    return datetime.now(UTC).isoformat()


class TrafficPolicyRepository:
    def __init__(self, db_path: str | None) -> None:
        self.db_path = resolve_traffic_db_path(db_path)
        self.db = open_traffic_database(self.db_path)
        prepare_traffic_schema(self.db)
        self._lock = RLock()
        self.policy_version = 1

    def _get_quota_row(self, subscription_id: str) -> sqlite3.Row | None:
        return self.db.execute(
            "SELECT * FROM quotas WHERE subscription_id = ?",
            (subscription_id,),
        ).fetchone()

    def _list_token_rows(self, subscription_id: str) -> list[sqlite3.Row]:
        return self.db.execute(
            """
            SELECT subscription_id, token_id, status, updated_at
            FROM subscription_tokens
            WHERE subscription_id = ?
            ORDER BY updated_at DESC, token_id ASC
            """,
            (subscription_id,),
        ).fetchall()

    def _get_token_row(self, subscription_id: str, token_id: str) -> sqlite3.Row | None:
        return self.db.execute(
            """
            SELECT subscription_id, token_id, status, updated_at
            FROM subscription_tokens
            WHERE subscription_id = ? AND token_id = ?
            """,
            (subscription_id, token_id),
        ).fetchone()

    def _list_known_exit_nodes(self, subscription_id: str, token_id: str | None = None) -> list[str]:
        if token_id:
            rows = self.db.execute(
                """
                SELECT DISTINCT exit_node_id
                FROM usage_reports
                WHERE subscription_id = ? AND token_id = ?
                ORDER BY exit_node_id ASC
                """,
                (subscription_id, token_id),
            ).fetchall()
        else:
            rows = self.db.execute(
                """
                SELECT DISTINCT exit_node_id
                FROM usage_reports
                WHERE subscription_id = ?
                ORDER BY exit_node_id ASC
                """,
                (subscription_id,),
            ).fetchall()
        return [
            str(row["exit_node_id"])
            for row in rows
            if row["exit_node_id"] is not None and str(row["exit_node_id"]).strip()
        ]

    def _list_session_ids(self, exit_node_id: str, token_id: str) -> list[str]:
        rows = self.db.execute(
            """
            SELECT DISTINCT session_id
            FROM usage_reports
            WHERE exit_node_id = ? AND token_id = ?
            ORDER BY window_ended_at DESC
            LIMIT 256
            """,
            (exit_node_id, token_id),
        ).fetchall()
        return [str(row["session_id"]) for row in rows if row["session_id"] is not None]

    def _effective_policy(self, quota_row: sqlite3.Row, token_status: str) -> tuple[str, str, bool]:
        if token_status == "rotated":
            return "rotated", "token rotated", True
        if token_status == "revoked":
            return "revoked", "token revoked", True
        total_bytes = int(quota_row["total_bytes"])
        used_bytes = int(quota_row["used_bytes"])
        if total_bytes > 0 and used_bytes >= total_bytes:
            return "quota_exceeded", "quota exceeded", True
        return "active", "within quota", False

    def _quota_snapshot(self, quota_row: sqlite3.Row) -> QuotaSnapshot:
        total_bytes = int(quota_row["total_bytes"])
        used_bytes = int(quota_row["used_bytes"])
        return QuotaSnapshot(
            total_bytes=total_bytes,
            used_bytes=used_bytes,
            remaining_bytes=max(total_bytes - used_bytes, 0),
        )

    def _enqueue_kick_directive_if_needed(self, input_model: KickDirectiveInput) -> KickDirective | None:
        existing = self.db.execute(
            """
            SELECT directive_id
            FROM kick_directives
            WHERE exit_node_id = ?
              AND token_id = ?
              AND COALESCE(subscription_id, '') = COALESCE(?, '')
              AND reason = ?
              AND status = 'pending'
            LIMIT 1
            """,
            (
                input_model.exit_node_id,
                input_model.token_id,
                input_model.subscription_id,
                input_model.reason,
            ),
        ).fetchone()
        if existing is not None:
            return None
        return self.enqueue_kick_directive(input_model)

    def _queue_kick_for_token(self, subscription_id: str, token_id: str, reason: str) -> None:
        for exit_node_id in self._list_known_exit_nodes(subscription_id, token_id):
            self._enqueue_kick_directive_if_needed(
                KickDirectiveInput(
                    exit_node_id=exit_node_id,
                    token_id=token_id,
                    subscription_id=subscription_id,
                    reason=reason,
                    session_ids=self._list_session_ids(exit_node_id, token_id),
                )
            )

    def _queue_kick_for_subscription(self, subscription_id: str, reason: str) -> None:
        for token_row in self._list_token_rows(subscription_id):
            if str(token_row["status"]) != "active":
                continue
            self._queue_kick_for_token(subscription_id, str(token_row["token_id"]), reason)

    def _touch_known_token(self, subscription_id: str, token_id: str, now: str) -> str:
        existing = self._get_token_row(subscription_id, token_id)
        if existing is None:
            self.db.execute(
                """
                INSERT INTO subscription_tokens (subscription_id, token_id, status, updated_at)
                VALUES (?, ?, ?, ?)
                """,
                (subscription_id, token_id, "active", now),
            )
            return "active"
        self.db.execute(
            """
            UPDATE subscription_tokens
            SET updated_at = ?
            WHERE subscription_id = ? AND token_id = ?
            """,
            (now, subscription_id, token_id),
        )
        return str(existing["status"])

    def record_usage(self, payload: UsageReportPayload) -> dict[str, object]:
        now = _now_iso()
        with self._lock:
            result = self.db.execute(
                """
                INSERT OR IGNORE INTO usage_reports (
                  report_id,
                  exit_node_id,
                  binding_id,
                  subscription_id,
                  token_id,
                  wallet_address,
                  session_id,
                  client_identity,
                  auth_type,
                  window_started_at,
                  window_ended_at,
                  tx_bytes_delta,
                  rx_bytes_delta,
                  total_bytes_delta,
                  ingested_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    payload.report_id,
                    payload.exit_node_id,
                    payload.binding_id,
                    payload.subscription_id,
                    payload.token_id,
                    payload.wallet_address,
                    payload.session_id,
                    payload.client_identity,
                    payload.auth_type,
                    payload.window_started_at,
                    payload.window_ended_at,
                    payload.tx_bytes_delta,
                    payload.rx_bytes_delta,
                    payload.total_bytes_delta,
                    now,
                ),
            )
            quota_row = self._get_quota_row(payload.subscription_id)
            if quota_row is None:
                self.db.execute(
                    """
                    INSERT INTO quotas (
                      subscription_id,
                      wallet_address,
                      total_bytes,
                      used_bytes,
                      updated_at
                    ) VALUES (?, ?, ?, ?, ?)
                    """,
                    (payload.subscription_id, payload.wallet_address, 0, 0, now),
                )
                quota_row = self._get_quota_row(payload.subscription_id)
            if quota_row is None:
                raise ValueError("quota initialization failed")
            if int(result.rowcount or 0) > 0:
                self.db.execute(
                    "UPDATE quotas SET used_bytes = ?, updated_at = ? WHERE subscription_id = ?",
                    (
                        int(quota_row["used_bytes"]) + payload.total_bytes_delta,
                        now,
                        payload.subscription_id,
                    ),
                )
                self.policy_version += 1
            token_status = self._touch_known_token(payload.subscription_id, payload.token_id, now)
            updated_quota = self._get_quota_row(payload.subscription_id)
            if updated_quota is None:
                raise ValueError("quota missing after usage update")
            policy_status = (
                "active"
                if int(updated_quota["total_bytes"]) > 0 and int(updated_quota["used_bytes"]) < int(updated_quota["total_bytes"])
                else "quota_exceeded"
            )
            if token_status != "active":
                self._queue_kick_for_token(
                    payload.subscription_id,
                    payload.token_id,
                    "token rotated" if token_status == "rotated" else "token revoked",
                )
            elif policy_status == "quota_exceeded":
                self._queue_kick_for_subscription(payload.subscription_id, "quota exceeded")
            self.db.commit()
        return {
            "inserted": int(result.rowcount or 0) > 0,
            "policy_status": policy_status,
        }

    def register_subscription(self, subscription: SubscriptionRegistration) -> None:
        now = _now_iso()
        with self._lock:
            self.db.execute(
                """
                INSERT OR REPLACE INTO quotas (
                  subscription_id,
                  wallet_address,
                  total_bytes,
                  used_bytes,
                  updated_at
                ) VALUES (
                  ?, ?, ?, COALESCE((SELECT used_bytes FROM quotas WHERE subscription_id = ?), 0), ?
                )
                """,
                (
                    subscription.subscription_id,
                    subscription.wallet_address,
                    subscription.total_bytes,
                    subscription.subscription_id,
                    now,
                ),
            )
            incoming_active_tokens = set(subscription.token_ids)
            for token_id in incoming_active_tokens:
                self.db.execute(
                    """
                    INSERT OR REPLACE INTO subscription_tokens (
                      subscription_id,
                      token_id,
                      status,
                      updated_at
                    ) VALUES (?, ?, ?, ?)
                    """,
                    (subscription.subscription_id, token_id, "active", now),
                )
            for token_row in self._list_token_rows(subscription.subscription_id):
                if str(token_row["status"]) == "active" and str(token_row["token_id"]) not in incoming_active_tokens:
                    self.db.execute(
                        """
                        UPDATE subscription_tokens
                        SET status = 'rotated', updated_at = ?
                        WHERE subscription_id = ? AND token_id = ?
                        """,
                        (now, subscription.subscription_id, str(token_row["token_id"])),
                    )
                    self._queue_kick_for_token(
                        subscription.subscription_id,
                        str(token_row["token_id"]),
                        "token rotated",
                    )
            self.policy_version += 1
            self.db.commit()

    def get_policy(self, subscription_id: str) -> PolicySnapshot | None:
        with self._lock:
            quota_row = self._get_quota_row(subscription_id)
            if quota_row is None:
                return None
            token_rows = self._list_token_rows(subscription_id)
        token_policies = []
        for token_row in token_rows:
            status, reason, kick_existing_sessions = self._effective_policy(quota_row, str(token_row["status"]))
            token_policies.append(
                TokenPolicy(
                    token_id=str(token_row["token_id"]),
                    subscription_id=subscription_id,
                    status=status,
                    reason=reason,
                    kick_existing_sessions=kick_existing_sessions,
                )
            )
        return PolicySnapshot(
            exit_node_id="managed-exit",
            version=self.policy_version,
            generated_at=_now_iso(),
            default_action="deny",
            token_policies=token_policies,
        )

    def get_token_auth_state(self, subscription_id: str, token_id: str) -> TokenAuthState | None:
        with self._lock:
            quota_row = self._get_quota_row(subscription_id)
            if quota_row is None:
                return None
            token_row = self._get_token_row(subscription_id, token_id)
        quota = self._quota_snapshot(quota_row)
        if token_row is None:
            return TokenAuthState(
                can_auth=False,
                status="unknown_token",
                reason="token not registered with traffic_server",
                quota=quota,
            )
        status, reason, _kick = self._effective_policy(quota_row, str(token_row["status"]))
        return TokenAuthState(
            can_auth=status == "active",
            status=status,
            reason=reason,
            quota=quota,
        )

    def get_token_binding(self, token_id: str) -> TokenBinding | None:
        with self._lock:
            row = self.db.execute(
                """
                SELECT
                  st.token_id,
                  st.subscription_id,
                  st.status,
                  q.wallet_address
                FROM subscription_tokens st
                JOIN quotas q ON q.subscription_id = st.subscription_id
                WHERE st.token_id = ?
                ORDER BY st.updated_at DESC
                LIMIT 1
                """,
                (token_id,),
            ).fetchone()
        if row is None:
            return None
        return TokenBinding(
            token_id=str(row["token_id"]),
            subscription_id=str(row["subscription_id"]),
            wallet_address=str(row["wallet_address"]),
            token_status=str(row["status"]),
        )

    def get_subscription_state(self, subscription_id: str) -> SubscriptionStateSnapshot | None:
        with self._lock:
            quota_row = self._get_quota_row(subscription_id)
            if quota_row is None:
                return None
            token_rows = self._list_token_rows(subscription_id)
        token_policies = []
        for token_row in token_rows:
            status, reason, kick_existing_sessions = self._effective_policy(quota_row, str(token_row["status"]))
            token_policies.append(
                TokenPolicy(
                    token_id=str(token_row["token_id"]),
                    subscription_id=subscription_id,
                    status=status,
                    reason=reason,
                    kick_existing_sessions=kick_existing_sessions,
                )
            )
        quota = self._quota_snapshot(quota_row)
        return SubscriptionStateSnapshot(
            subscription_id=subscription_id,
            wallet_address=str(quota_row["wallet_address"]),
            status="quota_exceeded" if quota.total_bytes > 0 and quota.used_bytes >= quota.total_bytes else "active",
            updated_at=str(quota_row["updated_at"]),
            quota=quota,
            token_policies=token_policies,
        )

    def get_subscription_states(self, subscription_ids: list[str]) -> list[SubscriptionStateSnapshot]:
        unique_ids = list(dict.fromkeys(value for value in subscription_ids if value))
        snapshots: list[SubscriptionStateSnapshot] = []
        for subscription_id in unique_ids:
            snapshot = self.get_subscription_state(subscription_id)
            if snapshot is not None:
                snapshots.append(snapshot)
        return snapshots

    def enqueue_kick_directive(self, input_model: KickDirectiveInput) -> KickDirective:
        now = _now_iso()
        with self._lock:
            result = self.db.execute(
                """
                INSERT INTO kick_directives (
                  exit_node_id,
                  token_id,
                  subscription_id,
                  reason,
                  session_ids_json,
                  status,
                  issued_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    input_model.exit_node_id,
                    input_model.token_id,
                    input_model.subscription_id,
                    input_model.reason,
                    json.dumps(input_model.session_ids),
                    "pending",
                    now,
                ),
            )
            self.db.commit()
        return KickDirective(
            directive_id=int(result.lastrowid),
            exit_node_id=input_model.exit_node_id,
            token_id=input_model.token_id,
            subscription_id=input_model.subscription_id,
            reason=input_model.reason,
            session_ids=input_model.session_ids,
            status="pending",
            issued_at=now,
        )

    def pull_kick_directives(self, exit_node_id: str, limit: int) -> list[KickDirective]:
        with self._lock:
            rows = self.db.execute(
                """
                SELECT
                  directive_id,
                  exit_node_id,
                  token_id,
                  subscription_id,
                  reason,
                  session_ids_json,
                  status,
                  issued_at
                FROM kick_directives
                WHERE exit_node_id = ? AND status = 'pending'
                ORDER BY directive_id ASC
                LIMIT ?
                """,
                (exit_node_id, limit),
            ).fetchall()
        directives: list[KickDirective] = []
        for row in rows:
            try:
                parsed = json.loads(str(row["session_ids_json"]))
                session_ids = [value for value in parsed if isinstance(value, str)] if isinstance(parsed, list) else []
            except json.JSONDecodeError:
                session_ids = []
            directives.append(
                KickDirective(
                    directive_id=int(row["directive_id"]),
                    exit_node_id=str(row["exit_node_id"]),
                    token_id=str(row["token_id"]),
                    subscription_id=str(row["subscription_id"]) if row["subscription_id"] is not None else None,
                    reason=str(row["reason"]),
                    session_ids=session_ids,
                    status="pending",
                    issued_at=str(row["issued_at"]),
                )
            )
        return directives

    def ack_kick_directives(self, directive_ids: list[int]) -> int:
        filtered = [directive_id for directive_id in directive_ids if isinstance(directive_id, int) and directive_id > 0]
        if not filtered:
            return 0
        placeholders = ", ".join(["?"] * len(filtered))
        with self._lock:
            result = self.db.execute(
                f"""
                UPDATE kick_directives
                SET status = 'acked', acked_at = ?
                WHERE directive_id IN ({placeholders})
                """,
                (_now_iso(), *filtered),
            )
            self.db.commit()
        return int(result.rowcount or 0)

    def get_storage_status(self) -> dict[str, object]:
        with self._lock:
            return get_traffic_database_status(self.db, self.db_path)


@lru_cache(maxsize=1)
def get_traffic_policy_repository() -> TrafficPolicyRepository:
    settings = get_traffic_server_settings()
    return TrafficPolicyRepository(settings.traffic_db_path)
