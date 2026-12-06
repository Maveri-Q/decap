// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test, console} from "forge-std/Test.sol";
import {DecapArena} from "../src/DecapArena.sol";
import {ITapeOutFactory} from "../src/interfaces/ITapeOut.sol";

interface IFactoryFull {
    function deployFee() external view returns (uint256);
    function isCPU(address) external view returns (bool);
    function createCPU(string calldata, string calldata, string calldata, uint256, uint256)
        external
        returns (address transistors, address circuits);
}

interface IERC20Min {
    function approve(address, uint256) external returns (bool);
    function balanceOf(address) external view returns (uint256);
}

interface ITransistors {
    function mintPrice() external view returns (uint256);
    function protocolFee() external view returns (uint256);
    function mint(uint256 id, uint256 amount) external;
    function balanceOf(address, uint256) external view returns (uint256);
}

interface ICircuits {
    function TAPEOUT_FEE() external view returns (uint256);
    function tapeout(bytes calldata nl, uint32 nIn, uint32 nOut) external payable returns (uint256);
    function eval(uint256 id, bytes calldata inputs) external view returns (bytes memory);
    function circuitInfo(uint256 id) external view returns (uint32, uint32, uint32, uint32);
    function ownerOf(uint256 id) external view returns (address);
    function approve(address to, uint256 id) external;
    function transferFrom(address from, address to, uint256 id) external;
}

