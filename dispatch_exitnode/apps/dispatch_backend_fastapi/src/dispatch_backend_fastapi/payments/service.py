from __future__ import annotations

import json
import secrets
import re
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal, InvalidOperation
from functools import lru_cache
from typing import Any
from urllib import error, request
import hashlib

from ..common.config import DispatchControlSettings, get_dispatch_control_settings
from ..common.models import Plan
from ..dispatch_control.models import Order, PaymentQuote, PaymentVerification


TX_HASH_RE = re.compile(r"^0x[a-fA-F0-9]{64}$")
ADDRESS_RE = re.compile(r"^0x[a-fA-F0-9]{40}$")
BYTES32_RE = re.compile(r"^0x[a-fA-F0-9]{64}$")
TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"
IVPN_CONSUMED_TOPIC = "0x7d96161cb4137be7a83f0450dd96c7b1bb14bc706669226b01a9dbc84fa40ae7"


class PaymentVerificationError(ValueError):
    def __init__(
        self,
        code: str,
        message: str,
        *,
        block_number: int | None = None,
        confirmations: int | None = None,
        required_confirmations: int | None = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.block_number = block_number
        self.confirmations = confirmations
        self.required_confirmations = required_confirmations


@dataclass(frozen=True)
class PaymentProfile:
    mode: str
    chain_numeric_id: int
    token_symbol: str
    token_address: str | None
    recipient_address: str | None
    settlement_address: str | None
    token_decimals: int
    required_confirmations: int
    payment_window_seconds: int
    order_timestamp_skew_seconds: int
    rpc_url: str | None


def _normalize_optional_address(value: str | None) -> str | None:
    if value is None:
        return None
    normalized = value.strip()
    if not normalized:
        return None
    if not ADDRESS_RE.fullmatch(normalized):
        raise PaymentVerificationError("verifier_unconfigured", f"invalid address: {value}")
    return normalized.lower()


def _normalize_optional_bytes32(value: str | None, field_name: str) -> str | None:
    if value is None:
        return None
    normalized = value.strip().lower()
    if not normalized:
        return None
    if not BYTES32_RE.fullmatch(normalized):
        raise PaymentVerificationError("verifier_unconfigured", f"invalid {field_name}: {value}")
    return normalized


def _parse_iso_ms(value: str) -> int:
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as exc:
        raise PaymentVerificationError("invalid_order_timestamp", "order has an invalid created_at timestamp") from exc
    return int(parsed.timestamp() * 1000)


def _hex_quantity_to_int(value: str | None) -> int:
    if not value:
        return 0
    return int(value, 16)


def _decimal_amount_to_units(amount_decimal: str, token_decimals: int) -> int:
    try:
        decimal_value = Decimal(amount_decimal)
    except InvalidOperation as exc:
        raise PaymentVerificationError("verifier_unconfigured", "invalid amount_decimal") from exc
    scale = Decimal(10) ** token_decimals
    return int(decimal_value * scale)


def _rpc_request(rpc_url: str, method: str, params: list[Any]) -> Any:
    payload = json.dumps(
        {
            "jsonrpc": "2.0",
            "id": 1,
            "method": method,
            "params": params,
        }
    ).encode("utf-8")
    req = request.Request(
        rpc_url,
        data=payload,
        headers={
            "content-type": "application/json",
            "accept": "application/json",
            "user-agent": "SafeRun dispatch_exitnode/0.1",
        },
        method="POST",
    )
    try:
        with request.urlopen(req, timeout=10) as response:
            body = response.read().decode("utf-8")
    except error.URLError as exc:
        raise PaymentVerificationError("rpc_unavailable", f"Base RPC unavailable: {exc.reason}") from exc
    try:
        parsed = json.loads(body)
    except json.JSONDecodeError as exc:
        raise PaymentVerificationError("rpc_unavailable", "Base RPC returned invalid JSON") from exc
    if parsed.get("error"):
        message = str((parsed["error"] or {}).get("message") or "Base RPC error")
        raise PaymentVerificationError("rpc_unavailable", message)
    return parsed.get("result")


def _extract_topic_address(topic: str | None) -> str | None:
    if not topic or not isinstance(topic, str):
        return None
    normalized = topic.lower()
    if not normalized.startswith("0x") or len(normalized) != 66:
        return None
    return f"0x{normalized[-40:]}"


def _extract_bytes32_topic(topic: str | None) -> str | None:
    if not topic or not isinstance(topic, str):
        return None
    normalized = topic.strip().lower()
    if not BYTES32_RE.fullmatch(normalized):
        return None
    return normalized


def _bytes32_from_digest(*parts: str) -> str:
    joined = "|".join(part.strip().lower() for part in parts if part is not None)
    return f"0x{hashlib.sha256(joined.encode('utf-8')).hexdigest()}"


class PaymentService:
    def __init__(self, settings: DispatchControlSettings) -> None:
        self.settings = settings

    def _build_settlement_identifiers(
        self,
        *,
        existing_provider_payment_id: str | None,
        existing_provider_payment_id_bytes32: str | None,
        existing_consume_hash: str | None,
        order_id: str | None,
        wallet_address: str | None,
        amount_units: str,
    ) -> tuple[str, str, str]:
        provider_payment_id = (existing_provider_payment_id or "").strip() or (order_id or f"vpn-order-{secrets.token_hex(8)}")
        provider_payment_id_bytes32 = _normalize_optional_bytes32(
            existing_provider_payment_id_bytes32,
            "provider_payment_id_bytes32",
        ) or _bytes32_from_digest("provider-payment-id", provider_payment_id)
        consume_hash = _normalize_optional_bytes32(existing_consume_hash, "consume_hash")
        if consume_hash is None:
            normalized_wallet = (wallet_address or "").strip().lower() or "placeholder"
            consume_hash = _bytes32_from_digest(
                "consume-hash",
                provider_payment_id_bytes32,
                normalized_wallet,
                amount_units,
                order_id or secrets.token_hex(8),
            )
        return provider_payment_id, provider_payment_id_bytes32, consume_hash

    def payment_profile(self) -> PaymentProfile:
        configured_mode = (self.settings.payment_mode or "").strip().lower()
        rpc_url = (self.settings.base_rpc_url or "").strip() or None
        token_address = _normalize_optional_address(self.settings.ivpn_token_address)
        recipient_address = _normalize_optional_address(self.settings.payment_recipient_address)
        settlement_address = _normalize_optional_address(self.settings.ivpn_settlement_address)
        accept_unverified = bool(self.settings.payment_accept_unverified)
        if accept_unverified:
            raise PaymentVerificationError(
                "verifier_unconfigured",
                "PAYMENT_ACCEPT_UNVERIFIED is not allowed in release mode",
            )

        if configured_mode not in {"base_erc20_transfer", "base_ivpn_settlement_consume"}:
            raise PaymentVerificationError(
                "verifier_unconfigured",
                f"unsupported PAYMENT_MODE: {configured_mode or 'unset'}",
            )
        if not rpc_url:
            raise PaymentVerificationError("verifier_unconfigured", "BASE_RPC_URL is not configured")
        if not token_address:
            raise PaymentVerificationError("verifier_unconfigured", "IVPN_TOKEN_ADDRESS is not configured")
        if configured_mode == "base_erc20_transfer" and not recipient_address:
            raise PaymentVerificationError("verifier_unconfigured", "PAYMENT_RECIPIENT_ADDRESS is not configured")
        if configured_mode == "base_ivpn_settlement_consume" and not settlement_address:
            raise PaymentVerificationError("verifier_unconfigured", "IVPN_SETTLEMENT_ADDRESS is not configured")

        return PaymentProfile(
            mode=configured_mode,
            chain_numeric_id=int(self.settings.base_chain_id),
            token_symbol=str(self.settings.ivpn_token_symbol or "IVPN"),
            token_address=token_address,
            recipient_address=recipient_address,
            settlement_address=settlement_address,
            token_decimals=int(self.settings.ivpn_token_decimals),
            required_confirmations=int(self.settings.payment_confirmations),
            payment_window_seconds=int(self.settings.payment_window_seconds),
            order_timestamp_skew_seconds=int(self.settings.payment_order_timestamp_skew_seconds),
            rpc_url=rpc_url,
        )

    def get_payment_quote(
        self,
        plan: Plan,
        *,
        order: Order | None = None,
    ) -> PaymentQuote:
        profile = self.payment_profile()
        price_amount = str(plan.price_amount)
        amount_units = str(_decimal_amount_to_units(price_amount, profile.token_decimals))
        provider_payment_id, provider_payment_id_bytes32, consume_hash = self._build_settlement_identifiers(
            existing_provider_payment_id=order.payment.provider_payment_id if order is not None else None,
            existing_provider_payment_id_bytes32=(
                order.payment.provider_payment_id_bytes32 if order is not None else None
            ),
            existing_consume_hash=order.payment.consume_hash if order is not None else None,
            order_id=order.id if order is not None else None,
            wallet_address=order.wallet_address if order is not None else None,
            amount_units=amount_units,
        )
        note = (
            "Approve IVPN for the settlement contract, then call consume(amount, providerPaymentId, consumeHash) "
            f"on Base within the {profile.payment_window_seconds}-second order window."
            if profile.mode == "base_ivpn_settlement_consume"
            else (
                "Send an ERC20 transfer on Base from the signed-in wallet to the configured "
                f"merchant address within the {profile.payment_window_seconds}-second order window."
            )
        )
        return PaymentQuote(
            mode=profile.mode,  # type: ignore[arg-type]
            chain_id="base",
            chain_numeric_id=profile.chain_numeric_id,
            token_symbol="IVPN",
            token_address=profile.token_address,
            recipient_address=profile.recipient_address,
            settlement_address=profile.settlement_address,
            provider_payment_id=provider_payment_id,
            provider_payment_id_bytes32=provider_payment_id_bytes32,
            consume_hash=consume_hash,
            consume_method="consume(uint256,bytes32,bytes32)" if profile.mode == "base_ivpn_settlement_consume" else None,
            token_decimals=profile.token_decimals,
            amount_decimal=price_amount,
            amount_units=amount_units,
            required_confirmations=profile.required_confirmations,
            payment_window_seconds=profile.payment_window_seconds,
            accept_unverified=False,
            note=note,
        )

    def verify_order_payment(self, *, order: Order, quote: PaymentQuote, tx_hash: str) -> PaymentVerification:
        normalized_tx_hash = tx_hash.strip()
        if not TX_HASH_RE.fullmatch(normalized_tx_hash):
            raise PaymentVerificationError("invalid_tx_hash", "invalid tx_hash")

        profile = self.payment_profile()
        if profile.mode not in {"base_erc20_transfer", "base_ivpn_settlement_consume"} or not profile.rpc_url:
            raise PaymentVerificationError("verifier_unconfigured", "payment verifier is not configured")
        if not profile.token_address:
            raise PaymentVerificationError("verifier_unconfigured", "token address is not configured")
        if profile.mode == "base_erc20_transfer" and not profile.recipient_address:
            raise PaymentVerificationError("verifier_unconfigured", "recipient address is not configured")
        if profile.mode == "base_ivpn_settlement_consume" and not profile.settlement_address:
            raise PaymentVerificationError("verifier_unconfigured", "settlement address is not configured")

        order_created_at_ms = _parse_iso_ms(order.created_at)
        receipt = _rpc_request(profile.rpc_url, "eth_getTransactionReceipt", [normalized_tx_hash])
        if receipt is None:
            raise PaymentVerificationError("pending_receipt", "transaction receipt not found yet")
        if str(receipt.get("status") or "").lower() != "0x1":
            raise PaymentVerificationError("tx_failed", "transaction execution failed")

        transaction = _rpc_request(profile.rpc_url, "eth_getTransactionByHash", [normalized_tx_hash])
        if transaction is None:
            raise PaymentVerificationError("pending_receipt", "transaction payload not found yet")
        if str(transaction.get("from") or "").strip().lower() != order.wallet_address.lower():
            raise PaymentVerificationError("sender_mismatch", "transaction sender does not match the order wallet")

        receipt_block_number_hex = str(receipt.get("blockNumber") or "")
        if not receipt_block_number_hex:
            raise PaymentVerificationError("pending_receipt", "receipt block number not available yet")
        current_block_number = _hex_quantity_to_int(_rpc_request(profile.rpc_url, "eth_blockNumber", []))
        receipt_block_number = _hex_quantity_to_int(receipt_block_number_hex)
        confirmations = max(current_block_number - receipt_block_number + 1, 0)
        if confirmations < profile.required_confirmations:
            raise PaymentVerificationError(
                "insufficient_confirmations",
                f"transaction has {confirmations} confirmation(s); require {profile.required_confirmations}",
                block_number=receipt_block_number,
                confirmations=confirmations,
                required_confirmations=profile.required_confirmations,
            )

        block = _rpc_request(profile.rpc_url, "eth_getBlockByNumber", [receipt_block_number_hex, False])
        block_timestamp_ms = _hex_quantity_to_int(str((block or {}).get("timestamp") or "")) * 1000
        earliest_accepted_timestamp_ms = (
            order_created_at_ms - profile.order_timestamp_skew_seconds * 1000
        )
        latest_accepted_timestamp_ms = order_created_at_ms + profile.payment_window_seconds * 1000
        if (
            not block_timestamp_ms
            or block_timestamp_ms < earliest_accepted_timestamp_ms
            or block_timestamp_ms > latest_accepted_timestamp_ms
        ):
            raise PaymentVerificationError(
                "tx_outside_order_window",
                (
                    "payment transaction timestamp is outside the accepted order window "
                    f"of {profile.payment_window_seconds} seconds"
                ),
                confirmations=confirmations,
                required_confirmations=profile.required_confirmations,
            )

        required_units = int(quote.amount_units)
        matched_amount_units: int | None = None

        if profile.mode == "base_ivpn_settlement_consume":
            if str(transaction.get("to") or "").strip().lower() != profile.settlement_address:
                raise PaymentVerificationError("receiver_mismatch", "transaction target is not the settlement contract")
            expected_provider_payment_id = (quote.provider_payment_id or "").strip() or None
            expected_provider_payment_id_bytes32 = _normalize_optional_bytes32(
                quote.provider_payment_id_bytes32,
                "provider_payment_id_bytes32",
            )
            expected_consume_hash = _normalize_optional_bytes32(quote.consume_hash, "consume_hash")
            matched_consume_event = False
            if not expected_provider_payment_id or not expected_provider_payment_id_bytes32 or not expected_consume_hash:
                raise PaymentVerificationError("verifier_unconfigured", "missing settlement identifiers")

            for log in receipt.get("logs") or []:
                if not isinstance(log, dict):
                    continue
                topics = log.get("topics") or []
                if not isinstance(topics, list):
                    continue
                log_address = str(log.get("address") or "").strip().lower()

                if log_address == profile.token_address and len(topics) >= 3 and str(topics[0] or "").lower() == TRANSFER_TOPIC:
                    from_address = _extract_topic_address(str(topics[1]))
                    to_address = _extract_topic_address(str(topics[2]))
                    if from_address != order.wallet_address.lower() or to_address != profile.settlement_address:
                        continue
                    try:
                        transferred_units = _hex_quantity_to_int(str(log.get("data") or "0x0"))
                    except ValueError:
                        continue
                    if transferred_units >= required_units:
                        matched_amount_units = transferred_units
                    continue

                if log_address != profile.settlement_address or len(topics) < 4:
                    continue
                if str(topics[0] or "").lower() != IVPN_CONSUMED_TOPIC:
                    continue
                event_user = _extract_topic_address(str(topics[1]))
                event_provider_payment_id = _extract_bytes32_topic(str(topics[2]))
                event_consume_hash = _extract_bytes32_topic(str(topics[3]))
                if (
                    event_user != order.wallet_address.lower()
                    or event_provider_payment_id != expected_provider_payment_id_bytes32
                    or event_consume_hash != expected_consume_hash
                ):
                    continue
                try:
                    event_amount_units = _hex_quantity_to_int(str(log.get("data") or "0x0"))
                except ValueError:
                    continue
                if event_amount_units >= required_units:
                    matched_consume_event = True
                    matched_amount_units = max(matched_amount_units or 0, event_amount_units)

            if matched_amount_units is None or not matched_consume_event:
                raise PaymentVerificationError(
                    "unexpected_consume",
                    "transaction does not contain the expected IVPN settlement consume event",
                    confirmations=confirmations,
                    required_confirmations=profile.required_confirmations,
                )

            return PaymentVerification(
                mode="base_ivpn_settlement_consume",
                verified=True,
                tx_hash=normalized_tx_hash,
                chain_numeric_id=profile.chain_numeric_id,
                block_number=receipt_block_number,
                confirmations=confirmations,
                required_confirmations=profile.required_confirmations,
                token_symbol="IVPN",
                token_address=profile.token_address,
                recipient_address=profile.recipient_address,
                settlement_address=profile.settlement_address,
                provider_payment_id=expected_provider_payment_id,
                provider_payment_id_bytes32=expected_provider_payment_id_bytes32,
                consume_hash=expected_consume_hash,
                token_decimals=profile.token_decimals,
                amount_units=str(matched_amount_units),
                amount_decimal=quote.amount_decimal,
                note="On-chain IVPN settlement transaction verified on Base within the accepted order window.",
            )

        for log in receipt.get("logs") or []:
            if not isinstance(log, dict):
                continue
            if str(log.get("address") or "").strip().lower() != profile.token_address:
                continue
            topics = log.get("topics") or []
            if not isinstance(topics, list) or len(topics) < 3:
                continue
            if str(topics[0] or "").lower() != TRANSFER_TOPIC:
                continue
            from_address = _extract_topic_address(str(topics[1]))
            to_address = _extract_topic_address(str(topics[2]))
            if from_address != order.wallet_address.lower() or to_address != profile.recipient_address:
                continue
            try:
                transferred_units = _hex_quantity_to_int(str(log.get("data") or "0x0"))
            except ValueError:
                continue
            if transferred_units >= required_units:
                matched_amount_units = transferred_units
                break

        if matched_amount_units is None:
            raise PaymentVerificationError(
                "unexpected_transfer",
                "transaction does not contain the expected IVPN transfer",
                confirmations=confirmations,
                required_confirmations=profile.required_confirmations,
            )

        return PaymentVerification(
            mode="base_erc20_transfer",
            verified=True,
            tx_hash=normalized_tx_hash,
            chain_numeric_id=profile.chain_numeric_id,
            block_number=receipt_block_number,
            confirmations=confirmations,
            required_confirmations=profile.required_confirmations,
            token_symbol="IVPN",
            token_address=profile.token_address,
            recipient_address=profile.recipient_address,
            settlement_address=profile.settlement_address,
            provider_payment_id=quote.provider_payment_id,
            provider_payment_id_bytes32=quote.provider_payment_id_bytes32,
            consume_hash=quote.consume_hash,
            token_decimals=profile.token_decimals,
            amount_units=str(matched_amount_units),
            amount_decimal=quote.amount_decimal,
            note="On-chain IVPN transfer verified on Base within the accepted order window.",
        )

    def is_retryable_payment_error(self, error: Exception) -> bool:
        return isinstance(error, PaymentVerificationError) and error.code in {
            "pending_receipt",
            "insufficient_confirmations",
            "rpc_unavailable",
        }


@lru_cache(maxsize=1)
def get_payment_service() -> PaymentService:
    return PaymentService(get_dispatch_control_settings())
