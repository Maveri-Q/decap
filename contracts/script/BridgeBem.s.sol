// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Script, console} from "forge-std/Script.sol";

/// LayerZero OFT types (v2), as used by TapeOut's BEM bridge.
struct SendParam {
    uint32 dstEid;
    bytes32 to;
    uint256 amountLD;
    uint256 minAmountLD;
    bytes extraOptions;
    bytes composeMsg;
    bytes oftCmd;
}

struct MessagingFee {
    uint256 nativeFee;
    uint256 lzTokenFee;
}

struct MessagingReceipt {
    bytes32 guid;
    uint64 nonce;
    MessagingFee fee;
}

struct OFTLimit {
    uint256 minAmountLD;
    uint256 maxAmountLD;
}

struct OFTFeeDetail {
    int256 feeAmountLD;
    string description;
}

struct OFTReceipt {
    uint256 amountSentLD;
    uint256 amountReceivedLD;
}

interface IOFTAdapter {
    function token() external view returns (address);
    function peers(uint32 eid) external view returns (bytes32);
    function quoteOFT(SendParam calldata p)
        external
        view
        returns (OFTLimit memory, OFTFeeDetail[] memory, OFTReceipt memory);
    function quoteSend(SendParam calldata p, bool payInLzToken) external view returns (MessagingFee memory);
    function send(SendParam calldata p, MessagingFee calldata fee, address refundAddress)
        external
        payable
        returns (MessagingReceipt memory msgReceipt, OFTReceipt memory oftReceipt);
}

interface IERC20 {
    function balanceOf(address) external view returns (uint256);
    function allowance(address, address) external view returns (uint256);
    function approve(address, uint256) external returns (bool);
}

/// Moves BEM from BNB Chain to X Layer through TapeOut's own LayerZero bridge.
/// All addresses were checked on-chain on 2026-12-04 (see docs/TAPEOUT_NOTES.md).
library BemBridge {
    /// BEM on BNB Chain (8 decimals).
    IERC20 internal constant BEM_BSC = IERC20(0x5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a);
    /// TapeOut's OFT adapter on BNB Chain (owned by the TapeOut owner).
    IOFTAdapter internal constant ADAPTER = IOFTAdapter(0xa84B8D3893De6e9922f2B29bE1e1b115845F5E72);
    /// BEM on X Layer (the adapter's peer for X Layer).
    address internal constant BEM_XLAYER = 0x60e62Efa9405d6873C5deaBD4E6CC91c25363952;
    /// LayerZero endpoint id for X Layer.
    uint32 internal constant XLAYER_EID = 30274;
    /// Safety cap: DECAP needs about 0.3 BEM. Refuse anything above 2 BEM.
    uint256 internal constant MAX_AMOUNT = 2e8;

    /// Checks everything, then returns the send parameters and the fee. Sends nothing.
    function prepare(address from, uint256 amount, address to)
        internal
        view
        returns (SendParam memory p, MessagingFee memory fee)
    {
        require(amount > 0 && amount <= MAX_AMOUNT, "amount must be between 0 and 2 BEM");
        require(to != address(0), "no recipient");
        require(ADAPTER.token() == address(BEM_BSC), "adapter token changed: stop and re-check");
        require(
            ADAPTER.peers(XLAYER_EID) == bytes32(uint256(uint160(BEM_XLAYER))),
            "X Layer peer changed: stop and re-check"
        );
        require(BEM_BSC.balanceOf(from) >= amount, "not enough BEM on BNB Chain");

        p = SendParam(XLAYER_EID, bytes32(uint256(uint160(to))), amount, 0, "", "", "");
        (,, OFTReceipt memory r) = ADAPTER.quoteOFT(p);
        // Accept exactly what the bridge quotes now (amount minus its 0.5% cut), nothing less.
        p.minAmountLD = r.amountReceivedLD;
        fee = ADAPTER.quoteSend(p, false);
        require(from.balance >= fee.nativeFee, "not enough BNB for the LayerZero fee");
    }

    /// Approves the adapter for exactly `amount`, then sends. Caller must be `from`.
    function bridge(SendParam memory p, MessagingFee memory fee, address refund)
        internal
        returns (bytes32 guid, OFTReceipt memory receipt)
    {
        BEM_BSC.approve(address(ADAPTER), p.amountLD);
        MessagingReceipt memory m;
        (m, receipt) = ADAPTER.send{value: fee.nativeFee}(p, fee, refund);
        guid = m.guid;
    }
}

/// Usage (see contracts/README.md, "Get BEM"):
///   dry run:  forge script script/BridgeBem.s.sol --rpc-url bsc --sender <your address>
///   real:     add --broadcast --account <keystore name>
/// Env: BEM_AMOUNT in BEM units (8 decimals, default 30000000 = 0.3 BEM),
///      BEM_TO = X Layer recipient (default: your own address).
contract BridgeBem is Script {
    function run() external {
        require(block.chainid == 56, "run this on BNB Chain (--rpc-url bsc)");
        address from = msg.sender;
        uint256 amount = vm.envOr("BEM_AMOUNT", uint256(30_000_000));
        address to = vm.envOr("BEM_TO", from);

        (SendParam memory p, MessagingFee memory fee) = BemBridge.prepare(from, amount, to);
        console.log("From (BNB Chain):", from);
        console.log("To (X Layer):    ", to);
        console.log("BEM sent (8 dp):    ", amount);
        console.log("BEM arriving (8 dp):", p.minAmountLD);
        console.log("LayerZero fee (wei BNB):", fee.nativeFee);

        vm.startBroadcast(from);
        (bytes32 guid, OFTReceipt memory r) = BemBridge.bridge(p, fee, from);
        vm.stopBroadcast();
        console.log("Sent. Track it on https://layerzeroscan.com by the transaction hash.");
        console.logBytes32(guid);
        console.log("Arriving on X Layer (8 dp):", r.amountReceivedLD);
    }
}
