# SafeRun 0.23 VPN 夥伴對接手冊（文檔先行版）

> **封存說明**：本檔自 `docs/versions/` 移入 **`docs/archive/`**，為 **SafeRun 0.23** 已結案之**歷史參照**；**不再與現行程式同步維護**。**現行** VPN 待辦與文檔入口以 [`SafeRun-未完成工作清單.md`](../pending/SafeRun-未完成工作清單.md#toc-vpn-023-followup)、[`SafeRun-項目綜合文檔.md`](../SafeRun-項目綜合文檔.md)、[`docs/versions/README.md`](../versions/README.md) 為準。
>
> **對外同步補丁（2026-04-22）**：以下 **`IVPN_SETTLEMENT_ADDRESS`**、換約後 **`approve`／鏈上綁定** 與 **`IVPNConsumed` 事件** 說明，已依 **base-test** 當輪部署與營運實務修訂，供發給 VPN 對接人員；**契約流程**（`approve` → `consume(amount, providerPaymentId, consumeHash)` → 夥伴查詢 API）仍同 0.23。**權威合約位址**仍以 `deployments/baseSepoliaStackTest/*.json` 為準（與本文不一致時以產物為準）。

> **目的**：提供 VPN 夥伴可直接採用的 0.23 對接步驟與驗收清單（VPN 直接調合約）。  
> **狀態**：**SafeRun 0.23 文檔交付已完成並驗收**；VPN 服務端實作、`approve + consume` 聯調、狀態 API 上線與基金會頁 B 段串接等**不**屬 0.23 結案範圍，已列入 [`docs/pending/SafeRun-未完成工作清單.md`](../pending/SafeRun-未完成工作清單.md#toc-vpn-023-followup)（**VPN／SafeRun 後續對接**），由**後續版本**排期。  
> **環境**：僅 `base-test`（Chain ID `84532`）。  
> **與 1.0 里程碑對齊**：**1.0** 須在 **Base Sepolia** 鏈上含 **`SafeRunIVPNSettlement`** 並完成 **`SafeRunIVPNPaymentBridge.setIVPNSettlement`**（與本手冊 `approve` + `consume` 閉環一致）；對外演示與 **BD／官網試用 URL** 以 **`base-demo`** 為準（見主文檔與部署手冊「方式二」）。**本手冊「環境」一節仍以 `base-test` 為 0.23 交付敘述**（範例地址、驗收清單）；與 **base-demo** 同鏈 **84532**，僅 **Docker 棧／合約部署子目錄**不同—部署簡化與單一運維入口排 [**0.31 規劃**](../versions/SafeRun-0.31-測試版-技術方案.md)。

---

## 對接環境說明

- 對 VPN 夥伴而言，本次只需關注一個環境：`base-test`。
- 本文件所有地址、流程、驗收標準皆以 `base-test` 為準。

---

## 1. 對接邊界與責任

- SafeRun 0.23 交付：
  - `base-test` 的 IVPN consume 合約能力與調用流程。
  - 基金會白名單內可使用的 **`/[locale]/foundation/ivpn-consume-test`** 鏈上演練頁（approve／consume；地址取自 `deployedContracts`）。
  - 基金會總覽等處之 **IVPN consume 狀態** 仍依 VPN 查詢 API 契約呈現（SafeRun 不落庫；API 未上線時為占位或略過 B 段驗收）。
- SafeRun 0.23 不交付：
  - consume 寫入 API（不提供 `POST /api/entry/ivpn/consume`）。
  - consume DB 落庫流程。
- VPN 夥伴負責：
  - 實作 `GET` 查詢 API（by order / by tx）。
  - 保證查詢資料與鏈上事件可對賬。

---

## 2. 前置條件

1. 鏈與地址
   - Chain ID：`84532`（Base Sepolia）
   - `IVPN_TOKEN_ADDRESS`（base-test）：`0x2e50fC68a0666b5d044d158461fB5f4A531Da18E`
   - `IVPN_SETTLEMENT_ADDRESS`（base-test，**2026-04-22 起**）：`0x226f856D1dfaa1B095f9F724c3594E21Bb093CAf`（**舊址** `0x10Cd0DC5014ba08f40f70090c0Dfccdf31D1bd0B` 已廢止；換約後務必改址並重新 `approve`）
   - RPC：`https://sepolia.base.org`
   - Explorer：`https://sepolia.basescan.org`
2. 測試資產
   - 測試錢包需有足夠 IVPN。
3. 唯一鍵策略
   - `providerPaymentId`：VPN 側唯一訂單號（建議 UUID 或同等全局唯一格式；鏈上為 `bytes32`）。
   - `consumeHash`：單次消耗的防重放摘要（`bytes32`），須鏈上唯一；**SafeRun 基金會演練頁**（`ivpn-consume-test`）採 **`keccak256(abi.encodePacked(providerPaymentIdBytes32, user, amount))`**，其中 `providerPaymentIdBytes32`：若訂單輸入已為 **`0x` + 64 位 hex** 則直接作為 `bytes32`；否則先對 **UTF-8 字串**取 **`keccak256`** 得到 `bytes32`（與頁面實作 `stringToHex` + `keccak256` 一致）。夥伴可另約定含 `nonce` 之演算法，惟須與鏈上入參及查詢 API 可對賬；**勿**與過去成功上鏈的 `consumeHash` 重複。
4. ABI / 型別
   - IVPN decimals：`6`
   - Settlement ABI 路徑：`scaffold-eth-2/packages/hardhat/deployments/baseSepoliaStackTest/SafeRunIVPNSettlement.json`（產品 `base-test`）
   - 目前 test 合約簽名：`consume(uint256 amount, bytes32 providerPaymentId, bytes32 consumeHash)`
5. **換約／重部署 Settlement 後（SafeRun 營運＋夥伴必讀）**
   - SafeRun 須以 **Bridge owner** 完成 **`SafeRunIVPNPaymentBridge.setIVPNSettlement(新Settlement)`**（內部會同步 **`SafeRunIVPNToken.settlementContract`**）。若未綁定，使用者即使已 `approve` 新 Settlement，`consume` 仍可能在 **`burn`** 階段 **revert**（代幣僅允許「當前登記之結算合約」銷毀）。
   - 夥伴／使用者：Settlement **位址變更**後，必須對**新**結算合約位址再送一筆 **`IVPN.approve(新IVPN_SETTLEMENT_ADDRESS, amount)`**（舊約上的 allowance **不**自動沿用）。

### 2.1 地址來源基準（避免漂移）

- 對外對接地址以部署產物為唯一真值來源：
  - `scaffold-eth-2/packages/hardhat/deployments/baseSepoliaStackTest/SafeRunIVPNSettlement.json`
  - `scaffold-eth-2/packages/hardhat/deployments/baseSepoliaStackTest/SafeRunIVPNToken.json`
- 瀏覽器端（Next）另以 `scaffold-eth-2/packages/nextjs/contracts/deployedContracts.ts`（若倉庫有啟用）或 **`baseSepoliaSuiteAddresses.ts`** 等映射為準；**與 Hardhat deployments 不一致時，以 deployments JSON 為準**，並請 SafeRun 營運依 [`SafeRun-0.25-環境切換與驗證SOP.md`](../runbooks/SafeRun-0.25-環境切換與驗證SOP.md) **2.2** 同步前端 ABI／位址（`update-base-sepolia-addresses.sh --update-nextjs` **僅**替換 Settlement **address**，介面有變須另產生或合併 ABI）。
- 若文檔、`.env`、頁面顯示不一致，請先以 deployments 產物為準，再回填其餘配置與文檔。

### 2.2 SafeRun 內部維運腳本（非 VPN 必讀）

SafeRun 側：**`SafeRunIVPNSettlement` 與其餘五約**由 **`yarn deploy`**（`--tags 1.0-core`）與 **`deploy-base-sepolia-*`** 取得鏈上產物（**無**「僅部署 Settlement」封裝腳本）；**位址回填**（test：`./scripts/base-sepolia/update-base-sepolia-addresses.sh --env test`，有 `SafeRunIVPNSettlement.json` 時一併寫 Settlement；可選 **`--update-nextjs`**）、**綁定**補救與 test 地址抽查等輔助腳本位於倉庫根目錄 **`scripts/base-sepolia/`**（執行時在根目錄使用 `./scripts/base-sepolia/...`）；三環境切換為 `./scripts/env/switch-network.sh`。總覽見 [`scripts/README.md`](../../scripts/README.md)；細部見 [0.25 SOP 節 D](../runbooks/SafeRun-0.25-環境切換與驗證SOP.md)。

---

## 3. 最小對接流程（approve -> consume -> 狀態提供）

1. `approve`
   - 呼叫 `IVPN.approve(IVPN_SETTLEMENT_ADDRESS, amount)`
2. `consume`
   - 呼叫 `Settlement.consume(amount, providerPaymentId, consumeHash)`
3. `status feed`
   - 交易送出後，由 VPN 服務提供 consume 狀態資訊（`pending | confirmed | failed`），供基金會頁面顯示。

> `amount` 為 IVPN 最小單位（6 decimals）。

---

## 4. VPN 查詢 API 建議規格（供排期實作）

完整規格文件：`docs/archive/SafeRun-0.23-VPN-consume-查詢API規格.md`

建議至少提供：

1. `GET /api/vpn/consume/:providerPaymentId`
2. `GET /api/vpn/consume/by-tx/:txHash`

建議回應核心欄位：

- `providerPaymentId`
- `txHash`
- `userAddress`
- `amountIVPN`
- `consumeHash`
- `status`
- `chainId`
- `blockNumber`
- `consumedAt`

---

## 5. 最小成功案例（示例）

以下僅為對接示例；地址與參數請替換為 `base-test` 實際值。

### 5.1 approve（示意）

```bash
# 由錢包/SDK 呼叫 ERC20 approve
# IVPN.approve(IVPN_SETTLEMENT_ADDRESS, 1500000)
```

### 5.2 consume（示意）

```bash
# 由錢包/SDK 呼叫 settlement consume
# consume(1500000, "0x<providerPaymentId-bytes32>", "0x<consumeHash-bytes32>")
```

`providerPaymentId` 需先轉為 `bytes32`。若原始訂單號為字串（如 `vpn-order-20260326-0001`），請先做編碼/雜湊，再傳入合約。`consumeHash` 須每次消耗唯一，並與 VPN 側狀態／日誌一致以便對帳。

### 5.3 狀態接口（curl）

```bash
curl -sS "http://<vpn-service>/api/vpn/consume/vpn-order-20260326-0001"
```

```bash
curl -sS "http://<vpn-service>/api/vpn/consume/by-tx/0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
```

---

## 6. 常見錯誤與排查

- `allowance/balance` 不足
  - 先檢查 `approve` 是否成功、金額是否足夠。
- `consumeHash` 重複 / `ConsumeHashAlreadyUsed`
  - 鏈上已記錄該 `consumeHash`，須產生新的 `consumeHash` 再發交易；不要用同一 `consumeHash` 重送。
- `consume` **revert** 且 `approve` 已成功
  - 常見為 **IVPN `settlementContract` 尚未指向當前 Settlement**（營運未跑 `setIVPNSettlement`／初始化腳本），或 **`paused()`**、**餘額／allowance 不足**；請 SafeRun 先確認鏈上 **`settlementContract()`** 與 **`IVPN_SETTLEMENT_ADDRESS`** 一致後再請使用者重試。
- `tx pending` 久未確認
  - 不重送同一組 `(providerPaymentId, consumeHash)`，先查鏈上交易狀態；確認失敗後再決定是否以新 `consumeHash` 重試。
- 查詢結果對不上鏈上事件
  - 優先核對：`providerPaymentId`、`consumeHash`、`amountIVPN`、`userAddress`、`txHash`。
- `providerPaymentId` 格式錯誤
  - 合約入參是 `bytes32`，請確認 SDK 端有先做轉換，避免直接傳原始字串。

---

## 7. 清單化驗收步驟（Prompt 08 可交付）

### A 段（VPN API 未上線也可驗收）

- [ ] 已確認本次對接環境為 `base-test`。
- [ ] 已確認 `IVPN_SETTLEMENT_ADDRESS` 指向 test 環境**當前**部署地址（**2026-04-22 起**為 `0x226f…`，非舊址 `0x10Cd…`）。
- [ ] 已完成一筆 `approve + consume`，並保留 `txHash`。
- [ ] 已輸出 VPN 狀態資訊建議規格文檔給夥伴。
- [ ] 已完成欄位對齊表（鏈上事件 vs 基金會頁顯示欄位）。

### B 段（VPN API 上線後補驗收）

- [ ] `GET /api/vpn/consume/:providerPaymentId` 可查到該筆 consume。
- [ ] `GET /api/vpn/consume/by-tx/:txHash` 可查到同一筆 consume。
- [ ] by-order / by-tx 查詢結果一致。
- [ ] `status=confirmed` 時，`txHash`、`blockNumber`、`consumedAt` 非空。
- [ ] 基金會頁面可正確顯示 `pending | confirmed | failed`。
- [ ] 錯誤碼與 HTTP 狀態符合建議規格（至少覆蓋 400/404/429/503/504）。

---

## 8. 對接輸出物（給 VPN 團隊）

1. 本手冊（流程 + 驗收清單）
2. `docs/archive/SafeRun-0.23-VPN-consume-查詢API規格.md`（建議規格）
3. 一筆實際測試資料：
   - `providerPaymentId`
   - `txHash`
   - 預期 `amountIVPN`

---

**最後更新**：2026-04-22（**對外同步**：`IVPN_SETTLEMENT_ADDRESS` 改為 **`0x226f…`**；補 **換約後 Bridge／Token 綁定**、**須重新 approve**、**consume revert 排查**；前端真值敘述補 **`baseSepoliaSuiteAddresses`** 與 SOP **2.2**／`--update-nextjs` 僅換 address 之提醒。）  
（前次：2026-04-19 — `consumeHash` 演算法、`/api/vpn`、`deployedContracts` 說明等。）
