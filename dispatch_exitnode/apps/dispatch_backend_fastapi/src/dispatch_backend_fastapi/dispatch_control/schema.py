from __future__ import annotations

import sqlite3
from pathlib import Path


def resolve_dispatch_db_path(input_path: str | None = None) -> Path:
    if input_path and input_path.strip():
        return Path(input_path).expanduser().resolve()

    apps_dir = Path(__file__).resolve().parents[3].parent
    dispatch_root = apps_dir.parent
    run_dir = (dispatch_root / ".run").resolve()
    preferred_path = run_dir / "dispatch_control.db"
    compatibility_candidates = [
        run_dir / "dispatch_control_fastapi.db",
        run_dir / "dispatch_api.db",
        (apps_dir / "dispatch_control" / "dispatch_control.db").resolve(),
        (apps_dir / "dispatch_control" / "dispatch_api.db").resolve(),
    ]
    for candidate in compatibility_candidates:
        if candidate.exists():
            return candidate.resolve()
    return preferred_path.resolve()


def open_dispatch_database(db_path: str | Path | None = None) -> sqlite3.Connection:
    resolved = resolve_dispatch_db_path(str(db_path) if db_path else None)
    resolved.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(resolved, check_same_thread=False)
    db.row_factory = sqlite3.Row
    try:
        db.execute("PRAGMA journal_mode = WAL")
    except sqlite3.OperationalError as exc:
        if "locked" not in str(exc).lower():
            raise
    return db


def _table_exists(db: sqlite3.Connection, table: str) -> bool:
    row = db.execute(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
        (table,),
    ).fetchone()
    return row is not None


def _table_column_names(db: sqlite3.Connection, table: str) -> set[str]:
    if not _table_exists(db, table):
        return set()
    rows = db.execute(f"PRAGMA table_info({table})").fetchall()
    return {str(row["name"]) for row in rows}


def _ensure_column(db: sqlite3.Connection, table: str, column: str, definition: str) -> None:
    if column in _table_column_names(db, table):
        return
    db.execute(f"ALTER TABLE {table} ADD COLUMN {definition}")


