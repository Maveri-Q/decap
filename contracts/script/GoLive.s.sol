// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Script, console} from "forge-std/Script.sol";
import {DecapArena} from "../src/DecapArena.sol";
import {ITapeOutFactory} from "../src/interfaces/ITapeOut.sol";

interface IGoFactory {
    function deployFee() external view returns (uint256);
    function isCPU(address) external view returns (bool);
    /// name, symbol, description, supply cap (NAND + LATCH), mint price per transistor (BEM units)
    function createCPU(string calldata, string calldata, string calldata, uint256, uint256)
        external
        returns (address transistors, address circuits);
}

interface IGoERC20 {
    function approve(address, uint256) external returns (bool);
    function balanceOf(address) external view returns (uint256);
}

interface IGoTransistors {
    function mintPrice() external view returns (uint256);
    function protocolFee() external view returns (uint256);
    function mint(uint256 id, uint256 amount) external;
}

interface IGoCircuits {
    function TAPEOUT_FEE() external view returns (uint256);
    function tapeout(bytes calldata nl, uint32 nIn, uint32 nOut) external payable returns (uint256);
    function circuitInfo(uint256 id) external view returns (uint32, uint32, uint32, uint32);
    function approve(address to, uint256 id) external;
}

/// @notice Go-live for DECAP on X Layer mainnet, in one run:
///   1. create our TapeOut processor (pays 0.1 BEM),
///   2. mint and tape out the 7 chips from secrets/mainnet (0.01 BEM + 0.0013 OKB each),
///   3. deploy DecapArena (5% fee to the deployer, deployer is the attestor),
///   4. post 6 bounties with OKB prizes (crackme32 also holds its chip NFT; crunchy7 has hint release).
/// Chips come from `npx tsx scripts/mainnet-chips.ts` (in chips/). Secrets never go on-chain:
/// only netlists, seed commitments and hint commitments do.
///
/// Rehearse first on a fork (sends nothing real):
///   anvil --fork-url https://rpc.xlayer.tech --auto-impersonate --port 8700
///   DEPLOY_OUT=deployments/fork-rehearsal.json forge script script/GoLive.s.sol --rpc-url http://127.0.0.1:8700 \
///     --sender <deployer> --unlocked --broadcast --slow
/// Real run (Maverick signs):
///   forge script script/GoLive.s.sol --rpc-url xlayer --sender <deployer> --account decap-deployer --broadcast --slow
contract GoLive is Script {
    IGoFactory constant FACTORY = IGoFactory(0x1f09DAeFA827f02CBb40967cc91b259763760761);
    IGoERC20 constant BEM = IGoERC20(0x60e62Efa9405d6873C5deaBD4E6CC91c25363952);
    uint16 constant FEE_BPS = 500;
    uint256 constant N_CHIPS = 7;
    uint256 constant N_BOUNTIES = 6;

    struct Chip {
        string name;
        bytes netlist;
        uint256 nIn;
        uint256 nOut;
        uint256 gates;
        uint256 answerBits;
        bytes32 seedCommitment;
        uint256 id;
    }

    IGoCircuits circuits;
    IGoTransistors transistors;
    DecapArena arena;
    Chip[N_CHIPS] chips;
    uint256[N_BOUNTIES] bountyIds;
    string[N_BOUNTIES] bountyNames;
    address me;
    uint256 prize;
    uint256 deadline;
    uint32 hintInterval;

    function _load(uint256 i, string memory name) internal {
        string memory json = vm.readFile(string.concat("../secrets/mainnet/", name, ".json"));
        chips[i] = Chip({
            name: name,
            netlist: vm.parseJsonBytes(json, ".netlist"),
            nIn: vm.parseJsonUint(json, ".nIn"),
            nOut: vm.parseJsonUint(json, ".nOut"),
            gates: vm.parseJsonUint(json, ".gateCount"),
            answerBits: vm.parseJsonUint(json, ".answerBits"),
            seedCommitment: vm.parseJsonBytes32(json, ".seedCommitment"),
            id: 0
        });
    }

    function run() external {
        require(block.chainid == 196, "X Layer mainnet (or a fork of it) only");
        me = msg.sender;
        prize = vm.envOr("PRIZE_WEI", uint256(0.02 ether));
        deadline = block.timestamp + vm.envOr("DEADLINE_DAYS", uint256(14)) * 1 days;
        hintInterval = uint32(vm.envOr("HINT_INTERVAL", uint256(4 hours)));

        string[N_CHIPS] memory names = ["oracle", "crackme12", "crackme32", "locked16", "sarlock", "antisat", "crunchy7"];
        uint256 totalGates;
        for (uint256 i; i < N_CHIPS; ++i) {
            _load(i, names[i]);
            totalGates += chips[i].gates;
        }

        // ---- budget check before sending anything
        uint256 deployFee = FACTORY.deployFee();
        uint256 bemNeeded = deployFee + N_CHIPS * 1_000_000; // protocol fee per mint for new CPUs (checked again below)
        uint256 okbNeeded = N_CHIPS * 0.0013 ether + N_BOUNTIES * prize;
        console.log("Deployer:", me);
        console.log("BEM needed (8 dp), have:", bemNeeded, BEM.balanceOf(me));
        console.log("OKB needed for fees + prizes (wei), have:", okbNeeded, me.balance);
        require(BEM.balanceOf(me) >= bemNeeded, "not enough BEM");
        require(me.balance >= okbNeeded + 0.01 ether, "not enough OKB (fees + prizes + 0.01 for gas)");

        vm.startBroadcast(me);

        _go(deployFee, totalGates);
        _write(vm.envOr("DEPLOY_OUT", string("deployments/xlayer.json")));
    }

    function _go(uint256 deployFee, uint256 totalGates) internal {
        // 1. Our processor
        BEM.approve(address(FACTORY), deployFee);
        (address t, address c) = FACTORY.createCPU(
            "DECAP", "DECAP", "DECAP arena: locked chips posted as bounties. Break the chip, win the chip.", 1_000_000, 0
        );
        transistors = IGoTransistors(t);
        circuits = IGoCircuits(c);
        require(FACTORY.isCPU(c), "processor not registered");
        uint256 mintCost = totalGates * transistors.mintPrice() + N_CHIPS * transistors.protocolFee();
        require(mintCost <= BEM.balanceOf(me), "not enough BEM for mints");
        BEM.approve(t, mintCost);

        // 2. Tape out every chip
        uint256 tf = circuits.TAPEOUT_FEE();
        for (uint256 i; i < N_CHIPS; ++i) {
            Chip storage ch = chips[i];
            transistors.mint(0, ch.gates);
            ch.id = circuits.tapeout{value: tf}(ch.netlist, uint32(ch.nIn), uint32(ch.nOut));
            (uint32 ni, uint32 no,, uint32 g) = circuits.circuitInfo(ch.id);
            require(ni == ch.nIn && no == ch.nOut && g == ch.gates, "chip on-chain does not match");
        }

        // 3. The arena
        arena = new DecapArena(ITapeOutFactory(address(FACTORY)), FEE_BPS, me, me);

        _bounties();
        vm.stopBroadcast();
    }

    function _bounties() internal {
        // 4. Bounties
        // crackme12: small, solvable in a browser. For people.
        _bounty(0, chips[1], DecapArena.Mode.OUTPUT_ONE, 5_000_000, false, 0);
        // crackme32: crack-to-own, the chip NFT goes to the winner.
        circuits.approve(address(arena), chips[2].id);
        _bounty(1, chips[2], DecapArena.Mode.OUTPUT_ONE, 5_000_000, true, 0);
        // Testbed: RLL, SARLock, Anti-SAT against the public unlocked ALU.
        _bounty(2, chips[3], DecapArena.Mode.MATCH_ORACLE, 5_000_000, false, 0);
        _bounty(3, chips[4], DecapArena.Mode.MATCH_ORACLE, 5_000_000, false, 0);
        _bounty(4, chips[5], DecapArena.Mode.MATCH_ORACLE, 5_000_000, false, 0);
        // crunchy7 (7-round SPECK): one answer bit given away every HINT_INTERVAL. Strength score.
        _bounty(5, chips[6], DecapArena.Mode.OUTPUT_ONE, 30_000_000, false, hintInterval);
    }

    function _bounty(
        uint256 slot,
        Chip storage ch,
        DecapArena.Mode mode,
        uint32 gasCap,
        bool nft,
        uint32 interval
    ) internal {
        DecapArena.BountyParams memory p;
        p.processor = address(circuits);
        p.circuitId = ch.id;
        p.mode = mode;
        p.deadline = uint64(deadline);
        p.evalGasCap = gasCap;
        p.depositNft = nft;
        p.season = 1;
        p.seedCommitment = ch.seedCommitment;
        if (mode == DecapArena.Mode.MATCH_ORACLE) {
            p.oracleProcessor = address(circuits);
            p.oracleId = chips[0].id;
            p.dataBits = 18;
            p.keyBits = uint16(ch.answerBits);
            p.challenges = 16;
        }
        if (interval > 0) {
            string memory json = vm.readFile(string.concat("../secrets/mainnet/", ch.name, ".json"));
            uint256[] memory bits = vm.parseJsonUintArray(json, ".solutionBits");
            bytes32[] memory salts = vm.parseJsonBytes32Array(json, ".hintSalts");
            require(salts.length == bits.length, "hint salts missing");
            p.hintCommits = new bytes32[](bits.length);
            for (uint256 i; i < bits.length; ++i) {
                p.hintCommits[i] = keccak256(abi.encode(address(circuits), ch.id, i, bits[i], salts[i]));
            }
            p.hintInterval = interval;
        }
        bountyIds[slot] = arena.createBounty{value: prize}(p);
        bountyNames[slot] = ch.name;
    }

    function _write(string memory out) internal {
        string memory chipsJson = "chips";
        string memory c;
        for (uint256 i; i < N_CHIPS; ++i) {
            string memory k = string.concat("chip", vm.toString(i));
            vm.serializeString(k, "name", chips[i].name);
            vm.serializeUint(k, "circuitId", chips[i].id);
            vm.serializeUint(k, "gates", chips[i].gates);
            vm.serializeBytes32(k, "seedCommitment", chips[i].seedCommitment);
            c = vm.serializeString(chipsJson, chips[i].name, vm.serializeUint(k, "answerBits", chips[i].answerBits));
        }
        string memory bJson = "bounties";
        string memory b;
        for (uint256 i; i < N_BOUNTIES; ++i) {
            b = vm.serializeUint(bJson, bountyNames[i], bountyIds[i]);
        }
        string memory root = "root";
        vm.serializeUint(root, "chainId", block.chainid);
        vm.serializeAddress(root, "deployer", me);
        vm.serializeAddress(root, "factory", address(FACTORY));
        vm.serializeAddress(root, "processor", address(circuits));
        vm.serializeAddress(root, "transistors", address(transistors));
        vm.serializeAddress(root, "arena", address(arena));
        vm.serializeUint(root, "feeBps", FEE_BPS);
        vm.serializeUint(root, "prizeWei", prize);
        vm.serializeUint(root, "deadline", deadline);
        vm.serializeUint(root, "hintInterval", hintInterval);
        vm.serializeString(root, "chips", c);
        string memory all = vm.serializeString(root, "bounties", b);
        vm.writeJson(all, out);
        console.log("Arena:", address(arena));
        console.log("Processor:", address(circuits));
        console.log("Wrote", out);
    }
}
