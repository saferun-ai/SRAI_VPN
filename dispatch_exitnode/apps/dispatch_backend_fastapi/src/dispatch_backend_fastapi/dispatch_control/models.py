from typing import Literal

from pydantic import BaseModel, Field


PaymentMode = Literal["base_erc20_transfer", "base_ivpn_settlement_consume"]


class AuthNonceRequest(BaseModel):
    wallet_address: str


class AuthVerifyRequest(BaseModel):
    wallet_address: str
    nonce: str
    message: str
    signature: str


class OrderPrepareRequest(BaseModel):
    wallet_address: str
    plan_id: str
    session_id: str


class OrderSubmitPaymentRequest(BaseModel):
    session_id: str
    tx_hash: str


class WalletSiwePayload(BaseModel):
    scheme: str | None = None
    domain: str
    uri: str
    chain_id: int
    version: Literal["1"] = "1"
    statement: str
    issued_at: str
    expires_at: str
    request_id: str
    resources: list[str] = Field(default_factory=list)


class WalletNonceResponse(BaseModel):
    auth_type: Literal["siwe"] = "siwe"
    wallet_address: str
    nonce: str
    message: str
    issued_at: str
    expires_at: str
    used: bool = False
    siwe: WalletSiwePayload


class WalletSession(BaseModel):
    session_id: str
    wallet_address: str
    role: Literal["user", "admin"] = "user"
    created_at: str
    expires_at: str


class PaymentQuote(BaseModel):
    mode: PaymentMode
    chain_id: Literal["base"]
    chain_numeric_id: int
    token_symbol: Literal["IVPN"]
    token_address: str | None = None
    recipient_address: str | None = None
    settlement_address: str | None = None
    provider_payment_id: str | None = None
    provider_payment_id_bytes32: str | None = None
    consume_hash: str | None = None
    consume_method: str | None = None
    token_decimals: int
    amount_decimal: str
    amount_units: str
    required_confirmations: int
    payment_window_seconds: int
    accept_unverified: bool = False
    note: str


class PaymentVerification(BaseModel):
    mode: PaymentMode
    verified: bool
    tx_hash: str
    chain_numeric_id: int
    block_number: int | None = None
    confirmations: int
    required_confirmations: int
    token_symbol: Literal["IVPN"]
    token_address: str | None = None
    recipient_address: str | None = None
    settlement_address: str | None = None
    provider_payment_id: str | None = None
    provider_payment_id_bytes32: str | None = None
    consume_hash: str | None = None
    token_decimals: int
    amount_units: str | None = None
    amount_decimal: str | None = None
    unverified_reason: str | None = None
    note: str


class OrderPaymentState(BaseModel):
    mode: PaymentMode | None = None
    submitted_at: str | None = None
    updated_at: str | None = None
    chain_numeric_id: int | None = None
    block_number: int | None = None
    token_address: str | None = None
    recipient_address: str | None = None
    settlement_address: str | None = None
    token_decimals: int | None = None
    amount_decimal: str | None = None
    amount_units: str | None = None
    provider_payment_id: str | None = None
    provider_payment_id_bytes32: str | None = None
    consume_hash: str | None = None
    confirmations: int | None = None
    required_confirmations: int | None = None
    note: str | None = None


class OrderTrafficState(BaseModel):
    status: Literal["not_ready", "pending", "delivered", "failed"]
    updated_at: str | None = None
    note: str | None = None


class Order(BaseModel):
    id: str
    wallet_address: str
    plan_id: str
    status: Literal["pending_payment", "payment_submitted", "confirmed", "payment_failed"]
    created_at: str
    updated_at: str
    tx_hash: str | None = None
    subscription_id: str | None = None
    payment: OrderPaymentState
    traffic: OrderTrafficState


class ActiveTokenSummary(BaseModel):
    token_id: str
    status: str
    preview: str
    issued_at: str


class SubscriptionQuota(BaseModel):
    total_bytes: int
    used_bytes: int
    remaining_bytes: int


class SubscriptionTrafficState(BaseModel):
    source: Literal["traffic_server", "dispatch_control", "dispatch_api"] = "dispatch_control"
    synced: bool = False
    updated_at: str | None = None
    note: str | None = None


class SubscriptionSummary(BaseModel):
    subscription_id: str
    wallet_address: str
    plan_id: str
    status: Literal["active", "quota_exceeded", "expired", "cancelled"]
    created_at: str
    expires_at: str
    quota: SubscriptionQuota
    subscription_url: str
    active_token: ActiveTokenSummary | None = None
    traffic: SubscriptionTrafficState


class SubscriptionFeedItem(BaseModel):
    node_id: str
    name: str
    region: str
    exit: str
    range: str
    priority: int
    token_id: str
    token: str


class SubscriptionFeedResponse(BaseModel):
    schema_version: Literal[1] = 1
    subscription_id: str
    wallet_address: str
    status: Literal["active", "quota_exceeded", "expired", "cancelled"]
    version: int
    generated_at: str
    expires_at: str
    quota: SubscriptionQuota
    items: list[SubscriptionFeedItem]


class SubscriptionRegistrationPayload(BaseModel):
    schema_version: Literal[1] = 1
    subscription_id: str
    wallet_address: str
    total_bytes: int
    token_ids: list[str] = Field(default_factory=list)


class VpnConsumeRecord(BaseModel):
    providerPaymentId: str
    txHash: str
    userAddress: str
    amountIVPN: str
    consumeHash: str
    status: Literal["pending", "confirmed", "failed"]
    chainId: int
    blockNumber: int | None = None
    consumedAt: str | None = None


class ExitNode(BaseModel):
    node_id: str
    name: str
    region: str
    exit: str
    range: str
    priority: int
    node_pool_id: str | None = None
    status: Literal["active", "disabled", "pending"]
    source: Literal["self_hosted", "staked", "manual", "placeholder"]
    owner_wallet: str | None = None
    created_at: str
    updated_at: str
    last_seen_at: str | None = None


class ExitNodeRegistrationInput(BaseModel):
    node_id: str
    name: str
    region: str
    exit: str
    range: str
    priority: int
    node_pool_id: str | None = None
    source: Literal["self_hosted", "staked", "manual"] = "self_hosted"
    owner_wallet: str | None = None


class TokenAuthRecord(BaseModel):
    accepted: bool
    code: Literal["OKAY", "REJECT", "PAYME", "LIMITED"]
    reason: str
    token_id: str | None = None
    subscription_id: str | None = None
    wallet_address: str | None = None
    auth_type: Literal["lmq"] = "lmq"
    token_status: str
    subscription_status: str
    expires_at: str | None = None
