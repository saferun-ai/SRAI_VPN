// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { Ownable } from "@openzeppelin/contracts/access/Ownable.sol";
import { ReentrancyGuard } from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "./SafeRunIVPNToken.sol";

/**
 * SafeRun IVPN 統一結算合約（0.10）
 * - 作為唯一的 IVPN 消費收款方地址
 * - 接收 IVPN 後立即銷毀，使總供應量減少
 * - 發出 IVPNConsumed 事件，供 VPN 服務透過 RPC 驗證與審計
 * - 標準路徑：用戶須先 approve 本合約，再調用 consume(amount, providerPaymentId, consumeHash)
 */
contract SafeRunIVPNSettlement is Ownable, ReentrancyGuard {
    SafeRunIVPNToken public immutable ivpnToken;

    bool private _paused;

    /// 用戶消費 IVPN 事件（0.23）
    /// @param user 實際被扣款的用戶地址
    /// @param amount 本次消費的 IVPN 數量（最小單位，6 位小數）
    /// @param providerPaymentId VPN 服務生成的訂單／支付編號，鏈上與 off-chain 對應
    event IVPNConsumed(
        address indexed user,
        uint256 amount,
        bytes32 indexed providerPaymentId,
        bytes32 indexed consumeHash
    );

    event PausedChanged(bool paused);

    error InvalidAmount();
    error ContractPaused();
    error InvalidIvpnToken();
    error TransferFromFailed();
    error ConsumeHashAlreadyUsed();

    mapping(bytes32 => bool) public usedConsumeHashes;

    modifier whenNotPaused() {
        if (_paused) revert ContractPaused();
        _;
    }

    /// @param _ivpnToken IVPN 代幣合約地址
    /// @param initialOwner SafeRun 管理地址（可調參、暫停）
    constructor(address _ivpnToken, address initialOwner) Ownable(initialOwner) {
        if (_ivpnToken == address(0)) revert InvalidIvpnToken();
        ivpnToken = SafeRunIVPNToken(_ivpnToken);
    }

    /// 消費 IVPN：從調用者轉入本合約並立即銷毀
    /// @param amount 消費數量（最小單位，6 位小數）
    /// @param providerPaymentId VPN 服務生成的訂單編號，須與 off-chain 一致
    /// @param consumeHash 防重放摘要（建議由 providerPaymentId + user + amount + nonce 計算）
    /// @notice 調用前用戶須對本合約執行 ivpnToken.approve(address(this), amount)
    function consume(uint256 amount, bytes32 providerPaymentId, bytes32 consumeHash)
        external
        whenNotPaused
        nonReentrant
    {
        if (amount == 0) revert InvalidAmount();
        if (usedConsumeHashes[consumeHash]) revert ConsumeHashAlreadyUsed();

        address user = msg.sender;

        // 從用戶轉入本合約
        if (!ivpnToken.transferFrom(user, address(this), amount)) revert TransferFromFailed();
        usedConsumeHashes[consumeHash] = true;

        // 銷毀本合約餘額（僅結算合約可調用 ivpnToken.burn）
        ivpnToken.burn(amount);

        emit IVPNConsumed(user, amount, providerPaymentId, consumeHash);
    }

    /// 暫停／恢復消費（僅 Owner）
    function setPaused(bool isPaused) external onlyOwner {
        _paused = isPaused;
        emit PausedChanged(isPaused);
    }

    function paused() external view returns (bool) {
        return _paused;
    }
}
