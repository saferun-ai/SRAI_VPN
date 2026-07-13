from __future__ import annotations

import hashlib
import json
import re
import secrets
import sqlite3
from datetime import UTC, datetime, timedelta
from decimal import Decimal, InvalidOperation
from functools import lru_cache
from threading import RLock
from typing import Any

from ..common.config import get_dispatch_control_settings
from ..common.models import Plan
from .models import (
    ActiveTokenSummary,
    ExitNode,
    ExitNodeRegistrationInput,
    Order,
    OrderPaymentState,
    OrderTrafficState,
    PaymentQuote,
    PaymentVerification,
    SubscriptionFeedItem,
    SubscriptionFeedResponse,
    SubscriptionQuota,
    SubscriptionRegistrationPayload,
    SubscriptionSummary,
    SubscriptionTrafficState,
    TokenAuthRecord,
    VpnConsumeRecord,
)
from .schema import get_dispatch_database_status, open_dispatch_database, prepare_dispatch_schema, resolve_dispatch_db_path


ADDRESS_RE = re.compile(r"^0x[a-fA-F0-9]{40}$")
PLAN_ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]{1,63}$")
BYTES32_RE = re.compile(r"^0x[a-fA-F0-9]{64}$")
PAYMENT_MODES = {"base_erc20_transfer", "base_ivpn_settlement_consume"}

DEFAULT_PLANS = [
    {
        "id": "plan-starter",
        "name": "Starter 100GB",
        "description": "A lean field pass for personal routing, testing, and short secure sessions.",
        "marketing_badge": "Field Pass",
        "chain_id": "base",
        "token_symbol": "IVPN",
        "price_amount": "10",
        "quota_bytes": 100 * 1024 * 1024 * 1024,
        "duration_days": 30,
        "regions": ["SG", "US"],
        "node_pool_id": "pool-global",
        "status": "active",
        "featured": False,
        "sort_order": 10,
        "highlights": ["100 GB traffic", "Singapore + United States", "30 day validity"],
    },
    {
        "id": "plan-pro",
        "name": "Pro 500GB",
        "description": "The flagship lane for heavier browsing, travel, and always-on secure egress.",
        "marketing_badge": "Flagship",
        "chain_id": "base",
        "token_symbol": "IVPN",
        "price_amount": "35",
        "quota_bytes": 500 * 1024 * 1024 * 1024,
        "duration_days": 30,
        "regions": ["SG", "US", "HK"],
        "node_pool_id": "pool-premium",
        "status": "active",
        "featured": True,
        "sort_order": 20,
        "highlights": ["500 GB traffic", "Singapore + US + Hong Kong", "Priority premium pool"],
    },
]

DEFAULT_EXIT_NODES = [
    {
        "node_id": "sg-01",
        "name": "Singapore Pool 01",
        "region": "SG",
        "exit": "sg01-exit.loki",
        "range": "0.0.0.0/0",
        "priority": 10,
        "status": "disabled",
        "source": "placeholder",
    },
    {
        "node_id": "us-01",
        "name": "United States Pool 01",
        "region": "US",
        "exit": "us01-exit.loki",
        "range": "0.0.0.0/0",
        "priority": 20,
        "status": "disabled",
        "source": "placeholder",
    },
]


def _now_iso() -> str:
    return datetime.now(UTC).isoformat()


def _make_id(prefix: str) -> str:
    return f"{prefix}_{secrets.token_hex(6)}"


def _hash_token(secret: str) -> str:
    return hashlib.sha256(secret.encode()).hexdigest()


def _token_preview(secret: str) -> str:
    return f"...{secret[-6:]}"


def _build_wire_token(token_id: str, token_secret: str) -> str:
    return f"{token_id}.{token_secret}"


def _normalize_payment_mode(value: Any) -> str | None:
    mode = str(value or "").strip()
    return mode if mode in PAYMENT_MODES else None


def _split_wire_token(token: str) -> tuple[str, str] | None:
    trimmed = token.strip()
    separator = trimmed.find(".")
    if separator <= 0 or separator >= len(trimmed) - 1:
        return None
    return trimmed[:separator], trimmed[separator + 1 :]


def _normalize_address(address: str) -> str:
    normalized = address.strip().lower()
    if not ADDRESS_RE.fullmatch(normalized):
        raise ValueError("invalid wallet_address")
    return normalized


def _normalize_plan_id(plan_id: str) -> str:
    normalized = plan_id.strip().lower()
    if not PLAN_ID_RE.fullmatch(normalized):
        raise ValueError("invalid plan_id")
    return normalized


def _normalize_optional_bytes32(value: str | None, field_name: str) -> str | None:
    if value is None:
        return None
    normalized = value.strip().lower()
    if not normalized:
        return None
    if not BYTES32_RE.fullmatch(normalized):
        raise ValueError(f"invalid {field_name}")
    return normalized


def _normalize_price_amount(value: object) -> str:
    try:
        decimal_value = Decimal(str(value).strip())
    except (InvalidOperation, AttributeError) as exc:
        raise ValueError("invalid price_amount") from exc
    if decimal_value <= 0:
        raise ValueError("price_amount must be greater than 0")
    normalized = format(decimal_value.normalize(), "f")
    return normalized.rstrip("0").rstrip(".") if "." in normalized else normalized


def _normalize_regions(regions: list[str]) -> list[str]:
    normalized: list[str] = []
    seen: set[str] = set()
    for region in regions:
        value = region.strip().upper()
        if not value or value in seen:
            continue
        seen.add(value)
        normalized.append(value)
    if not normalized:
        raise ValueError("at least one region is required")
    return normalized


def _normalize_highlights(highlights: list[str]) -> list[str]:
    normalized: list[str] = []
    seen: set[str] = set()
    for item in highlights:
        value = item.strip()
        lowered = value.lower()
        if not value or lowered in seen:
            continue
        seen.add(lowered)
        normalized.append(value)
    return normalized[:6]


def _seed_default_plans_for_network() -> list[dict[str, Any]]:
    plans = [dict(plan) for plan in DEFAULT_PLANS]
    settings = get_dispatch_control_settings()
    if settings.payment_network == "base-test" or settings.base_chain_id == 84532:
        for plan in plans:
            if plan["id"] == "plan-starter":
                plan["price_amount"] = "0.001"
            elif plan["id"] == "plan-pro":
                plan["price_amount"] = "0.003"
    return plans