/// Runs DecapArena against the real TapeOut contracts on an X Layer mainnet fork.
/// Nothing is broadcast. Run with: DECAP_FORK=1 forge test --match-contract XLayerFork -vv
contract XLayerForkTest is Test {
    IFactoryFull constant FACTORY = IFactoryFull(0x1f09DAeFA827f02CBb40967cc91b259763760761);
    IERC20Min constant BEM = IERC20Min(0x60e62Efa9405d6873C5deaBD4E6CC91c25363952);
    address constant CEREBR = 0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF;

    DecapArena arena;
    ITransistors transistors;
    ICircuits circuits;
    address defender = makeAddr("defender");
    address solver = makeAddr("solver");
    address feeTo = makeAddr("feeTo");
    bool offline;

    function setUp() public {
        if (!vm.envOr("DECAP_FORK", false)) {
            offline = true;
            return;
        }
        vm.createSelectFork("xlayer");
        vm.deal(defender, 10 ether);
        vm.deal(solver, 1 ether);
        arena = new DecapArena(ITapeOutFactory(address(FACTORY)), 500, feeTo, address(0));

        // Create our own processor through the (upgraded) factory, exactly as we will on mainnet.
        // Since the factory upgrade, createCPU is non-payable and charges deployFee in BEM (an ERC-20),
        // pulled with transferFrom. On the fork we mint test BEM with deal(); on mainnet we must buy it.
        uint256 deployFee = FACTORY.deployFee();
        deal(address(BEM), defender, deployFee);
        vm.startPrank(defender);
        BEM.approve(address(FACTORY), deployFee);
        (address t, address c) = FACTORY.createCPU("DECAP test", "DCPT", "fork test", 1_000_000, 0);
        vm.stopPrank();
        assertEq(BEM.balanceOf(defender), 0, "deploy fee paid in BEM");
        transistors = ITransistors(t);
        circuits = ICircuits(c);
        assertTrue(FACTORY.isCPU(c), "registered by the real factory");
        console.log("deployFee (BEM units, 8 decimals)", deployFee);
    }

    function _tapeout(string memory name) internal returns (uint256 id, bytes memory solution) {
        string memory json = vm.readFile(string.concat("test/fixtures/", name, ".json"));
        bytes memory nl = vm.parseJsonBytes(json, ".netlist");
        uint256 gates = vm.parseJsonUint(json, ".gateCount");
        uint256 nIn = vm.parseJsonUint(json, ".nIn");
        uint256 nOut = vm.parseJsonUint(json, ".nOut");
        solution = vm.parseJsonBytes(json, ".solution");

        vm.startPrank(defender);
        // mint is paid in BEM too: gates * mintPrice (0 for our processor) + protocolFee.
        uint256 cost = gates * transistors.mintPrice() + transistors.protocolFee();
        deal(address(BEM), defender, cost);
        BEM.approve(address(transistors), cost);
        transistors.mint(0, gates);
        uint256 fee = circuits.TAPEOUT_FEE();
        uint256 g0 = gasleft();
        id = circuits.tapeout{value: fee}(nl, uint32(nIn), uint32(nOut));
        console.log(string.concat(name, " tapeout gas"), g0 - gasleft());
        vm.stopPrank();
        (uint32 i, uint32 o, uint32 s, uint32 gc) = circuits.circuitInfo(id);
        assertEq(i, nIn);
        assertEq(o, nOut);
        assertEq(s, 0);
        assertEq(gc, gates, "real gate count matches our toolchain");
        assertEq(transistors.balanceOf(defender, 0), 0, "every minted NAND was burned");
    }

    function _roll(uint256 n) internal {
        vm.roll(block.number + n);
        vm.warp(block.timestamp + n);
    }

    function test_fork_realEvalMatchesOurChips() public {
        if (offline) return;
        (uint256 id, bytes memory sol) = _tapeout("crackme32");
        assertEq(circuits.eval(id, sol), hex"01", "real TapeOut eval accepts the secret");
        bytes memory wrong = vm.parseJsonBytes(vm.readFile("test/fixtures/crackme32.json"), ".wrongAnswer");
        assertEq(circuits.eval(id, wrong), hex"00");
        (uint256 cid, bytes memory key) = _tapeout("crunchy4");
        assertEq(circuits.eval(cid, key), hex"01", "real eval runs our SPECK chip");
    }

    function test_fork_crackToOwn() public {
        if (offline) return;
        (uint256 id, bytes memory sol) = _tapeout("crackme32");
        vm.prank(defender);
        circuits.approve(address(arena), id);

        DecapArena.BountyParams memory p;
        p.processor = address(circuits);
        p.circuitId = id;
        p.mode = DecapArena.Mode.OUTPUT_ONE;
        p.deadline = uint64(block.timestamp + 1 days);
        p.evalGasCap = 10_000_000;
        p.depositNft = true;
        vm.prank(defender);
        uint256 bounty = arena.createBounty{value: 0.001 ether}(p);
        assertEq(circuits.ownerOf(id), address(arena));

        vm.prank(solver);
        uint256 g0 = gasleft();
        arena.commit(bounty, keccak256(abi.encode(bounty, sol, bytes32("s"), solver)));
        console.log("commit gas", g0 - gasleft());
        _roll(2);
        vm.prank(solver);
        g0 = gasleft();
        arena.reveal(bounty, sol, "s");
        console.log("reveal gas (OUTPUT_ONE, 567-gate chip)", g0 - gasleft());
        _roll(arena.CLAIM_GRACE() + 1);
        g0 = gasleft();
        arena.finalize(bounty);
        console.log("finalize gas (with NFT handover)", g0 - gasleft());

        assertEq(circuits.ownerOf(id), solver, "solver owns the chip");
        uint256 before = solver.balance;
        vm.prank(solver);
        arena.withdraw();
        assertEq(solver.balance - before, 0.00095 ether, "prize minus 5%");
    }

    function test_fork_lockedChipAgainstRealOracle() public {
        if (offline) return;
        (uint256 oracleId,) = _tapeout("oracle");
        (uint256 lockedId, bytes memory key) = _tapeout("locked16");

        DecapArena.BountyParams memory p;
        p.processor = address(circuits);
        p.circuitId = lockedId;
        p.mode = DecapArena.Mode.MATCH_ORACLE;
        p.oracleProcessor = address(circuits);
        p.oracleId = oracleId;
        p.dataBits = 18;
        p.keyBits = 16;
        p.challenges = 16;
        p.deadline = uint64(block.timestamp + 1 days);
        p.evalGasCap = 5_000_000;
        vm.prank(defender);
        uint256 bounty = arena.createBounty{value: 0.001 ether}(p);

        vm.prank(solver);
        arena.commit(bounty, keccak256(abi.encode(bounty, key, bytes32("k"), solver)));
        _roll(2);
        vm.setBlockhash(block.number - 1, keccak256("fork-bh"));
        vm.prank(solver);
        uint256 g0 = gasleft();
        arena.reveal(bounty, key, "k");
        console.log("reveal gas (MATCH_ORACLE, 16 challenges)", g0 - gasleft());
        assertEq(arena.getBounty(bounty).winner, solver);
    }

    function test_fork_existingCircuitWithoutDeposit() public {
        if (offline) return;
        // A bounty on someone else's live circuit (Cerebr #4, XOR): no NFT deposit, input 0b01 -> 1.
        assertTrue(FACTORY.isCPU(CEREBR));
        DecapArena.BountyParams memory p;
        p.processor = CEREBR;
        p.circuitId = 4;
        p.mode = DecapArena.Mode.OUTPUT_ONE;
        p.deadline = uint64(block.timestamp + 1 days);
        p.evalGasCap = 1_000_000;
        vm.prank(defender);
        uint256 bounty = arena.createBounty{value: 0.001 ether}(p);
        bytes memory answer = hex"01";
        vm.prank(solver);
        arena.commit(bounty, keccak256(abi.encode(bounty, answer, bytes32("x"), solver)));
        _roll(2);
        vm.prank(solver);
        arena.reveal(bounty, answer, "x");
        assertEq(arena.getBounty(bounty).winner, solver);
    }

    function test_fork_testbedChipsOnRealProcessor() public {
        if (offline) return;
        (uint256 oracleId,) = _tapeout("oracle");
        string[2] memory names = ["sarlock", "antisat"];
        for (uint256 n; n < 2; ++n) {
            (uint256 id, bytes memory key) = _tapeout(names[n]);
            uint256 keyInt;
            for (uint256 i; i < key.length; ++i) keyInt |= uint256(uint8(key[i])) << (8 * i);
            // The planted key restores the oracle on sample inputs, using the real eval.
            for (uint256 j; j < 8; ++j) {
                uint256 x = uint256(keccak256(abi.encode(n, j))) & ((1 << 18) - 1);
                bytes memory lockedIn = _le(x | (keyInt << 18), (18 + key.length * 8 + 7) / 8);
                assertEq(circuits.eval(id, lockedIn), circuits.eval(oracleId, _le(x, 3)), names[n]);
            }
        }
    }

    function _le(uint256 v, uint256 nBytes) internal pure returns (bytes memory b) {
        b = new bytes(nBytes);
        for (uint256 i; i < nBytes; ++i) b[i] = bytes1(uint8(v >> (8 * i)));
    }
}
