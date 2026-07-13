from __future__ import annotations

import sqlite3
from pathlib import Path


def resolve_traffic_db_path(input_path: str | None = None) -> Path:
    if input_path and input_path.strip():
        return Path(input_path).expanduser().resolve()
    apps_dir = Path(__file__).resolve().parents[3].parent
    dispatch_root = apps_dir.parent
    run_dir = (dispatch_root / ".run").resolve()
    preferred_path = run_dir / "traffic_server.db"
    compatibility_candidates = [
        run_dir / "traffic_server_fastapi.db",
        (apps_dir / "traffic_server" / "traffic_server.db").resolve(),
    ]
    for candidate in compatibility_candidates:
        if candidate.exists():
            return candidate.resolve()
    return preferred_path.resolve()


def open_traffic_database(db_path: str | Path | None = None) -> sqlite3.Connection:
    resolved = resolve_traffic_db_path(str(db_path) if db_path else None)
    resolved.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(resolved, check_same_thread=False)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA journal_mode = WAL")
    return db


def _table_exists(db: sqlite3.Connection, table: str) -> bool:
    row = db.execute(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
        (table,),
    ).fetchone()
    return row is not None


def prepare_traffic_schema(db: sqlite3.Connection) -> None:
    db.execute(
        """
        CREATE TABLE IF NOT EXISTS usage_reports (
          report_id TEXT PRIMARY KEY,
          exit_node_id TEXT NOT NULL,
          binding_id TEXT,
          subscription_id TEXT NOT NULL,
          token_id TEXT NOT NULL,
          wallet_address TEXT NOT NULL,
          session_id TEXT NOT NULL,
          client_identity TEXT,
          auth_type TEXT NOT NULL,
          window_started_at TEXT NOT NULL,
          window_ended_at TEXT NOT NULL,
          tx_bytes_delta INTEGER NOT NULL,
          rx_bytes_delta INTEGER NOT NULL,
          total_bytes_delta INTEGER NOT NULL,
          ingested_at TEXT NOT NULL
        )
        """
    )
    db.execute(
        """
        CREATE TABLE IF NOT EXISTS quotas (
          subscription_id TEXT PRIMARY KEY,
          wallet_address TEXT NOT NULL,
          total_bytes INTEGER NOT NULL,
          used_bytes INTEGER NOT NULL,
          updated_at TEXT NOT NULL
        )
        """
    )
    db.execute(
        """
        CREATE TABLE IF NOT EXISTS subscription_tokens (
          subscription_id TEXT NOT NULL,
          token_id TEXT NOT NULL,
          status TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (subscription_id, token_id)
        )
        """
    )
    db.execute(
        """
        CREATE INDEX IF NOT EXISTS idx_subscription_tokens_token_id
        ON subscription_tokens(token_id, updated_at DESC)
        """
    )
    db.execute(
        """
        CREATE TABLE IF NOT EXISTS kick_directives (
          directive_id INTEGER PRIMARY KEY AUTOINCREMENT,
          exit_node_id TEXT NOT NULL,
          token_id TEXT NOT NULL,
          subscription_id TEXT,
          reason TEXT NOT NULL,
          session_ids_json TEXT NOT NULL,
          status TEXT NOT NULL,
          issued_at TEXT NOT NULL,
          acked_at TEXT
        )
        """
    )
    db.commit()


def _read_count(db: sqlite3.Connection, table: str) -> int:
    if not _table_exists(db, table):
        return 0
    row = db.execute(f"SELECT COUNT(*) AS count FROM {table}").fetchone()
    return int(row["count"] if row else 0)


def _read_grouped_counts(db: sqlite3.Connection, sql: str) -> dict[str, int]:
    rows = db.execute(sql).fetchall()
    return {str(row["value"]): int(row["count"]) for row in rows}


def get_traffic_database_status(
    db: sqlite3.Connection,
    db_path: str | Path | None = None,
) -> dict[str, object]:
    resolved = resolve_traffic_db_path(str(db_path) if db_path else None)
    journal_row = db.execute("PRAGMA journal_mode").fetchone()
    quota_status = (
        _read_grouped_counts(
            db,
            """
            SELECT
              CASE
                WHEN total_bytes > 0 AND used_bytes >= total_bytes THEN 'quota_exceeded'
                ELSE 'active'
              END AS value,
              COUNT(*) AS count
            FROM quotas
            GROUP BY value
            ORDER BY value ASC
            """,
        )
        if _table_exists(db, "quotas")
        else {}
    )
    tokens_by_status = (
        _read_grouped_counts(
            db,
            """
            SELECT status AS value, COUNT(*) AS count
            FROM subscription_tokens
            GROUP BY status
            ORDER BY status ASC
            """,
        )
        if _table_exists(db, "subscription_tokens")
        else {}
    )
    kicks_by_status = (
        _read_grouped_counts(
            db,
            """
            SELECT status AS value, COUNT(*) AS count
            FROM kick_directives
            GROUP BY status
            ORDER BY status ASC
            """,
        )
        if _table_exists(db, "kick_directives")
        else {}
    )
    usage_totals = (
        db.execute(
            """
            SELECT
              COALESCE(SUM(tx_bytes_delta), 0) AS tx_bytes,
              COALESCE(SUM(rx_bytes_delta), 0) AS rx_bytes,
              COALESCE(SUM(total_bytes_delta), 0) AS total_bytes
            FROM usage_reports
            """
        ).fetchone()
        if _table_exists(db, "usage_reports")
        else None
    )
    return {
        "db_path": str(resolved),
        "journal_mode": str(journal_row[0]) if journal_row else "unknown",
        "tables": {
            "usage_reports": _read_count(db, "usage_reports"),
            "quotas": _read_count(db, "quotas"),
            "subscription_tokens": _read_count(db, "subscription_tokens"),
            "kick_directives": _read_count(db, "kick_directives"),
        },
        "quota_status": quota_status,
        "tokens_by_status": tokens_by_status,
        "kicks_by_status": kicks_by_status,
        "usage_totals": {
            "tx_bytes": int(usage_totals["tx_bytes"] if usage_totals else 0),
            "rx_bytes": int(usage_totals["rx_bytes"] if usage_totals else 0),
            "total_bytes": int(usage_totals["total_bytes"] if usage_totals else 0),
        },
    }