class DispatchControlStore:
    def __init__(
        self,
        *,
        db_path: str | None,
        public_base_url: str,
    ) -> None:
        self.db_path = resolve_dispatch_db_path(db_path)
        self.db = open_dispatch_database(self.db_path)
        prepare_dispatch_schema(self.db)
        self._lock = RLock()
        self.public_base_url = public_base_url
        self.started_at = _now_iso()
        self._seed_default_plans()
        self._sync_default_plan_overrides()
        self._seed_default_exit_nodes()
        self._disable_placeholder_exit_nodes()

    def _plan_row_to_model(self, row: sqlite3.Row) -> Plan:
        regions = json.loads(str(row["regions_json"] or "[]"))
        highlights = json.loads(str(row["highlights_json"] or "[]"))
        return Plan(
            id=str(row["id"]),
            name=str(row["name"]),
            description=str(row["description"]) if row["description"] is not None else None,
            marketing_badge=str(row["marketing_badge"]) if row["marketing_badge"] is not None else None,
            chain_id=str(row["chain_id"]),
            token_symbol=str(row["token_symbol"]),
            price_amount=str(row["price_amount"]),
            quota_bytes=int(row["quota_bytes"]),
            duration_days=int(row["duration_days"]),
            regions=[str(region) for region in regions if isinstance(region, str)],
            node_pool_id=str(row["node_pool_id"]) if row["node_pool_id"] is not None else None,
            status=str(row["status"]),
            featured=bool(int(row["featured"] or 0)),
            sort_order=int(row["sort_order"]),
            highlights=[str(item) for item in highlights if isinstance(item, str)],
            created_at=str(row["created_at"]) if row["created_at"] is not None else None,
            updated_at=str(row["updated_at"]) if row["updated_at"] is not None else None,
        )

    def _upsert_plan_record(self, plan: Plan, *, created_at: str | None = None) -> None:
        now = _now_iso()
        self.db.execute(
            """
            INSERT INTO plans (
              id,
              name,
              description,
              marketing_badge,
              chain_id,
              token_symbol,
              price_amount,
              quota_bytes,
              duration_days,
              regions_json,
              node_pool_id,
              status,
              featured,
              sort_order,
              highlights_json,
              created_at,
              updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              name = excluded.name,
              description = excluded.description,
              marketing_badge = excluded.marketing_badge,
              chain_id = excluded.chain_id,
              token_symbol = excluded.token_symbol,
              price_amount = excluded.price_amount,
              quota_bytes = excluded.quota_bytes,
              duration_days = excluded.duration_days,
              regions_json = excluded.regions_json,
              node_pool_id = excluded.node_pool_id,
              status = excluded.status,
              featured = excluded.featured,
              sort_order = excluded.sort_order,
              highlights_json = excluded.highlights_json,
              updated_at = excluded.updated_at
            """,
            (
                plan.id,
                plan.name,
                plan.description,
                plan.marketing_badge,
                plan.chain_id,
                plan.token_symbol,
                plan.price_amount,
                plan.quota_bytes,
                plan.duration_days,
                json.dumps(plan.regions),
                plan.node_pool_id,
                plan.status,
                1 if plan.featured else 0,
                plan.sort_order,
                json.dumps(plan.highlights),
                created_at or plan.created_at or now,
                now,
            ),
        )

    def _seed_default_plans(self) -> None:
        with self._lock:
            row = self.db.execute("SELECT COUNT(*) AS count FROM plans").fetchone()
            if row and int(row["count"]) > 0:
                return
            for plan_data in _seed_default_plans_for_network():
                self._upsert_plan_record(Plan(**plan_data))
            self.db.commit()

    def _sync_default_plan_overrides(self) -> None:
        plans_by_id = {
            plan_data["id"]: Plan(**plan_data)
            for plan_data in _seed_default_plans_for_network()
        }
        if not plans_by_id:
            return

        with self._lock:
            rows = self.db.execute(
                "SELECT * FROM plans WHERE id IN (?, ?)",
                ("plan-starter", "plan-pro"),
            ).fetchall()
            if not rows:
                return

            changed = False
            for row in rows:
                plan_id = str(row["id"])
                target = plans_by_id.get(plan_id)
                if target is None:
                    continue
                current_price = str(row["price_amount"])
                if current_price == target.price_amount:
                    continue
                current = self._plan_row_to_model(row)
                self._upsert_plan_record(
                    current.model_copy(update={"price_amount": target.price_amount}),
                    created_at=current.created_at,
                )
                changed = True

            if changed:
                self.db.commit()

    def _seed_default_exit_nodes(self) -> None:
        with self._lock:
            row = self.db.execute("SELECT COUNT(*) AS count FROM exit_nodes").fetchone()
            if row and int(row["count"]) > 0:
                return
            now = _now_iso()
            for node in DEFAULT_EXIT_NODES:
                self.db.execute(
                    """
                    INSERT OR IGNORE INTO exit_nodes (
                      node_id,
                      name,
                      region,
                      exit,
                      range,
                      priority,
                      node_pool_id,
                      status,
                      source,
                      owner_wallet,
                      created_at,
                      updated_at,
                      last_seen_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        node["node_id"],
                        node["name"],
                        node["region"],
                        node["exit"],
                        node["range"],
                        node["priority"],
                        node.get("node_pool_id"),
                        node["status"],
                        node["source"],
                        node.get("owner_wallet"),
                        now,
                        now,
                        None,
                    ),
                )
            self.db.commit()

    def _disable_placeholder_exit_nodes(self) -> None:
        now = _now_iso()
        placeholder_node_ids = tuple(node["node_id"] for node in DEFAULT_EXIT_NODES)
        placeholder_exits = tuple(node["exit"] for node in DEFAULT_EXIT_NODES)
        with self._lock:
            placeholders = ", ".join(["?"] * len(placeholder_node_ids))
            self.db.execute(
                f"""
                UPDATE exit_nodes
                SET status = 'disabled',
                    source = CASE
                      WHEN source IN ('manual', 'placeholder') THEN 'placeholder'
                      ELSE source
                    END,
                    updated_at = ?
                WHERE node_id IN ({placeholders})
                   OR exit IN ({placeholders})
                """,
                (now, *placeholder_node_ids, *placeholder_exits),
            )
            self.db.commit()

    def _subscription_id_for_order(self, order_id: str) -> str | None:
        row = self.db.execute(
            "SELECT id FROM subscriptions WHERE order_id = ?",
            (order_id,),
        ).fetchone()
        return str(row["id"]) if row else None

    def _find_plan(self, plan_id: str, *, require_active: bool = False) -> Plan:
        normalized_plan_id = _normalize_plan_id(plan_id)
        row = self.db.execute(
            "SELECT * FROM plans WHERE id = ?",
            (normalized_plan_id,),
        ).fetchone()
        if row is None:
            raise ValueError(f"unknown plan: {plan_id}")
        plan = self._plan_row_to_model(row)
        if require_active and plan.status != "active":
            raise ValueError(f"plan not available: {plan_id}")
        return plan

    def _active_token_row(self, subscription_id: str) -> sqlite3.Row | None:
        return self.db.execute(
            """
            SELECT *
            FROM subscription_tokens
            WHERE subscription_id = ? AND status = 'active'
            ORDER BY issued_at DESC
            LIMIT 1
            """,
            (subscription_id,),
        ).fetchone()

    def _load_subscription_row(self, subscription_id: str) -> sqlite3.Row | None:
        return self.db.execute(
            "SELECT * FROM subscriptions WHERE id = ?",
            (subscription_id,),
        ).fetchone()

    def _load_exit_items(self, subscription_id: str) -> list[dict[str, Any]]:
        rows = self.db.execute(
            """
            SELECT node_id, name, region, exit, range, priority
            FROM subscription_exit_items
            WHERE subscription_id = ?
            ORDER BY priority ASC, node_id ASC
            """,
            (subscription_id,),
        ).fetchall()
        return [dict(row) for row in rows]

    def _feed_items_for_plan(self, plan_id: str) -> list[dict[str, Any]]:
        plan = self._find_plan(plan_id)
        rows = self.db.execute(
            """
            SELECT *
            FROM exit_nodes
            WHERE status = 'active'
              AND (? IS NULL OR node_pool_id IS NULL OR node_pool_id = ?)
            ORDER BY priority ASC, node_id ASC
            """,
            (plan.node_pool_id, plan.node_pool_id),
        ).fetchall()
        allowed_regions = {region.strip().upper() for region in plan.regions if region.strip()}
        items = []
        for row in rows:
            region = str(row["region"]).strip().upper()
            if allowed_regions and region not in allowed_regions:
                continue
            items.append(
                {
                    "node_id": row["node_id"],
                    "name": row["name"],
                    "region": row["region"],
                    "exit": row["exit"],
                    "range": row["range"],
                    "priority": int(row["priority"]),
                }
            )
        return items

    def _current_feed_version(self, subscription_row: sqlite3.Row) -> int:
        plan = self._find_plan(str(subscription_row["plan_id"]))
        row = self.db.execute(
            """
            SELECT MAX(updated_at) AS updated_at
            FROM exit_nodes
            WHERE status = 'active'
              AND (? IS NULL OR node_pool_id IS NULL OR node_pool_id = ?)
            """,
            (plan.node_pool_id, plan.node_pool_id),
        ).fetchone()
        pool_version = 0
        if row and row["updated_at"]:
            parsed = datetime.fromisoformat(str(row["updated_at"]).replace("Z", "+00:00"))
            pool_version = int(parsed.timestamp() * 1000)
        return max(int(subscription_row["feed_version"]), pool_version, 1)

    def _build_feed_url(self, subscription_id: str, feed_secret: str) -> str:
        base = self.public_base_url.rstrip("/")
        return f"{base}/api/subscriptions/{subscription_id}/feed?access={feed_secret}"

    def _row_to_order(self, row: sqlite3.Row) -> Order:
        return Order(
            id=str(row["id"]),
            wallet_address=str(row["wallet_address"]),
            plan_id=str(row["plan_id"]),
            status=str(row["status"]),
            created_at=str(row["created_at"]),
            updated_at=str(row["updated_at"]),
            tx_hash=row["tx_hash"],
            subscription_id=self._subscription_id_for_order(str(row["id"])),
            payment=OrderPaymentState(
                mode=_normalize_payment_mode(row["payment_mode"]),
                submitted_at=row["payment_submitted_at"],
                updated_at=row["payment_updated_at"],
                chain_numeric_id=row["payment_chain_numeric_id"],
                block_number=row["payment_block_number"],
                token_address=row["payment_token_address"],
                recipient_address=row["payment_recipient_address"],
                settlement_address=row["payment_settlement_address"],
                token_decimals=row["payment_token_decimals"],
                amount_decimal=row["payment_amount_decimal"],
                amount_units=row["payment_amount_units"],
                provider_payment_id=(
                    row["payment_provider_payment_id"]
                    if row["payment_provider_payment_id"] is not None
                    else row["provider_payment_id"]
                ),
                provider_payment_id_bytes32=row["payment_provider_payment_id_bytes32"],
                consume_hash=(
                    row["payment_consume_hash"]
                    if row["payment_consume_hash"] is not None
                    else row["consume_hash"]
                ),
                confirmations=row["payment_confirmations"],
                required_confirmations=row["required_confirmations"],
                note=row["payment_note"],
            ),
            traffic=OrderTrafficState(
                status=str(row["traffic_status"] or "not_ready"),
                updated_at=row["traffic_updated_at"],
                note=row["traffic_note"],
            ),
        )

    def _row_to_exit_node(self, row: sqlite3.Row) -> ExitNode:
        return ExitNode(
            node_id=str(row["node_id"]),
            name=str(row["name"]),
            region=str(row["region"]),
            exit=str(row["exit"]),
            range=str(row["range"]),
            priority=int(row["priority"]),
            node_pool_id=row["node_pool_id"],
            status=str(row["status"]),
            source=str(row["source"]),
            owner_wallet=row["owner_wallet"],
            created_at=str(row["created_at"]),
            updated_at=str(row["updated_at"]),
            last_seen_at=row["last_seen_at"],
        )

    def _build_summary(self, subscription_row: sqlite3.Row) -> SubscriptionSummary:
        token_row = self._active_token_row(str(subscription_row["id"]))
        total_bytes = int(subscription_row["quota_total_bytes"])
        used_bytes = int(subscription_row["quota_used_bytes"])
        active_token = (
            ActiveTokenSummary(
                token_id=str(token_row["token_id"]),
                status=str(token_row["status"]),
                preview=str(token_row["preview"]),
                issued_at=str(token_row["issued_at"]),
            )
            if token_row
            else None
        )
        return SubscriptionSummary(
            subscription_id=str(subscription_row["id"]),
            wallet_address=str(subscription_row["wallet_address"]),
            plan_id=str(subscription_row["plan_id"]),
            status=str(subscription_row["status"]),
            created_at=str(subscription_row["created_at"]),
            expires_at=str(subscription_row["expires_at"]),
            quota=SubscriptionQuota(
                total_bytes=total_bytes,
                used_bytes=used_bytes,
                remaining_bytes=max(total_bytes - used_bytes, 0),
            ),
            subscription_url=self._build_feed_url(
                str(subscription_row["id"]),
                str(subscription_row["feed_secret"]),
            ),
            active_token=active_token,
            traffic=SubscriptionTrafficState(
                source="dispatch_control",
                synced=False,
                updated_at=None,
                note="Using dispatch_control local quota cache.",
            ),
        )

    def get_started_at(self) -> str:
        return self.started_at

    def get_storage_status(self) -> dict[str, object]:
        with self._lock:
            return get_dispatch_database_status(self.db, self.db_path)

    def get_plans(self, include_inactive: bool = False) -> list[Plan]:
        with self._lock:
            rows = self.db.execute(
                """
                SELECT *
                FROM plans
                WHERE ? = 1 OR status = 'active'
                ORDER BY
                  CASE status
                    WHEN 'active' THEN 0
                    WHEN 'draft' THEN 1
                    ELSE 2
                  END,
                  featured DESC,
                  sort_order ASC,
                  id ASC
                """,
                (1 if include_inactive else 0,),
            ).fetchall()
        return [self._plan_row_to_model(row) for row in rows]

    def get_plan(self, plan_id: str, *, require_active: bool = False) -> Plan:
        return self._find_plan(plan_id, require_active=require_active)

    def upsert_plan(self, plan_input: Plan) -> Plan:
        normalized = Plan(
            id=_normalize_plan_id(plan_input.id),
            name=plan_input.name.strip(),
            description=(plan_input.description.strip() if plan_input.description else None),
            marketing_badge=(plan_input.marketing_badge.strip() if plan_input.marketing_badge else None),
            chain_id="base",
            token_symbol="IVPN",
            price_amount=_normalize_price_amount(plan_input.price_amount),
            quota_bytes=max(int(plan_input.quota_bytes), 1),
            duration_days=max(int(plan_input.duration_days), 1),
            regions=_normalize_regions(list(plan_input.regions)),
            node_pool_id=(plan_input.node_pool_id.strip() if plan_input.node_pool_id else None),
            status=plan_input.status,
            featured=bool(plan_input.featured),
            sort_order=int(plan_input.sort_order),
            highlights=_normalize_highlights(list(plan_input.highlights)),
            created_at=plan_input.created_at,
            updated_at=plan_input.updated_at,
        )
        if not normalized.name:
            raise ValueError("plan name is required")
        if normalized.status not in {"active", "draft", "disabled"}:
            raise ValueError("invalid plan status")
        with self._lock:
            self._upsert_plan_record(normalized)
            self.db.commit()
        return self.get_plan(normalized.id)

    def set_plan_status(self, plan_id: str, status: str) -> Plan:
        normalized_status = status.strip().lower()
        if normalized_status not in {"active", "draft", "disabled"}:
            raise ValueError("invalid plan status")
        normalized_plan_id = _normalize_plan_id(plan_id)
        with self._lock:
            result = self.db.execute(
                """
                UPDATE plans
                SET status = ?, updated_at = ?
                WHERE id = ?
                """,
                (normalized_status, _now_iso(), normalized_plan_id),
            )
            self.db.commit()
        if result.rowcount == 0:
            raise ValueError("plan not found")
        return self.get_plan(normalized_plan_id)

    def _issue_token(self, rotated_from: str | None = None) -> dict[str, str | None]:
        token_secret = f"ivpn_live_{secrets.token_hex(24)}"
        return {
            "token_id": _make_id("tok"),
            "token_secret": token_secret,
            "token_hash": _hash_token(token_secret),
            "preview": _token_preview(token_secret),
            "status": "active",
            "algorithm": "opaque",
            "issued_at": _now_iso(),
            "rotated_from_token_id": rotated_from,
        }

    def prepare_order(self, *, wallet_address: str, plan_id: str) -> Order:
        plan = self._find_plan(plan_id, require_active=True)
        order_id = _make_id("ord")
        created_at = _now_iso()
        with self._lock:
            self.db.execute(
                """
                INSERT INTO orders (
                  id,
                  wallet_address,
                  plan_id,
                  status,
                  created_at,
                  updated_at,
                  tx_hash,
                  provider_payment_id,
                  consume_hash,
                  payment_mode,
                  payment_submitted_at,
                  payment_updated_at,
                  payment_chain_numeric_id,
                  payment_token_address,
                  payment_recipient_address,
                  payment_settlement_address,
                  payment_token_decimals,
                  payment_amount_decimal,
                  payment_amount_units,
                  payment_provider_payment_id,
                  payment_provider_payment_id_bytes32,
                  payment_consume_hash,
                  payment_note,
                  payment_block_number,
                  payment_confirmations,
                  required_confirmations,
                  traffic_status,
                  traffic_updated_at,
                  traffic_note
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    order_id,
                    _normalize_address(wallet_address),
                    plan.id,
                    "pending_payment",
                    created_at,
                    created_at,
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                    "not_ready",
                    None,
                    None,
                ),
            )
            self.db.commit()
            row = self.db.execute(
                "SELECT * FROM orders WHERE id = ?",
                (order_id,),
            ).fetchone()
        if row is None:
            raise ValueError("failed to create order")
        return self._row_to_order(row)

    def _set_order_payment_state(
        self,
        *,
        order_id: str,
        status: str,
        tx_hash: str | None,
        provider_payment_id: str | None,
        consume_hash: str | None,
        payment_mode: str | None,
        payment_submitted_at: str | None,
        payment_updated_at: str,
        payment_chain_numeric_id: int | None,
        payment_token_address: str | None,
        payment_recipient_address: str | None,
        payment_settlement_address: str | None,
        payment_token_decimals: int | None,
        payment_amount_decimal: str | None,
        payment_amount_units: str | None,
        payment_provider_payment_id: str | None,
        payment_provider_payment_id_bytes32: str | None,
        payment_consume_hash: str | None,
        payment_note: str | None,
        payment_block_number: int | None,
        payment_confirmations: int | None,
        required_confirmations: int | None,
        traffic_status: str = "not_ready",
        traffic_updated_at: str | None = None,
        traffic_note: str | None = None,
    ) -> None:
        with self._lock:
            self.db.execute(
                """
                UPDATE orders
                SET status = ?,
                    updated_at = ?,
                    tx_hash = ?,
                    provider_payment_id = ?,
                    consume_hash = ?,
                    payment_mode = ?,
                    payment_submitted_at = ?,
                    payment_updated_at = ?,
                    payment_chain_numeric_id = ?,
                    payment_token_address = ?,
                    payment_recipient_address = ?,
                    payment_settlement_address = ?,
                    payment_token_decimals = ?,
                    payment_amount_decimal = ?,
                    payment_amount_units = ?,
                    payment_provider_payment_id = ?,
                    payment_provider_payment_id_bytes32 = ?,
                    payment_consume_hash = ?,
                    payment_note = ?,
                    payment_block_number = ?,
                    payment_confirmations = ?,
                    required_confirmations = ?,
                    traffic_status = ?,
                    traffic_updated_at = ?,
                    traffic_note = ?
                WHERE id = ?
                """,
                (
                    status,
                    payment_updated_at,
                    tx_hash,
                    provider_payment_id,
                    consume_hash,
                    payment_mode,
                    payment_submitted_at,
                    payment_updated_at,
                    payment_chain_numeric_id,
                    payment_token_address,
                    payment_recipient_address,
                    payment_settlement_address,
                    payment_token_decimals,
                    payment_amount_decimal,
                    payment_amount_units,
                    payment_provider_payment_id,
                    payment_provider_payment_id_bytes32,
                    payment_consume_hash,
                    payment_note,
                    payment_block_number,
                    payment_confirmations,
                    required_confirmations,
                    traffic_status,
                    traffic_updated_at,
                    traffic_note,
                    order_id,
                ),
            )
            self.db.commit()

    def submit_order_payment(self, *, order_id: str, tx_hash: str, quote: PaymentQuote) -> Order:
        normalized_tx = tx_hash.strip()
        provider_payment_id = (quote.provider_payment_id or "").strip() or None
        consume_hash = _normalize_optional_bytes32(quote.consume_hash, "consume_hash")
        with self._lock:
            order_row = self.db.execute(
                "SELECT * FROM orders WHERE id = ?",
                (order_id,),
            ).fetchone()
            if order_row is None:
                raise ValueError("order not found")
            existing_tx_owner = self.db.execute(
                "SELECT id FROM orders WHERE tx_hash = ? AND id != ?",
                (normalized_tx, order_id),
            ).fetchone()
            if existing_tx_owner is not None:
                raise ValueError("tx_hash already used by another order")
            if (
                order_row["tx_hash"]
                and str(order_row["tx_hash"]) != normalized_tx
                and str(order_row["status"]) != "payment_failed"
            ):
                raise ValueError("order already has a different submitted tx_hash")
            if str(order_row["status"]) == "confirmed" and str(order_row["tx_hash"] or "") == normalized_tx:
                return self._row_to_order(order_row)
            if str(order_row["status"]) == "payment_submitted" and str(order_row["tx_hash"] or "") == normalized_tx:
                return self._row_to_order(order_row)
            submitted_at = str(order_row["payment_submitted_at"] or _now_iso())
        now = _now_iso()
        self._set_order_payment_state(
            order_id=order_id,
            status="payment_submitted",
            tx_hash=normalized_tx,
            provider_payment_id=provider_payment_id,
            consume_hash=consume_hash,
            payment_mode=quote.mode,
            payment_submitted_at=submitted_at,
            payment_updated_at=now,
            payment_chain_numeric_id=quote.chain_numeric_id,
            payment_token_address=quote.token_address,
            payment_recipient_address=quote.recipient_address,
            payment_settlement_address=quote.settlement_address,
            payment_token_decimals=quote.token_decimals,
            payment_amount_decimal=quote.amount_decimal,
            payment_amount_units=quote.amount_units,
            payment_provider_payment_id=quote.provider_payment_id,
            payment_provider_payment_id_bytes32=quote.provider_payment_id_bytes32,
            payment_consume_hash=quote.consume_hash,
            payment_note=(
                "Placeholder payment submitted. Backend can confirm immediately."
                if quote.mode == "placeholder"
                else (
                    "Settlement payment submitted. Waiting for Base consume receipt and required confirmations "
                    f"within the {quote.payment_window_seconds}-second order window."
                    if quote.mode == "base_ivpn_settlement_consume"
                    else (
                        "Payment submitted. Waiting for Base receipt and required confirmations "
                        f"within the {quote.payment_window_seconds}-second order window."
                    )
                )
            ),
            payment_block_number=None,
            payment_confirmations=0,
            required_confirmations=quote.required_confirmations,
            traffic_status="not_ready",
            traffic_updated_at=None,
            traffic_note=None,
        )
        updated = self.get_order(order_id)
        if updated is None:
            raise ValueError("submitted order missing")
        return updated

    def confirm_order(
        self,
        *,
        order_id: str,
        tx_hash: str,
        payment_verification: PaymentVerification,
    ) -> dict[str, object]:
        normalized_tx = tx_hash.strip()
        with self._lock:
            order_row = self.db.execute(
                "SELECT * FROM orders WHERE id = ?",
                (order_id,),
            ).fetchone()
            if order_row is None:
                raise ValueError("order not found")
            existing_tx_owner = self.db.execute(
                "SELECT id FROM orders WHERE tx_hash = ? AND id != ?",
                (normalized_tx, order_id),
            ).fetchone()
            if existing_tx_owner is not None:
                raise ValueError("tx_hash already used by another order")
            if (
                str(order_row["status"]) == "confirmed"
                and order_row["tx_hash"]
                and str(order_row["tx_hash"]) != normalized_tx
            ):
                raise ValueError("order already confirmed with a different tx_hash")

            now = _now_iso()
            self.db.execute(
                """
                UPDATE orders
                SET status = ?,
                    updated_at = ?,
                    tx_hash = ?,
                    provider_payment_id = COALESCE(provider_payment_id, ?),
                    consume_hash = COALESCE(consume_hash, ?),
                    payment_mode = ?,
                    payment_submitted_at = COALESCE(payment_submitted_at, ?),
                    payment_updated_at = ?,
                    payment_chain_numeric_id = ?,
                    payment_token_address = ?,
                    payment_recipient_address = ?,
                    payment_settlement_address = ?,
                    payment_token_decimals = ?,
                    payment_amount_decimal = ?,
                    payment_amount_units = ?,
                    payment_provider_payment_id = ?,
                    payment_provider_payment_id_bytes32 = ?,
                    payment_consume_hash = ?,
                    payment_note = ?,
                    payment_block_number = ?,
                    payment_confirmations = ?,
                    required_confirmations = ?,
                    traffic_status = 'pending',
                    traffic_updated_at = ?,
                    traffic_note = ?
                WHERE id = ?
                """,
                (
                    "confirmed",
                    now,
                    normalized_tx,
                    str(order_row["provider_payment_id"]).strip() if order_row["provider_payment_id"] is not None else None,
                    _normalize_optional_bytes32(order_row["consume_hash"], "consume_hash"),
                    payment_verification.mode,
                    now,
                    now,
                    payment_verification.chain_numeric_id,
                    payment_verification.token_address,
                    payment_verification.recipient_address,
                    payment_verification.settlement_address,
                    payment_verification.token_decimals,
                    payment_verification.amount_decimal,
                    payment_verification.amount_units,
                    payment_verification.provider_payment_id,
                    payment_verification.provider_payment_id_bytes32,
                    payment_verification.consume_hash,
                    payment_verification.note,
                    payment_verification.block_number,
                    payment_verification.confirmations,
                    payment_verification.required_confirmations,
                    now,
                    "Waiting for traffic_server registration.",
                    order_id,
                ),
            )

            existing_subscription_row = self.db.execute(
                "SELECT * FROM subscriptions WHERE order_id = ?",
                (order_id,),
            ).fetchone()
            if existing_subscription_row is not None:
                self.db.commit()
                current_order = self.db.execute(
                    "SELECT * FROM orders WHERE id = ?",
                    (order_id,),
                ).fetchone()
                existing_summary = self._build_summary(existing_subscription_row)
                return {
                    "order": self._row_to_order(current_order),
                    "subscription": existing_summary,
                    "traffic_registration": self.get_subscription_registration(str(existing_subscription_row["id"])),
                    "payment_verification": payment_verification,
                }

            plan = self._find_plan(str(order_row["plan_id"]))
            token = self._issue_token()
            subscription_id = _make_id("sub")
            expires_at = (datetime.now(UTC) + timedelta(days=plan.duration_days)).isoformat()
            feed_secret = _make_id("feed")
            self.db.execute(
                """
                INSERT INTO subscriptions (
                  id,
                  wallet_address,
                  order_id,
                  plan_id,
                  status,
                  created_at,
                  expires_at,
                  quota_total_bytes,
                  quota_used_bytes,
                  feed_secret,
                  feed_version
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    subscription_id,
                    str(order_row["wallet_address"]),
                    order_id,
                    str(order_row["plan_id"]),
                    "active",
                    now,
                    expires_at,
                    plan.quota_bytes,
                    0,
                    feed_secret,
                    1,
                ),
            )
            self.db.execute(
                """
                INSERT INTO subscription_tokens (
                  token_id,
                  subscription_id,
                  token_secret,
                  token_hash,
                  preview,
                  status,
                  algorithm,
                  issued_at,
                  rotated_from_token_id
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    token["token_id"],
                    subscription_id,
                    token["token_secret"],
                    token["token_hash"],
                    token["preview"],
                    token["status"],
                    token["algorithm"],
                    token["issued_at"],
                    token["rotated_from_token_id"],
                ),
            )
            for item in self._feed_items_for_plan(str(order_row["plan_id"])):
                self.db.execute(
                    """
                    INSERT INTO subscription_exit_items (
                      subscription_id,
                      node_id,
                      name,
                      region,
                      exit,
                      range,
                      priority
                    ) VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        subscription_id,
                        item["node_id"],
                        item["name"],
                        item["region"],
                        item["exit"],
                        item["range"],
                        int(item["priority"]),
                    ),
                )
            self.db.commit()
            current_order = self.db.execute(
                "SELECT * FROM orders WHERE id = ?",
                (order_id,),
            ).fetchone()
            created_subscription_row = self.db.execute(
                "SELECT * FROM subscriptions WHERE id = ?",
                (subscription_id,),
            ).fetchone()
        if current_order is None or created_subscription_row is None:
            raise ValueError("created subscription missing")
        return {
            "order": self._row_to_order(current_order),
            "subscription": self._build_summary(created_subscription_row),
            "traffic_registration": self.get_subscription_registration(subscription_id),
            "payment_verification": payment_verification,
        }

    def record_payment_verification_failure(
        self,
        *,
        order_id: str,
        retryable: bool,
        note: str,
        confirmations: int | None,
        required_confirmations: int | None,
    ) -> Order:
        order = self.get_order(order_id)
        if order is None:
            raise ValueError("order not found")
        self._set_order_payment_state(
            order_id=order_id,
            status="payment_submitted" if retryable else "payment_failed",
            tx_hash=order.tx_hash,
            provider_payment_id=order.payment.provider_payment_id,
            consume_hash=order.payment.consume_hash,
            payment_mode=order.payment.mode,
            payment_submitted_at=order.payment.submitted_at,
            payment_updated_at=_now_iso(),
            payment_chain_numeric_id=order.payment.chain_numeric_id,
            payment_token_address=order.payment.token_address,
            payment_recipient_address=order.payment.recipient_address,
            payment_settlement_address=order.payment.settlement_address,
            payment_token_decimals=order.payment.token_decimals,
            payment_amount_decimal=order.payment.amount_decimal,
            payment_amount_units=order.payment.amount_units,
            payment_provider_payment_id=order.payment.provider_payment_id,
            payment_provider_payment_id_bytes32=order.payment.provider_payment_id_bytes32,
            payment_consume_hash=order.payment.consume_hash,
            payment_note=note,
            payment_block_number=order.payment.block_number,
            payment_confirmations=confirmations,
            required_confirmations=required_confirmations or order.payment.required_confirmations,
            traffic_status=order.traffic.status,
            traffic_updated_at=order.traffic.updated_at,
            traffic_note=order.traffic.note,
        )
        updated = self.get_order(order_id)
        if updated is None:
            raise ValueError("updated order missing")
        return updated

    def record_traffic_registration_result(
        self,
        *,
        order_id: str,
        attempted: bool,
        delivered: bool,
        error: str | None,
    ) -> Order | None:
        order = self.get_order(order_id)
        if order is None or not attempted:
            return order
        self._set_order_payment_state(
            order_id=order_id,
            status=order.status,
            tx_hash=order.tx_hash,
            provider_payment_id=order.payment.provider_payment_id,
            consume_hash=order.payment.consume_hash,
            payment_mode=order.payment.mode,
            payment_submitted_at=order.payment.submitted_at,
            payment_updated_at=_now_iso(),
            payment_chain_numeric_id=order.payment.chain_numeric_id,
            payment_token_address=order.payment.token_address,
            payment_recipient_address=order.payment.recipient_address,
            payment_settlement_address=order.payment.settlement_address,
            payment_token_decimals=order.payment.token_decimals,
            payment_amount_decimal=order.payment.amount_decimal,
            payment_amount_units=order.payment.amount_units,
            payment_provider_payment_id=order.payment.provider_payment_id,
            payment_provider_payment_id_bytes32=order.payment.provider_payment_id_bytes32,
            payment_consume_hash=order.payment.consume_hash,
            payment_note=order.payment.note,
            payment_block_number=order.payment.block_number,
            payment_confirmations=order.payment.confirmations,
            required_confirmations=order.payment.required_confirmations,
            traffic_status="delivered" if delivered else "failed",
            traffic_updated_at=_now_iso(),
            traffic_note="Subscription registered with traffic_server." if delivered else error,
        )
        return self.get_order(order_id)

    def list_orders(self, wallet_address: str | None = None) -> list[Order]:
        with self._lock:
            if wallet_address:
                normalized = _normalize_address(wallet_address)
                rows = self.db.execute(
                    "SELECT * FROM orders WHERE wallet_address = ? ORDER BY created_at DESC",
                    (normalized,),
                ).fetchall()
            else:
                rows = self.db.execute(
                    "SELECT * FROM orders ORDER BY created_at DESC",
                ).fetchall()
        return [self._row_to_order(row) for row in rows]

    def get_order(self, order_id: str) -> Order | None:
        with self._lock:
            row = self.db.execute(
                "SELECT * FROM orders WHERE id = ?",
                (order_id,),
            ).fetchone()
        return self._row_to_order(row) if row else None

    def list_pending_settlement_orders(self, limit: int) -> list[Order]:
        with self._lock:
            rows = self.db.execute(
                """
                SELECT *
                FROM orders
                WHERE payment_mode IN ('base_erc20_transfer', 'base_ivpn_settlement_consume')
                  AND (
                    status = 'payment_submitted'
                    OR (status = 'confirmed' AND traffic_status != 'delivered')
                  )
                ORDER BY updated_at ASC, created_at ASC
                LIMIT ?
                """,
                (max(1, int(limit)),),
            ).fetchall()
        return [self._row_to_order(row) for row in rows]

    def _row_to_vpn_consume_record(self, row: sqlite3.Row) -> VpnConsumeRecord:
        order_status = str(row["status"])
        if order_status == "confirmed":
            status = "confirmed"
        elif order_status == "payment_failed":
            status = "failed"
        else:
            status = "pending"
        consumed_at = (
            str(row["payment_updated_at"] or row["updated_at"] or row["created_at"])
            if status == "confirmed"
            else None
        )
        return VpnConsumeRecord(
            providerPaymentId=str(
                row["payment_provider_payment_id"]
                if row["payment_provider_payment_id"] is not None
                else row["provider_payment_id"]
            ),
            txHash=str(row["tx_hash"]),
            userAddress=str(row["wallet_address"]),
            amountIVPN=str(row["payment_amount_units"]),
            consumeHash=str(
                row["payment_consume_hash"]
                if row["payment_consume_hash"] is not None
                else row["consume_hash"]
            ),
            status=status,  # type: ignore[arg-type]
            chainId=int(row["payment_chain_numeric_id"] or get_dispatch_control_settings().base_chain_id),
            blockNumber=(
                int(row["payment_block_number"])
                if status == "confirmed" and row["payment_block_number"] is not None
                else None
            ),
            consumedAt=consumed_at,
        )

    def get_vpn_consume_by_provider_payment_id(self, provider_payment_id: str) -> VpnConsumeRecord | None:
        normalized = provider_payment_id.strip()
        if not normalized:
            raise ValueError("invalid provider_payment_id")
        with self._lock:
            row = self.db.execute(
                """
                SELECT *
                FROM orders
                WHERE payment_provider_payment_id = ?
                   OR provider_payment_id = ?
                ORDER BY updated_at DESC
                LIMIT 1
                """,
                (normalized, normalized),
            ).fetchone()
        return self._row_to_vpn_consume_record(row) if row else None

    def get_vpn_consume_by_tx_hash(self, tx_hash: str) -> VpnConsumeRecord | None:
        normalized = tx_hash.strip()
        if not normalized or not normalized.startswith("0x"):
            raise ValueError("invalid tx_hash")
        with self._lock:
            row = self.db.execute(
                """
                SELECT *
                FROM orders
                WHERE tx_hash = ?
                ORDER BY updated_at DESC
                LIMIT 1
                """,
                (normalized,),
            ).fetchone()
        return self._row_to_vpn_consume_record(row) if row else None

    def list_subscriptions(self, wallet_address: str | None = None) -> list[SubscriptionSummary]:
        with self._lock:
            if wallet_address:
                normalized = _normalize_address(wallet_address)
                rows = self.db.execute(
                    "SELECT * FROM subscriptions WHERE wallet_address = ? ORDER BY created_at DESC",
                    (normalized,),
                ).fetchall()
            else:
                rows = self.db.execute(
                    "SELECT * FROM subscriptions ORDER BY created_at DESC",
                ).fetchall()
        return [self._build_summary(row) for row in rows]

    def get_subscription(self, subscription_id: str) -> SubscriptionSummary | None:
        with self._lock:
            row = self._load_subscription_row(subscription_id)
        return self._build_summary(row) if row else None

    def get_subscription_feed(self, subscription_id: str, access: str) -> SubscriptionFeedResponse:
        with self._lock:
            subscription_row = self._load_subscription_row(subscription_id)
            if subscription_row is None:
                raise ValueError("subscription not found")
            if str(subscription_row["feed_secret"]) != access:
                raise ValueError("feed access denied")
            token_row = self._active_token_row(subscription_id)
            if token_row is None:
                raise ValueError("no active token")
            exit_items = self._feed_items_for_plan(str(subscription_row["plan_id"]))
        quota_total = int(subscription_row["quota_total_bytes"])
        quota_used = int(subscription_row["quota_used_bytes"])
        return SubscriptionFeedResponse(
            subscription_id=str(subscription_row["id"]),
            wallet_address=str(subscription_row["wallet_address"]),
            status=str(subscription_row["status"]),
            version=self._current_feed_version(subscription_row),
            generated_at=_now_iso(),
            expires_at=str(subscription_row["expires_at"]),
            quota=SubscriptionQuota(
                total_bytes=quota_total,
                used_bytes=quota_used,
                remaining_bytes=max(quota_total - quota_used, 0),
            ),
            items=[
                SubscriptionFeedItem(
                    node_id=item["node_id"],
                    name=item["name"],
                    region=item["region"],
                    exit=item["exit"],
                    range=item["range"],
                    priority=int(item["priority"]),
                    token_id=str(token_row["token_id"]),
                    token=_build_wire_token(str(token_row["token_id"]), str(token_row["token_secret"])),
                )
                for item in exit_items
            ],
        )

    def rotate_subscription_token(self, subscription_id: str) -> SubscriptionSummary:
        with self._lock:
            subscription_row = self._load_subscription_row(subscription_id)
            if subscription_row is None:
                raise ValueError("subscription not found")
            previous = self._active_token_row(subscription_id)
            if previous is not None:
                self.db.execute(
                    "UPDATE subscription_tokens SET status = 'rotated' WHERE token_id = ?",
                    (previous["token_id"],),
                )
            token_secret = f"ivpn_live_{secrets.token_hex(24)}"
            token_id = _make_id("tok")
            now = _now_iso()
            self.db.execute(
                """
                INSERT INTO subscription_tokens (
                  token_id,
                  subscription_id,
                  token_secret,
                  token_hash,
                  preview,
                  status,
                  algorithm,
                  issued_at,
                  rotated_from_token_id
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    token_id,
                    subscription_id,
                    token_secret,
                    _hash_token(token_secret),
                    f"...{token_secret[-6:]}",
                    "active",
                    "opaque",
                    now,
                    previous["token_id"] if previous is not None else None,
                ),
            )
            self.db.execute(
                "UPDATE subscriptions SET feed_version = feed_version + 1 WHERE id = ?",
                (subscription_id,),
            )
            self.db.commit()
            updated = self._load_subscription_row(subscription_id)
        if updated is None:
            raise ValueError("subscription not found")
        return self._build_summary(updated)

    def get_subscription_registration(self, subscription_id: str) -> SubscriptionRegistrationPayload | None:
        with self._lock:
            subscription_row = self._load_subscription_row(subscription_id)
            if subscription_row is None:
                return None
            token_rows = self.db.execute(
                """
                SELECT token_id
                FROM subscription_tokens
                WHERE subscription_id = ? AND status = 'active'
                ORDER BY issued_at ASC
                """,
                (subscription_id,),
            ).fetchall()
        return SubscriptionRegistrationPayload(
            subscription_id=str(subscription_row["id"]),
            wallet_address=str(subscription_row["wallet_address"]),
            total_bytes=int(subscription_row["quota_total_bytes"]),
            token_ids=[str(row["token_id"]) for row in token_rows],
        )

    def list_exit_nodes(self, status: str | None = None) -> list[ExitNode]:
        with self._lock:
            if status:
                rows = self.db.execute(
                    """
                    SELECT *
                    FROM exit_nodes
                    WHERE status = ?
                    ORDER BY priority ASC, node_id ASC
                    """,
                    (status,),
                ).fetchall()
            else:
                rows = self.db.execute(
                    """
                    SELECT *
                    FROM exit_nodes
                    ORDER BY
                      CASE status
                        WHEN 'active' THEN 0
                        WHEN 'pending' THEN 1
                        ELSE 2
                      END,
                      priority ASC,
                      node_id ASC
                    """
                ).fetchall()
        return [self._row_to_exit_node(row) for row in rows]

    def get_exit_node(self, node_id: str) -> ExitNode | None:
        with self._lock:
            row = self.db.execute(
                "SELECT * FROM exit_nodes WHERE node_id = ?",
                (node_id.strip(),),
            ).fetchone()
        return self._row_to_exit_node(row) if row else None

    def register_exit_node(self, input_model: ExitNodeRegistrationInput) -> ExitNode:
        node_id = input_model.node_id.strip()
        name = input_model.name.strip()
        region = input_model.region.strip().upper()
        exit = input_model.exit.strip()
        range_value = input_model.range.strip()
        priority = int(input_model.priority)
        if not node_id or not name or not region or not exit or not range_value:
            raise ValueError("node_id, name, region, exit, and range are required")
        now = _now_iso()
        with self._lock:
            self.db.execute(
                """
                INSERT INTO exit_nodes (
                  node_id,
                  name,
                  region,
                  exit,
                  range,
                  priority,
                  node_pool_id,
                  status,
                  source,
                  owner_wallet,
                  created_at,
                  updated_at,
                  last_seen_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)
                ON CONFLICT(node_id) DO UPDATE SET
                  name = excluded.name,
                  region = excluded.region,
                  exit = excluded.exit,
                  range = excluded.range,
                  priority = excluded.priority,
                  node_pool_id = excluded.node_pool_id,
                  status = 'active',
                  source = excluded.source,
                  owner_wallet = excluded.owner_wallet,
                  updated_at = excluded.updated_at
                """,
                (
                    node_id,
                    name,
                    region,
                    exit,
                    range_value,
                    priority,
                    input_model.node_pool_id,
                    input_model.source,
                    input_model.owner_wallet,
                    now,
                    now,
                    now,
                ),
            )
            self.db.commit()
        registered = self.get_exit_node(node_id)
        if registered is None:
            raise ValueError("failed to register exit node")
        return registered

    def heartbeat_exit_node(self, node_id: str) -> ExitNode | None:
        normalized = node_id.strip()
        if not normalized:
            raise ValueError("node_id is required")
        now = _now_iso()
        with self._lock:
            self.db.execute(
                """
                UPDATE exit_nodes
                SET last_seen_at = ?, updated_at = ?
                WHERE node_id = ?
                """,
                (now, now, normalized),
            )
            self.db.commit()
        return self.get_exit_node(normalized)

    def disable_exit_node(self, node_id: str) -> ExitNode | None:
        normalized = node_id.strip()
        if not normalized:
            raise ValueError("node_id is required")
        with self._lock:
            self.db.execute(
                """
                UPDATE exit_nodes
                SET status = 'disabled', updated_at = ?
                WHERE node_id = ?
                """,
                (_now_iso(), normalized),
            )
            self.db.commit()
        return self.get_exit_node(normalized)

    def verify_token_record(self, token: str) -> TokenAuthRecord:
        parsed = _split_wire_token(token)
        if parsed is None:
            return TokenAuthRecord(
                accepted=False,
                code="REJECT",
                reason="invalid token format",
                token_id=None,
                subscription_id=None,
                wallet_address=None,
                token_status="unknown",
                subscription_status="unknown",
                expires_at=None,
            )
        token_id, token_secret = parsed
        with self._lock:
            token_row = self.db.execute(
                "SELECT * FROM subscription_tokens WHERE token_id = ?",
                (token_id,),
            ).fetchone()
            if token_row is None:
                return TokenAuthRecord(
                    accepted=False,
                    code="REJECT",
                    reason="unknown token_id",
                    token_id=token_id,
                    subscription_id=None,
                    wallet_address=None,
                    token_status="unknown",
                    subscription_status="unknown",
                    expires_at=None,
                )
            subscription_row = self._load_subscription_row(str(token_row["subscription_id"]))
        if subscription_row is None:
            return TokenAuthRecord(
                accepted=False,
                code="REJECT",
                reason="subscription not found",
                token_id=str(token_row["token_id"]),
                subscription_id=str(token_row["subscription_id"]),
                wallet_address=None,
                token_status=str(token_row["status"]),
                subscription_status="unknown",
                expires_at=None,
            )
        if _hash_token(token_secret) != str(token_row["token_hash"]):
            return TokenAuthRecord(
                accepted=False,
                code="REJECT",
                reason="token secret mismatch",
                token_id=str(token_row["token_id"]),
                subscription_id=str(token_row["subscription_id"]),
                wallet_address=str(subscription_row["wallet_address"]),
                token_status=str(token_row["status"]),
                subscription_status=str(subscription_row["status"]),
                expires_at=str(subscription_row["expires_at"]),
            )
        if str(token_row["status"]) != "active":
            return TokenAuthRecord(
                accepted=False,
                code="REJECT",
                reason=f"token is {token_row['status']}",
                token_id=str(token_row["token_id"]),
                subscription_id=str(token_row["subscription_id"]),
                wallet_address=str(subscription_row["wallet_address"]),
                token_status=str(token_row["status"]),
                subscription_status=str(subscription_row["status"]),
                expires_at=str(subscription_row["expires_at"]),
            )
        if datetime.fromisoformat(str(subscription_row["expires_at"]).replace("Z", "+00:00")) <= datetime.now(UTC):
            return TokenAuthRecord(
                accepted=False,
                code="REJECT",
                reason="subscription expired",
                token_id=str(token_row["token_id"]),
                subscription_id=str(token_row["subscription_id"]),
                wallet_address=str(subscription_row["wallet_address"]),
                token_status=str(token_row["status"]),
                subscription_status=str(subscription_row["status"]),
                expires_at=str(subscription_row["expires_at"]),
            )
        if str(subscription_row["status"]) == "quota_exceeded":
            return TokenAuthRecord(
                accepted=False,
                code="PAYME",
                reason="subscription quota exceeded",
                token_id=str(token_row["token_id"]),
                subscription_id=str(token_row["subscription_id"]),
                wallet_address=str(subscription_row["wallet_address"]),
                token_status=str(token_row["status"]),
                subscription_status=str(subscription_row["status"]),
                expires_at=str(subscription_row["expires_at"]),
            )
        if str(subscription_row["status"]) != "active":
            return TokenAuthRecord(
                accepted=False,
                code="REJECT",
                reason=f"subscription is {subscription_row['status']}",
                token_id=str(token_row["token_id"]),
                subscription_id=str(token_row["subscription_id"]),
                wallet_address=str(subscription_row["wallet_address"]),
                token_status=str(token_row["status"]),
                subscription_status=str(subscription_row["status"]),
                expires_at=str(subscription_row["expires_at"]),
            )
        return TokenAuthRecord(
            accepted=True,
            code="OKAY",
            reason="token accepted",
            token_id=str(token_row["token_id"]),
            subscription_id=str(token_row["subscription_id"]),
            wallet_address=str(subscription_row["wallet_address"]),
            token_status=str(token_row["status"]),
            subscription_status=str(subscription_row["status"]),
            expires_at=str(subscription_row["expires_at"]),
        )


@lru_cache(maxsize=1)
def get_dispatch_control_store() -> DispatchControlStore:
    settings = get_dispatch_control_settings()
    return DispatchControlStore(
        db_path=settings.dispatch_control_db_path or settings.dispatch_db_path,
        public_base_url=settings.public_base_url,
    )