def prepare_dispatch_schema(db: sqlite3.Connection) -> None:
    db.execute(
        """
        CREATE TABLE IF NOT EXISTS plans (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          description TEXT,
          marketing_badge TEXT,
          chain_id TEXT NOT NULL,
          token_symbol TEXT NOT NULL,
          price_amount TEXT NOT NULL,
          quota_bytes INTEGER NOT NULL,
          duration_days INTEGER NOT NULL,
          regions_json TEXT NOT NULL,
          node_pool_id TEXT,
          status TEXT NOT NULL DEFAULT 'active',
          featured INTEGER NOT NULL DEFAULT 0,
          sort_order INTEGER NOT NULL DEFAULT 100,
          highlights_json TEXT NOT NULL DEFAULT '[]',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
        """
    )
    _ensure_column(db, "plans", "description", "description TEXT")
    _ensure_column(db, "plans", "marketing_badge", "marketing_badge TEXT")
    _ensure_column(db, "plans", "node_pool_id", "node_pool_id TEXT")
    _ensure_column(db, "plans", "status", "status TEXT NOT NULL DEFAULT 'active'")
    _ensure_column(db, "plans", "featured", "featured INTEGER NOT NULL DEFAULT 0")
    _ensure_column(db, "plans", "sort_order", "sort_order INTEGER NOT NULL DEFAULT 100")
    _ensure_column(db, "plans", "highlights_json", "highlights_json TEXT NOT NULL DEFAULT '[]'")
    _ensure_column(db, "plans", "created_at", "created_at TEXT")
    _ensure_column(db, "plans", "updated_at", "updated_at TEXT")

    db.execute(
        """
        CREATE TABLE IF NOT EXISTS wallet_nonces (
          wallet_address TEXT PRIMARY KEY,
          nonce TEXT NOT NULL,
          message TEXT NOT NULL,
          issued_at TEXT,
          expires_at TEXT NOT NULL,
          used INTEGER NOT NULL
        )
        """
    )
    _ensure_column(db, "wallet_nonces", "issued_at", "issued_at TEXT")

    db.execute(
        """
        CREATE TABLE IF NOT EXISTS wallet_sessions (
          session_id TEXT PRIMARY KEY,
          wallet_address TEXT NOT NULL,
          role TEXT NOT NULL DEFAULT 'user',
          created_at TEXT NOT NULL,
          expires_at TEXT NOT NULL
        )
        """
    )
    _ensure_column(db, "wallet_sessions", "role", "role TEXT NOT NULL DEFAULT 'user'")

    db.execute(
        """
        CREATE TABLE IF NOT EXISTS orders (
          id TEXT PRIMARY KEY,
          wallet_address TEXT NOT NULL,
          plan_id TEXT NOT NULL,
          status TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          tx_hash TEXT,
          provider_payment_id TEXT,
          consume_hash TEXT,
          payment_mode TEXT,
          payment_submitted_at TEXT,
          payment_updated_at TEXT,
          payment_chain_numeric_id INTEGER,
          payment_token_address TEXT,
          payment_recipient_address TEXT,
          payment_settlement_address TEXT,
          payment_token_decimals INTEGER,
          payment_amount_decimal TEXT,
          payment_amount_units TEXT,
          payment_provider_payment_id TEXT,
          payment_provider_payment_id_bytes32 TEXT,
          payment_consume_hash TEXT,
          payment_note TEXT,
          payment_block_number INTEGER,
          payment_confirmations INTEGER,
          required_confirmations INTEGER,
          traffic_status TEXT NOT NULL DEFAULT 'not_ready',
          traffic_updated_at TEXT,
          traffic_note TEXT
        )
        """
    )
    _ensure_column(db, "orders", "provider_payment_id", "provider_payment_id TEXT")
    _ensure_column(db, "orders", "consume_hash", "consume_hash TEXT")
    _ensure_column(db, "orders", "payment_mode", "payment_mode TEXT")
    _ensure_column(db, "orders", "payment_submitted_at", "payment_submitted_at TEXT")
    _ensure_column(db, "orders", "payment_updated_at", "payment_updated_at TEXT")
    _ensure_column(db, "orders", "payment_chain_numeric_id", "payment_chain_numeric_id INTEGER")
    _ensure_column(db, "orders", "payment_token_address", "payment_token_address TEXT")
    _ensure_column(db, "orders", "payment_recipient_address", "payment_recipient_address TEXT")
    _ensure_column(db, "orders", "payment_settlement_address", "payment_settlement_address TEXT")
    _ensure_column(db, "orders", "payment_token_decimals", "payment_token_decimals INTEGER")
    _ensure_column(db, "orders", "payment_amount_decimal", "payment_amount_decimal TEXT")
    _ensure_column(db, "orders", "payment_amount_units", "payment_amount_units TEXT")
    _ensure_column(db, "orders", "payment_provider_payment_id", "payment_provider_payment_id TEXT")
    _ensure_column(
        db,
        "orders",
        "payment_provider_payment_id_bytes32",
        "payment_provider_payment_id_bytes32 TEXT",
    )
    _ensure_column(db, "orders", "payment_consume_hash", "payment_consume_hash TEXT")
    _ensure_column(db, "orders", "payment_note", "payment_note TEXT")
    _ensure_column(db, "orders", "payment_block_number", "payment_block_number INTEGER")
    _ensure_column(db, "orders", "payment_confirmations", "payment_confirmations INTEGER")
    _ensure_column(db, "orders", "required_confirmations", "required_confirmations INTEGER")
    _ensure_column(db, "orders", "traffic_status", "traffic_status TEXT NOT NULL DEFAULT 'not_ready'")
    _ensure_column(db, "orders", "traffic_updated_at", "traffic_updated_at TEXT")
    _ensure_column(db, "orders", "traffic_note", "traffic_note TEXT")

    db.execute(
        """
        CREATE TABLE IF NOT EXISTS subscriptions (
          id TEXT PRIMARY KEY,
          wallet_address TEXT NOT NULL,
          order_id TEXT NOT NULL UNIQUE,
          plan_id TEXT NOT NULL,
          status TEXT NOT NULL,
          created_at TEXT NOT NULL,
          expires_at TEXT NOT NULL,
          quota_total_bytes INTEGER NOT NULL,
          quota_used_bytes INTEGER NOT NULL,
          feed_secret TEXT NOT NULL,
          feed_version INTEGER NOT NULL
        )
        """
    )

    db.execute(
        """
        CREATE TABLE IF NOT EXISTS subscription_tokens (
          token_id TEXT PRIMARY KEY,
          subscription_id TEXT NOT NULL,
          token_secret TEXT NOT NULL,
          token_hash TEXT NOT NULL,
          preview TEXT NOT NULL,
          status TEXT NOT NULL,
          algorithm TEXT NOT NULL,
          issued_at TEXT NOT NULL,
          rotated_from_token_id TEXT
        )
        """
    )

    db.execute(
        """
        CREATE TABLE IF NOT EXISTS subscription_exit_items (
          subscription_id TEXT NOT NULL,
          node_id TEXT NOT NULL,
          name TEXT NOT NULL,
          region TEXT NOT NULL,
          exit TEXT NOT NULL,
          range TEXT NOT NULL,
          priority INTEGER NOT NULL,
          PRIMARY KEY (subscription_id, node_id, range)
        )
        """
    )

    db.execute(
        """
        CREATE TABLE IF NOT EXISTS exit_nodes (
          node_id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          region TEXT NOT NULL,
          exit TEXT NOT NULL,
          range TEXT NOT NULL,
          priority INTEGER NOT NULL,
          node_pool_id TEXT,
          status TEXT NOT NULL,
          source TEXT NOT NULL,
          owner_wallet TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          last_seen_at TEXT
        )
        """
    )
    _ensure_column(db, "exit_nodes", "node_pool_id", "node_pool_id TEXT")
    _ensure_column(db, "exit_nodes", "status", "status TEXT NOT NULL DEFAULT 'active'")
    _ensure_column(db, "exit_nodes", "source", "source TEXT NOT NULL DEFAULT 'manual'")
    _ensure_column(db, "exit_nodes", "owner_wallet", "owner_wallet TEXT")
    _ensure_column(db, "exit_nodes", "created_at", "created_at TEXT")
    _ensure_column(db, "exit_nodes", "updated_at", "updated_at TEXT")
    _ensure_column(db, "exit_nodes", "last_seen_at", "last_seen_at TEXT")

    db.execute(
        """
        CREATE INDEX IF NOT EXISTS idx_plans_status_sort
        ON plans(status, sort_order, id)
        """
    )
    db.execute(
        """
        CREATE INDEX IF NOT EXISTS idx_exit_nodes_status_region_priority
        ON exit_nodes(status, region, priority, node_id)
        """
    )
    db.execute(
        """
        CREATE INDEX IF NOT EXISTS idx_subscriptions_wallet
        ON subscriptions(wallet_address, created_at DESC)
        """
    )
    db.execute(
        """
        CREATE INDEX IF NOT EXISTS idx_orders_wallet_created
        ON orders(wallet_address, created_at DESC)
        """
    )
    db.execute(
        """
        CREATE INDEX IF NOT EXISTS idx_orders_status_updated
        ON orders(status, updated_at DESC)
        """
    )
    db.execute(
        """
        CREATE INDEX IF NOT EXISTS idx_orders_provider_payment_id
        ON orders(provider_payment_id)
        """
    )
    db.execute(
        """
        CREATE INDEX IF NOT EXISTS idx_tokens_subscription_status
        ON subscription_tokens(subscription_id, status, issued_at DESC)
        """
    )
    db.execute(
        """
        UPDATE orders
        SET traffic_status = 'not_ready'
        WHERE traffic_status IS NULL OR traffic_status = ''
        """
    )
    db.execute(
        """
        UPDATE wallet_sessions
        SET role = 'user'
        WHERE role IS NULL OR role = ''
        """
    )
    db.commit()


