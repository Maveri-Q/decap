// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {BemBridge, SendParam, MessagingFee, OFTReceipt} from "../script/BridgeBem.s.sol";

/// Runs the BEM bridge script logic on a BNB Chain mainnet fork. Nothing is broadcast.
/// Run with: DECAP_FORK=1 forge test --match-contract BridgeBemFork -vv
contract BridgeBemForkTest is Test {
    address user = makeAddr("maverick-test");
    bool offline;

    function setUp() public {
        if (!vm.envOr("DECAP_FORK", false)) {
            offline = true;
            return;
        }
        vm.createSelectFork("bsc");
        vm.deal(user, 0.05 ether);
    }

    // Library calls revert inside this contract, so wrap them for expectRevert.
    function prepareExt(address from, uint256 amount, address to)
        external
        view
        returns (SendParam memory, MessagingFee memory)
    {
        return BemBridge.prepare(from, amount, to);
    }

    function test_fork_bridgesPointThreeBem() public {
        if (offline) return;
        deal(address(BemBridge.BEM_BSC), user, 30_000_000);
        uint256 adapterBefore = BemBridge.BEM_BSC.balanceOf(address(BemBridge.ADAPTER));

        (SendParam memory p, MessagingFee memory fee) = BemBridge.prepare(user, 30_000_000, user);
        assertEq(p.dstEid, 30274, "goes to X Layer");
        assertEq(p.minAmountLD, 29_850_000, "0.5% bridge cut");
        assertGt(fee.nativeFee, 0);
        assertLt(fee.nativeFee, 0.02 ether, "LayerZero fee is small");
        emit log_named_decimal_uint("LayerZero fee (BNB)", fee.nativeFee, 18);

        vm.startPrank(user);
        (bytes32 guid, OFTReceipt memory r) = BemBridge.bridge(p, fee, user);
        vm.stopPrank();

        assertTrue(guid != bytes32(0), "LayerZero message created");
        assertEq(r.amountReceivedLD, 29_850_000);
        assertEq(r.amountSentLD, 30_000_000);
        assertEq(BemBridge.BEM_BSC.balanceOf(user), 0, "all BEM left the wallet");
        assertEq(
            BemBridge.BEM_BSC.allowance(user, address(BemBridge.ADAPTER)), 0, "approval fully used, nothing left over"
        );
        assertGe(
            BemBridge.BEM_BSC.balanceOf(address(BemBridge.ADAPTER)),
            adapterBefore + r.amountReceivedLD,
            "BEM locked in the bridge"
        );
    }

    function test_fork_refusesTooMuch() public {
        if (offline) return;
        deal(address(BemBridge.BEM_BSC), user, 5e8);
        vm.expectRevert("amount must be between 0 and 2 BEM");
        this.prepareExt(user, 3e8, user);
    }

    function test_fork_refusesWithoutBem() public {
        if (offline) return;
        vm.expectRevert("not enough BEM on BNB Chain");
        this.prepareExt(user, 30_000_000, user);
    }

    function test_fork_refusesWithoutBnbForFee() public {
        if (offline) return;
        address broke = makeAddr("no-bnb");
        deal(address(BemBridge.BEM_BSC), broke, 30_000_000);
        vm.expectRevert("not enough BNB for the LayerZero fee");
        this.prepareExt(broke, 30_000_000, broke);
    }
}
