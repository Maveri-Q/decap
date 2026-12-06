// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Script, console} from "forge-std/Script.sol";
import {DecapArena} from "../src/DecapArena.sol";

interface IPcERC20 {
    function approve(address, uint256) external returns (bool);
    function balanceOf(address) external view returns (uint256);
}

interface IPcTransistors {
    function mintPrice() external view returns (uint256);
    function protocolFee() external view returns (uint256);
    function mint(uint256 id, uint256 amount) external;
}

interface IPcCircuits {
    function TAPEOUT_FEE() external view returns (uint256);
    function tapeout(bytes calldata nl, uint32 nIn, uint32 nOut) external payable returns (uint256);
    function circuitInfo(uint256 id) external view returns (uint32, uint32, uint32, uint32);
}

/// @notice Tapes out one more hinted chip on our existing processor and posts it as a bounty on the
/// live arena. Used for crunchy7b (2026-12-06): the first crunchy7's hint 0 went out late, which
/// stops its hints for good, so we post a fresh chip with 30-minute hints.
/// Reads deployments/xlayer.json for the addresses and ../secrets/mainnet/<CHIP>.json for the chip.
///
/// Rehearse on a fork first, then (Maverick signs):
///   forge script script/PostCrunchy.s.sol --rpc-url xlayer --sender <deployer> --account decap-deployer --broadcast --slow
contract PostCrunchy is Script {
    IPcERC20 constant BEM = IPcERC20(0x60e62Efa9405d6873C5deaBD4E6CC91c25363952);

    // Storage instead of locals, to avoid "stack too deep".
    string name;
    uint256 prize;
    uint32 interval;
    uint64 deadline;
    DecapArena arena;
    IPcCircuits circuits;
    IPcTransistors transistors;
    string json;
    uint256 gates;
    uint256 circuitId;
    uint256 bountyId;

    function run() external {
        require(block.chainid == 196, "X Layer mainnet (or a fork of it) only");
        name = vm.envOr("CHIP", string("crunchy7b"));
        prize = vm.envOr("PRIZE_WEI", uint256(0.02 ether));
        interval = uint32(vm.envOr("HINT_INTERVAL", uint256(30 minutes)));
        deadline = uint64(block.timestamp + vm.envOr("DEADLINE_DAYS", uint256(14)) * 1 days);

        string memory dep = vm.readFile("deployments/xlayer.json");
        arena = DecapArena(payable(vm.parseJsonAddress(dep, ".arena")));
        circuits = IPcCircuits(vm.parseJsonAddress(dep, ".processor"));
        transistors = IPcTransistors(vm.parseJsonAddress(dep, ".transistors"));
        json = vm.readFile(string.concat("../secrets/mainnet/", name, ".json"));
        gates = vm.parseJsonUint(json, ".gateCount");

        uint256 mintCost = gates * transistors.mintPrice() + transistors.protocolFee();
        uint256 fee = circuits.TAPEOUT_FEE();
        console.log("Chip:", name);
        console.log("BEM needed (8 dp), have:", mintCost, BEM.balanceOf(msg.sender));
        console.log("OKB needed (wei), have:", fee + prize, msg.sender.balance);
        require(BEM.balanceOf(msg.sender) >= mintCost, "not enough BEM");
        require(msg.sender.balance >= fee + prize + 0.002 ether, "not enough OKB (fee + prize + gas)");

        vm.startBroadcast();
        BEM.approve(address(transistors), mintCost);
        transistors.mint(0, gates);
        _tapeout(fee);
        _post();
        vm.stopBroadcast();
        _write();
    }

    function _tapeout(uint256 fee) internal {
        uint256 nIn = vm.parseJsonUint(json, ".nIn");
        uint256 nOut = vm.parseJsonUint(json, ".nOut");
        circuitId = circuits.tapeout{value: fee}(vm.parseJsonBytes(json, ".netlist"), uint32(nIn), uint32(nOut));
        (uint32 ni, uint32 no,, uint32 g) = circuits.circuitInfo(circuitId);
        require(ni == nIn && no == nOut && g == gates, "chip on-chain does not match");
    }

    function _post() internal {
        uint256[] memory bits = vm.parseJsonUintArray(json, ".solutionBits");
        bytes32[] memory salts = vm.parseJsonBytes32Array(json, ".hintSalts");
        require(salts.length == bits.length && bits.length > 0, "hint salts missing");
        DecapArena.BountyParams memory p;
        p.processor = address(circuits);
        p.circuitId = circuitId;
        p.mode = DecapArena.Mode.OUTPUT_ONE;
        p.deadline = deadline;
        p.evalGasCap = 30_000_000;
        p.season = 1;
        p.seedCommitment = vm.parseJsonBytes32(json, ".seedCommitment");
        p.hintCommits = new bytes32[](bits.length);
        for (uint256 i; i < bits.length; ++i) {
            p.hintCommits[i] = keccak256(abi.encode(address(circuits), circuitId, i, bits[i], salts[i]));
        }
        p.hintInterval = interval;
        bountyId = arena.createBounty{value: prize}(p);
    }

    function _write() internal {
        console.log("Circuit id:", circuitId);
        console.log("Bounty id:", bountyId);
        string memory k = "post";
        vm.serializeString(k, "chip", name);
        vm.serializeAddress(k, "arena", address(arena));
        vm.serializeUint(k, "circuitId", circuitId);
        vm.serializeUint(k, "gates", gates);
        vm.serializeUint(k, "hintInterval", interval);
        vm.serializeUint(k, "deadline", deadline);
        vm.serializeUint(k, "prizeWei", prize);
        string memory out = vm.serializeUint(k, "bountyId", bountyId);
        vm.writeJson(out, vm.envOr("DEPLOY_OUT", string.concat("deployments/xlayer-", name, ".json")));
    }
}