def _read_count(db: sqlite3.Connection, table: str) -> int:
    if not _table_exists(db, table):
        return 0
    row = db.execute(f"SELECT COUNT(*) AS count FROM {table}").fetchone()
    return int(row["count"] if row else 0)


def _read_grouped_counts(db: sqlite3.Connection, table: str, column: str) -> dict[str, int]:
    if not _table_exists(db, table):
        return {}
    rows = db.execute(
        f"""
        SELECT {column} AS value, COUNT(*) AS count
        FROM {table}
        GROUP BY {column}
        ORDER BY {column} ASC
        """
    ).fetchall()
    return {str((row["value"] if row["value"] is not None else "null")): int(row["count"]) for row in rows}


def get_dispatch_database_status(db: sqlite3.Connection, db_path: str | Path) -> dict[str, object]:
    order_columns = _table_column_names(db, "orders")
    has_traffic_status = "traffic_status" in order_columns
    pending_settlement_query = (
        """
        SELECT COUNT(*) AS count
        FROM orders
        WHERE status = 'payment_submitted'
           OR (status = 'confirmed' AND traffic_status != 'delivered')
        """
        if has_traffic_status
        else """
        SELECT COUNT(*) AS count
        FROM orders
        WHERE status = 'payment_submitted'
        """
    )
    pending_settlement = db.execute(pending_settlement_query).fetchone()
    failed_traffic = (
        db.execute(
            """
            SELECT COUNT(*) AS count
            FROM orders
            WHERE traffic_status = 'failed'
            """
        ).fetchone()
        if has_traffic_status
        else None
    )
    return {
        "db_path": str(Path(db_path).resolve()),
        "journal_mode": str(db.execute("PRAGMA journal_mode").fetchone()[0]),
        "tables": {
            "plans": _read_count(db, "plans"),
            "wallet_nonces": _read_count(db, "wallet_nonces"),
            "wallet_sessions": _read_count(db, "wallet_sessions"),
            "orders": _read_count(db, "orders"),
            "subscriptions": _read_count(db, "subscriptions"),
            "subscription_tokens": _read_count(db, "subscription_tokens"),
            "subscription_exit_items": _read_count(db, "subscription_exit_items"),
            "exit_nodes": _read_count(db, "exit_nodes"),
        },
        "plans_by_status": _read_grouped_counts(db, "plans", "status"),
        "orders_by_status": _read_grouped_counts(db, "orders", "status"),
        "subscriptions_by_status": _read_grouped_counts(db, "subscriptions", "status"),
        "tokens_by_status": _read_grouped_counts(db, "subscription_tokens", "status"),
        "pending_settlement_orders": int(pending_settlement["count"] if pending_settlement else 0),
        "failed_traffic_registrations": int(failed_traffic["count"] if failed_traffic else 0),
        "exit_nodes_by_status": _read_grouped_counts(db, "exit_nodes", "status"),
    }
