# SafeRun 0.23 VPN consume 查詢 API 建議規格（對接草案）

> **封存說明**：本檔自 `docs/versions/` 移入 **`docs/archive/`**，為 **SafeRun 0.23** 已結案之**歷史參照**；**不再與現行程式同步維護**。**現行** VPN 待辦與文檔入口以 [`SafeRun-未完成工作清單.md`](../pending/SafeRun-未完成工作清單.md#toc-vpn-023-followup)、[`SafeRun-項目綜合文檔.md`](../SafeRun-項目綜合文檔.md)、[`docs/versions/README.md`](../versions/README.md) 為準。
>
> **對外同步補丁（2026-04-22）**：**`IVPN_SETTLEMENT_ADDRESS`** 已更新為 **base-test** 當輪部署；鏈上對帳請以 **`IVPNConsumed`** 事件為準（含 **`consumeHash`** 為 **indexed** 欄位，便於 RPC 篩選）。其餘 API 路徑、錯誤碼與 SLA 建議不變。

> **用途**：本文件定義 VPN 服務建議提供的 consume 查詢接口，供 SafeRun 端整合查詢。  
> **邊界**：SafeRun 0.23 不提供 consume 寫入 API、不做 consume DB 落庫。  
> **適用環境**：`base-test`（Chain ID `84532`）  
> **狀態**：**規格已定稿並作為 0.23 交付物**（SafeRun 側結案）；VPN 服務依本規格實作接口、聯調與前端串接為**後續版本**待辦，見 [`docs/pending/SafeRun-未完成工作清單.md`](../pending/SafeRun-未完成工作清單.md#toc-vpn-023-followup)（**VPN／SafeRun 後續對接**）。
> **顯示目標**：SafeRun 僅需在基金會頁面展示 IVPN 消耗狀態

---

## 對接環境說明

- 對接範圍固定為 `base-test`。
- 本文件中的回傳欄位、錯誤碼與 SLA，皆以 `base-test` 聯調為基準。
- 目前對接地址（base-test）：
  - `IVPN_TOKEN_ADDRESS`：`0x2e50fC68a0666b5d044d158461fB5f4A531Da18E`
  - `IVPN_SETTLEMENT_ADDRESS`（**2026-04-22 起**）：`0x226f856D1dfaa1B095f9F724c3594E21Bb093CAf`（**舊址** `0x10Cd0DC5014ba08f40f70090c0Dfccdf31D1bd0B` 已廢止）

### 地址來源基準（避免漂移）

- 地址來源以部署產物為準（single source of truth）：
  - `scaffold-eth-2/packages/hardhat/deployments/baseSepoliaStackTest/SafeRunIVPNToken.json`
  - `scaffold-eth-2/packages/hardhat/deployments/baseSepoliaStackTest/SafeRunIVPNSettlement.json`
- 瀏覽器端（Next）以 `deployedContracts.ts`（若倉庫有啟用）或 **`baseSepoliaSuiteAddresses.ts`** 等映射為準；與 Hardhat deployments 應為**同一輪部署**產物。Settlement **介面／ABI** 有變時，SafeRun 營運須同步前端 ABI（見 [`SafeRun-0.25-環境切換與驗證SOP.md`](../runbooks/SafeRun-0.25-環境切換與驗證SOP.md) **2.2**；`update-base-sepolia-addresses.sh --update-nextjs` **僅**替換 **address**）。
- 若本文、夥伴手冊、`.env`、前端顯示有不一致，先以 deployments 產物修正其餘文件與配置。

**SafeRun 內部**：相關自動化腳本在倉庫根目錄 `scripts/base-sepolia/`（見 [`scripts/README.md`](../../scripts/README.md)）；環境切換在 `scripts/env/`。

---

## 1. API 清單（建議）

1. `GET /api/vpn/consume/:providerPaymentId`
   - 以 VPN 訂單號查詢 consume 狀態。

2. `GET /api/vpn/consume/by-tx/:txHash`
   - 以交易哈希查詢 consume 狀態。

---

## 2. Request 規格

## 2.1 `GET /api/vpn/consume/:providerPaymentId`

- Path 參數：
  - `providerPaymentId`（string，必填；若含 `/`、`?`、`#` 等，**須** URL 編碼，或由夥伴改採 query 參數約定並與 SafeRun 對齊）
- 範例：
  - `/api/vpn/consume/vpn-order-20260326-0001`

## 2.2 `GET /api/vpn/consume/by-tx/:txHash`

- Path 參數：
  - `txHash`（string，必填，格式 `0x` + 64 hex）
- 範例：
  - `/api/vpn/consume/by-tx/0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`

---

## 3. Response Schema（建議）

```json
{
  "providerPaymentId": "vpn-order-20260326-0001",
  "txHash": "0x...",
  "userAddress": "0x...",
  "amountIVPN": "1500000",
  "consumeHash": "0x...",
  "status": "confirmed",
  "chainId": 84532,
  "blockNumber": 40527050,
  "consumedAt": "2026-03-26T09:30:00Z"
}
```

> 上列 `blockNumber` 僅為示例；實際值以該筆 **`consume` 交易** 之 `receipt.blockNumber` 為準。

欄位定義：

- `providerPaymentId`：string，必填，VPN 訂單唯一鍵
- `txHash`：string，必填，鏈上交易哈希
- `userAddress`：string，必填，消費錢包地址
- `amountIVPN`：string，必填，IVPN 最小單位（6 decimals）
- `consumeHash`：string，必填，防重放摘要
- `status`：enum，必填，`pending | confirmed | failed`
- `chainId`：number，必填，0.23 固定 `84532`
- `blockNumber`：number，`pending` 可為 `null`
- `consumedAt`：string (ISO-8601 UTC)，`pending` 可為 `null`

---

## 4. 錯誤回應規格

統一錯誤格式：

```json
{
  "errorCode": "CONSUME_NOT_FOUND",
  "message": "consume record not found",
  "requestId": "req-20260326-0001"
}
```

建議錯誤碼與 HTTP 狀態：

- `400 BAD_REQUEST`
  - `INVALID_PROVIDER_PAYMENT_ID`
  - `INVALID_TX_HASH`
- `404 NOT_FOUND`
  - `CONSUME_NOT_FOUND`
- `409 CONFLICT`
  - `INCONSISTENT_QUERY_KEYS`（若 providerPaymentId 與 txHash 對不上）
- `429 TOO_MANY_REQUESTS`
  - `RATE_LIMITED`
- `500 INTERNAL_SERVER_ERROR`
  - `INTERNAL_ERROR`
- `503 SERVICE_UNAVAILABLE`
  - `UPSTREAM_RPC_UNAVAILABLE`
- `504 GATEWAY_TIMEOUT`
  - `QUERY_TIMEOUT`

---

## 5. SLA 與重試策略（整合基準）

VPN 服務建議保證：

- P95 回應時間：`<= 1500ms`
- P99 回應時間：`<= 3000ms`
- 可用性：`>= 99.5%`（base-test 可放寬）

SafeRun 端建議重試策略：

- request timeout：`3s`
- 重試次數：`2` 次（總 3 次請求）
- backoff：`300ms -> 800ms`
- 僅對 `429/503/504` 重試；`4xx` 不重試

---

## 6. 一致性規則

1. 同一 `providerPaymentId` 與 `txHash` 必須對應同一筆 consume。
2. `status=confirmed` 時，`txHash`、`blockNumber`、`consumedAt` 必須非空。
3. `chainId` 必須為 `84532`（0.23）。
4. `amountIVPN`、`consumeHash` 必須可與鏈上事件對賬；`providerPaymentId` 之字串／`bytes32` 編碼與 **`consumeHash`** 參考演算法見 [`SafeRun-0.23-VPN-夥伴對接手冊.md`](SafeRun-0.23-VPN-夥伴對接手冊.md) 第 2 節。
5. **鏈上對帳事件**：`SafeRunIVPNSettlement` 之 **`IVPNConsumed(address indexed user, uint256 amount, bytes32 indexed providerPaymentId, bytes32 indexed consumeHash)`**（實際 topic 以 ABI 為準）；VPN 後端建議以 **`consumeHash` 或 `providerPaymentId` + `txHash`** 建立唯一索引，並與回應 JSON 欄位一致。

---

## 7. SafeRun 端責任（0.23）

- 僅做基金會頁面狀態呈現。
- 不提供 `POST /api/entry/ivpn/consume`。
- 不新增 consume DB 表與落庫流程。

---

## 8. 待 VPN 團隊最終確認項

1. API base path（是否固定 `/api/vpn`）
2. 認證方式（API key / JWT / IP allowlist）
3. `requestId` 是否必回
4. `failed` 狀態下是否回傳鏈上部分欄位（如 `txHash`）
5. rate limit 配額（QPS / burst）

---

## 9. VPN 未實作前的落地策略（SafeRun 端）

1. `base-test` 先以「文檔契約」對接，不要求 VPN API 立即可用。  
2. 基金會 **`/[locale]/foundation/ivpn-consume-test`** 可獨立驗證鏈上 `approve`／`consume`；總覽等處之 VPN 狀態仍可占位，不新增 consume 落庫。  
3. E2E 驗收拆成兩段：  
   - A 段：先驗證鏈上 consume 流程與基金會頁面展示欄位。  
   - B 段：待 VPN API 上線後，再補狀態一致性驗收。  
4. 對外口徑統一為「0.23 交付 consume 規格與基金會頁顯示能力，VPN 上游由夥伴排期實作」。

---

**最後更新**：2026-04-22（**對外同步**：`IVPN_SETTLEMENT_ADDRESS` → **`0x226f…`**；補 **`IVPNConsumed`／indexed `consumeHash`** 對帳說明；示例 `blockNumber` 改為與當輪 Settlement 部署同數量級之示意值；前端真值敘述補 **`baseSepoliaSuiteAddresses`** 與 SOP **2.2**。）  
（前次：2026-04-19 — `deployedContracts`、`ivpn-consume-test`、URL 編碼等。）
