// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {DecapArena} from "../src/DecapArena.sol";
import {ITapeOutFactory} from "../src/interfaces/ITapeOut.sol";
import {MockFactory, MockProcessor} from "./mocks/MockTapeOut.sol";

/// Reenters withdraw() from its receive hook.
contract GreedyWinner {
    DecapArena public arena;
    uint256 public reentered;

    constructor(DecapArena a) {
        arena = a;
    }

    function doCommit(uint256 id, bytes32 h) external {
        arena.commit(id, h);
    }

    function doReveal(uint256 id, bytes calldata answer, bytes32 salt) external {
        arena.reveal(id, answer, salt);
    }

    function doWithdraw() external {
        arena.withdraw();
    }

    receive() external payable {
        reentered++;
        arena.withdraw(); // must fail: nonReentrant
    }
}

contract DecapArenaTest is Test {
    DecapArena arena;
    MockFactory factory;
    MockProcessor cpu;

    address defender = makeAddr("defender");
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");
    address feeTo = makeAddr("feeTo");
    address attestor = makeAddr("attestor");

    uint256 crackme32;
    uint256 crackme8;
    uint256 oracleId;
    uint256 locked16;
    uint256 crunchy4;

    bytes sol32;
    bytes wrong32;
    bytes sol8;
    bytes keyLocked;
    bytes sol64;

    uint256 constant PRIZE = 1 ether;
    uint16 constant FEE_BPS = 500;

    function setUp() public {
        factory = new MockFactory();
        cpu = new MockProcessor();
        factory.register(address(cpu), true);
        arena = new DecapArena(ITapeOutFactory(address(factory)), FEE_BPS, feeTo, attestor);
        vm.deal(defender, 100 ether);
        vm.deal(alice, 1 ether);
        vm.deal(bob, 1 ether);

        vm.startPrank(defender);
        (crackme32, sol32, wrong32) = _tapeout("crackme32");
        (crackme8, sol8,) = _tapeout("crackme8");
        (oracleId,,) = _tapeout("oracle");
        (locked16, keyLocked,) = _tapeout("locked16");
        (crunchy4, sol64,) = _tapeout("crunchy4");
        cpu.setApprovalForAll(address(arena), true);
        vm.stopPrank();
    }

    // ------------------------------------------------------------------ helpers

    function _tapeout(string memory name) internal returns (uint256 id, bytes memory solution, bytes memory wrong) {
        string memory json = vm.readFile(string.concat("test/fixtures/", name, ".json"));
        bytes memory nl = vm.parseJsonBytes(json, ".netlist");
        uint256 nIn = vm.parseJsonUint(json, ".nIn");
        uint256 nOut = vm.parseJsonUint(json, ".nOut");
        id = cpu.tapeout(nl, uint32(nIn), uint32(nOut));
        solution = vm.parseJsonBytes(json, ".solution");
        wrong = vm.parseJsonBytes(json, ".wrongAnswer");
    }

    function _params(uint256 circuitId) internal view returns (DecapArena.BountyParams memory p) {
        p.processor = address(cpu);
        p.circuitId = circuitId;
        p.mode = DecapArena.Mode.OUTPUT_ONE;
        p.deadline = uint64(block.timestamp + 7 days);
        p.evalGasCap = 30_000_000;
        p.season = 1;
        p.seedCommitment = keccak256("seed");
    }

    function _create(DecapArena.BountyParams memory p) internal returns (uint256) {
        vm.prank(defender);
        return arena.createBounty{value: PRIZE}(p);
    }

    function _hash(uint256 id, bytes memory answer, bytes32 salt, address who) internal pure returns (bytes32) {
        return keccak256(abi.encode(id, answer, salt, who));
    }

    function _commit(address who, uint256 id, bytes memory answer, bytes32 salt) internal returns (uint64 blockNo) {
        vm.prank(who);
        arena.commit(id, _hash(id, answer, salt, who));
        blockNo = uint64(block.number);
    }

    /// Advances blocks (1 s each, like X Layer) and gives every passed block a deterministic hash,
    /// which the MATCH_ORACLE challenge seed reads.
    function _next(uint256 blocks) internal {
        uint256 from = block.number;
        vm.roll(from + blocks);
        vm.warp(block.timestamp + blocks);
        for (uint256 b = from; b < from + blocks; ++b) vm.setBlockhash(b, keccak256(abi.encode("bh", b)));
    }

    function _reveal(address who, uint256 id, bytes memory answer, bytes32 salt) internal {
        vm.prank(who);
        arena.reveal(id, answer, salt);
    }

    function _crack(address who, uint256 id, bytes memory answer) internal {
        _commit(who, id, answer, "salt");
        _next(2);
        _reveal(who, id, answer, "salt");
        _next(arena.CLAIM_GRACE() + 1);
        arena.finalize(id);
    }

    // ------------------------------------------------------------------ mock sanity

    function test_mockRunsRealChips() public view {
        assertEq(cpu.eval(crackme32, sol32), hex"01");
        assertEq(cpu.eval(crackme32, wrong32), hex"00");
        assertEq(cpu.eval(crunchy4, sol64), hex"01");
        (uint32 nIn,,, uint32 gates) = cpu.circuitInfo(crackme32);
        assertEq(nIn, 32);
        assertGt(gates, 500);
    }

    // ------------------------------------------------------------------ happy path

    function test_crackOutputOne_paysAndHandsOverChip() public {
        DecapArena.BountyParams memory p = _params(crackme32);
        p.depositNft = true;
        uint256 id = _create(p);
        assertEq(cpu.ownerOf(crackme32), address(arena));
        uint256 activation = block.number;

        _next(5);
        uint64 commitBlock = _commit(alice, id, sol32, "s1");
        _next(2);
        _reveal(alice, id, sol32, "s1");
        assertEq(uint8(arena.getBounty(id).status), uint8(DecapArena.Status.PENDING));

        vm.expectRevert(DecapArena.NotYet.selector);
        arena.finalize(id);
        _next(arena.CLAIM_GRACE() + 1);
        arena.finalize(id);

        uint256 fee = (PRIZE * FEE_BPS) / 10_000;
        assertEq(arena.balances(alice), PRIZE - fee);
        assertEq(arena.balances(feeTo), fee);
        assertEq(cpu.ownerOf(crackme32), alice, "chip handed over");
        assertEq(arena.wins(alice), 1);

        DecapArena.Record memory r = arena.getRecord(id);
        assertTrue(r.cracked);
        assertEq(r.winner, alice);
        assertEq(r.blocksToSolve, commitBlock - activation);
        assertEq(r.commits, 1);
        assertEq(r.hiddenBits, 32);
        assertEq(arena.certificationOf(address(cpu), crackme32).bountyId, id);
        (uint32 posted, uint32 cracked,) = arena.defenderStats(defender);
        assertEq(posted, 1);
        assertEq(cracked, 1);

        uint256 before = alice.balance;
        vm.prank(alice);
        arena.withdraw();
        assertEq(alice.balance, before + PRIZE - fee);
        vm.prank(alice);
        vm.expectRevert(DecapArena.NothingToWithdraw.selector);
        arena.withdraw();
    }

    function test_crunchyChipCanBeCracked() public {
        DecapArena.BountyParams memory p = _params(crunchy4);
        uint256 id = _create(p);
        _crack(bob, id, sol64);
        assertEq(arena.getRecord(id).winner, bob);
    }

    // ------------------------------------------------------------------ wrong answers and encodings

    function test_wrongAnswerIsRecordedAndUsesTheCommit() public {
        uint256 id = _create(_params(crackme32));
        _commit(alice, id, wrong32, "s");
        _next(2);
        _reveal(alice, id, wrong32, "s");
        DecapArena.Bounty memory b = arena.getBounty(id);
        assertEq(uint8(b.status), uint8(DecapArena.Status.OPEN));
        assertEq(b.wrongReveals, 1);
        (bytes32 h,,,) = arena.commits(id, alice);
        assertEq(h, bytes32(0));
        vm.expectRevert(DecapArena.NoCommit.selector);
        _reveal(alice, id, wrong32, "s");
    }

    function test_nonCanonicalAnswersAreWrong() public {
        uint256 id = _create(_params(crackme32));
        bytes memory longer = bytes.concat(sol32, hex"00"); // extra byte: eval would read it as the same input
        _commit(alice, id, longer, "s");
        _next(2);
        _reveal(alice, id, longer, "s");
        assertEq(arena.getBounty(id).wrongReveals, 1);
    }

    function test_paddingBitsMustBeZero() public {
        // A 12-bit chip: the answer is 2 bytes and the top 4 bits must be zero. eval itself
        // ignores them (TAP-02 §5), so without this rule one answer would have 16 encodings.
        vm.prank(defender);
        (uint256 c12, bytes memory sol12,) = _tapeout("crackme12");
        bytes memory padded = abi.encodePacked(sol12[0], bytes1(uint8(sol12[1]) | 0xf0));
        assertEq(cpu.eval(c12, padded), hex"01", "eval accepts it");
        uint256 id = _create(_params(c12));
        _commit(alice, id, padded, "s");
        _next(2);
        _reveal(alice, id, padded, "s");
        assertEq(arena.getBounty(id).wrongReveals, 1, "arena rejects it");
        _commit(alice, id, sol12, "t");
        _next(2);
        _reveal(alice, id, sol12, "t");
        assertEq(arena.getBounty(id).winner, alice);
    }

    function test_shortKeyIsWrong() public {
        uint256 id = _create(_lockedParams());
        bytes memory shortKey = hex"00";
        _commit(alice, id, shortKey, "s");
        _next(2);
        _reveal(alice, id, shortKey, "s");
        assertEq(arena.getBounty(id).wrongReveals, 1);
    }

    // ------------------------------------------------------------------ front-running and ordering

    function test_cannotStealARevealInTheMempool() public {
        uint256 id = _create(_params(crackme32));
        _commit(alice, id, sol32, "secret-salt");
        _next(2);
        // Bob sees Alice's reveal (answer + salt). Using her commit hash fails: it binds msg.sender.
        vm.prank(bob);
        arena.commit(id, _hash(id, sol32, "secret-salt", alice));
        _next(2);
        vm.expectRevert(DecapArena.BadReveal.selector);
        _reveal(bob, id, sol32, "secret-salt");
        // Bob commits the copied answer himself: too late, Alice's earlier commit wins.
        _commit(bob, id, sol32, "bob");
        _reveal(alice, id, sol32, "secret-salt");
        _next(2);
        vm.expectRevert(DecapArena.NotEarlier.selector);
        _reveal(bob, id, sol32, "bob");
        _next(arena.CLAIM_GRACE());
        arena.finalize(id);
        assertEq(arena.getRecord(id).winner, alice);
    }

    function test_earliestCommitWinsEvenIfItRevealsSecond() public {
        uint256 id = _create(_params(crackme32));
        _commit(alice, id, sol32, "a");
        _next(1);
        _commit(bob, id, sol32, "b");
        _next(2);
        _reveal(bob, id, sol32, "b"); // Bob reveals first
        assertEq(arena.getBounty(id).winner, bob);
        _reveal(alice, id, sol32, "a"); // Alice committed earlier, still inside the grace period
        assertEq(arena.getBounty(id).winner, alice);
        _next(arena.CLAIM_GRACE() + 1);
        arena.finalize(id);
        assertEq(arena.getRecord(id).winner, alice);
        assertEq(arena.balances(bob), 0);
    }

    function test_sameBlockTieGoesToFirstCommitTx() public {
        uint256 id = _create(_params(crackme32));
        vm.prank(alice);
        arena.commit(id, _hash(id, sol32, "a", alice));
        vm.prank(bob);
        arena.commit(id, _hash(id, sol32, "b", bob));
        _next(2);
        _reveal(bob, id, sol32, "b");
        _reveal(alice, id, sol32, "a");
        assertEq(arena.getBounty(id).winner, alice);
    }

    function test_noNewCommitsWhilePending() public {
        uint256 id = _create(_params(crackme32));
        _commit(alice, id, sol32, "a");
        _next(2);
        _reveal(alice, id, sol32, "a");
        vm.prank(bob);
        vm.expectRevert(DecapArena.WrongStatus.selector);
        arena.commit(id, keccak256("x"));
    }

    // ------------------------------------------------------------------ timing windows

    function test_revealWindow() public {
        uint256 id = _create(_params(crackme32));
        _commit(alice, id, sol32, "a");
        _next(1);
        vm.expectRevert(DecapArena.RevealWindow.selector);
        _reveal(alice, id, sol32, "a");
        _next(arena.REVEAL_WINDOW());
        vm.expectRevert(DecapArena.RevealWindow.selector);
        _reveal(alice, id, sol32, "a");
    }

    function test_noRevealAfterClaimGraceAndNoDoubleFinalize() public {
        uint256 id = _create(_params(crackme32));
        _commit(alice, id, sol32, "a");
        _commit(bob, id, sol32, "b");
        _next(2);
        _reveal(bob, id, sol32, "b");
        _next(arena.CLAIM_GRACE() + 1);
        vm.expectRevert(DecapArena.WrongStatus.selector);
        _reveal(alice, id, sol32, "a");
        arena.finalize(id);
        vm.expectRevert(DecapArena.WrongStatus.selector);
        arena.finalize(id);
        vm.expectRevert(DecapArena.WrongStatus.selector);
        arena.expire(id);
    }

    // ------------------------------------------------------------------ expiry

    function test_expiryRefundsAndWritesSurvivalRecord() public {
        DecapArena.BountyParams memory p = _params(crackme32);
        p.depositNft = true;
        uint256 id = _create(p);
        _commit(alice, id, wrong32, "w");
        _next(2);
        _reveal(alice, id, wrong32, "w");

        vm.expectRevert(DecapArena.NotYet.selector);
        arena.expire(id);
        vm.warp(p.deadline + 1);
        vm.prank(bob);
        vm.expectRevert(DecapArena.PastDeadline.selector);
        arena.commit(id, keccak256("late"));

        arena.expire(id);
        assertEq(arena.balances(defender), PRIZE);
        assertEq(cpu.ownerOf(crackme32), defender, "chip returned");
        DecapArena.Record memory r = arena.getRecord(id);
        assertFalse(r.cracked);
        assertEq(r.commits, 1);
        assertEq(r.wrongReveals, 1);
        assertEq(r.hiddenBits, 32);
        assertFalse(r.hintsStopped);
        (,, uint32 survived) = arena.defenderStats(defender);
        assertEq(survived, 1);
        vm.expectRevert(DecapArena.WrongStatus.selector);
        arena.expire(id);
    }

    function test_cannotExpireWhilePending() public {
        DecapArena.BountyParams memory p = _params(crackme32);
        uint256 id = _create(p);
        _commit(alice, id, sol32, "a");
        _next(2);
        _reveal(alice, id, sol32, "a");
        vm.warp(p.deadline + 1);
        vm.expectRevert(DecapArena.WrongStatus.selector);
        arena.expire(id);
        _next(arena.CLAIM_GRACE() + 1);
        arena.finalize(id);
        assertTrue(arena.getRecord(id).cracked);
    }

    // ------------------------------------------------------------------ MATCH_ORACLE (locked chip)

    function _lockedParams() internal view returns (DecapArena.BountyParams memory p) {
        p = _params(locked16);
        p.mode = DecapArena.Mode.MATCH_ORACLE;
        p.oracleProcessor = address(cpu);
        p.oracleId = oracleId;
        p.dataBits = 18;
        p.keyBits = 16;
        p.challenges = 16;
        p.evalGasCap = 5_000_000;
    }

    function test_lockedChip_rightKeyWins() public {
        uint256 id = _create(_lockedParams());
        _crack(alice, id, keyLocked);
        assertTrue(arena.getRecord(id).cracked);
        assertEq(arena.getRecord(id).hiddenBits, 16);
    }

    function test_lockedChip_wrongKeysLose() public {
        uint256 id = _create(_lockedParams());
        bytes memory allWrong = abi.encodePacked(~bytes2(keyLocked));
        _commit(alice, id, allWrong, "a");
        _next(2);
        _reveal(alice, id, allWrong, "a");
        bytes memory zero = hex"0000";
        _commit(bob, id, zero, "b");
        _next(2);
        _reveal(bob, id, zero, "b");
        assertEq(arena.getBounty(id).wrongReveals, 2);
        assertEq(uint8(arena.getBounty(id).status), uint8(DecapArena.Status.OPEN));
    }

    function test_challengeInputsDependOnBlockhashAfterCommit() public {
        uint256 id = _create(_lockedParams());
        uint64 cb = _commit(alice, id, keyLocked, "a");
        _next(2);
        uint256[] memory xs1 = arena.challengeInputs(id, cb, alice);
        uint256[] memory xs2 = arena.challengeInputs(id, cb, bob);
        assertEq(xs1.length, 16);
        assertTrue(xs1[0] != xs2[0], "solver-specific");
        for (uint256 i; i < xs1.length; ++i) assertLt(xs1[i], 1 << 18);
    }

    // ------------------------------------------------------------------ eval failures and gas caps

    function test_evalFailureRevertsAndKeepsTheCommit() public {
        uint256 id = _create(_params(crackme32));
        _commit(alice, id, sol32, "a");
        _next(2);
        cpu.setBreakEval(true);
        vm.expectRevert(DecapArena.EvalFailed.selector);
        _reveal(alice, id, sol32, "a");
        cpu.setBreakEval(false);
        _reveal(alice, id, sol32, "a"); // commit was kept
        assertEq(arena.getBounty(id).winner, alice);
    }

    function test_gasCapStopsHugeEval() public {
        DecapArena.BountyParams memory p = _params(crunchy4);
        p.evalGasCap = 60_000; // far too little for 2,371 gates
        uint256 id = _create(p);
        _commit(alice, id, sol64, "a");
        _next(2);
        vm.expectRevert(DecapArena.EvalFailed.selector);
        _reveal(alice, id, sol64, "a");
    }

    function test_revealNeedsEnoughGasForTheCap() public {
        uint256 id = _create(_params(crackme32));
        _commit(alice, id, sol32, "a");
        _next(2);
        vm.prank(alice);
        vm.expectRevert(DecapArena.InsufficientGas.selector);
        arena.reveal{gas: 5_000_000}(id, sol32, "a");
    }

    // ------------------------------------------------------------------ NFT transfer failure

    function test_nftTransferFailureDoesNotBlockPayout() public {
        DecapArena.BountyParams memory p = _params(crackme32);
        p.depositNft = true;
        uint256 id = _create(p);
        _commit(alice, id, sol32, "a");
        _next(2);
        _reveal(alice, id, sol32, "a");
        _next(arena.CLAIM_GRACE() + 1);
        cpu.setBreakTransfers(true);
        arena.finalize(id);
        assertGt(arena.balances(alice), 0, "paid anyway");
        assertEq(arena.nftOwed(id), alice);
        cpu.setBreakTransfers(false);
        arena.claimNft(id);
        assertEq(cpu.ownerOf(crackme32), alice);
        vm.expectRevert(DecapArena.NothingToWithdraw.selector);
        arena.claimNft(id);
    }

    // ------------------------------------------------------------------ hints and strength score

    function _hintSalt(uint256 i) internal pure returns (bytes32) {
        return keccak256(abi.encode("hint", i));
    }

    function _bit(bytes memory answer, uint256 i) internal pure returns (uint8) {
        return uint8((uint8(answer[i / 8]) >> (i % 8)) & 1);
    }

    function _hintParams(uint256 circuitId, bytes memory answer, uint256 count, bool lie)
        internal
        view
        returns (DecapArena.BountyParams memory p)
    {
        p = _params(circuitId);
        p.hintInterval = 1 days;
        p.hintCommits = new bytes32[](count);
        for (uint256 i; i < count; ++i) {
            uint8 bit = _bit(answer, i);
            if (lie && i == 0) bit ^= 1;
            p.hintCommits[i] = keccak256(abi.encode(address(cpu), circuitId, i, uint256(bit), _hintSalt(i)));
        }
    }

    function test_hintsLowerTheStrengthScore() public {
        uint256 id = _create(_hintParams(crackme8, sol8, 8, false));
        assertEq(arena.hiddenBits(id), 8);
        for (uint256 i; i < 3; ++i) {
            vm.warp(block.timestamp + 1 days);
            arena.revealHint(id, _bit(sol8, i), _hintSalt(i));
        }
        assertEq(arena.hiddenBits(id), 5);
        assertFalse(arena.hintsStopped(id));
        _crack(alice, id, sol8);
        DecapArena.Record memory r = arena.getRecord(id);
        assertEq(r.hiddenBits, 5);
        assertFalse(r.hintMismatch);
        assertFalse(r.hintsStopped);
    }

    function test_badHintsAreRejected() public {
        uint256 id = _create(_hintParams(crackme8, sol8, 8, false));
        uint8 b0 = _bit(sol8, 0);
        vm.expectRevert(DecapArena.BadHint.selector);
        arena.revealHint(id, b0 ^ 1, _hintSalt(0)); // wrong bit
        vm.expectRevert(DecapArena.BadHint.selector);
        arena.revealHint(id, b0, _hintSalt(1)); // wrong salt
        vm.expectRevert(DecapArena.BadHint.selector);
        arena.revealHint(id, 2, _hintSalt(0)); // not a bit
    }

    function test_missedHintMarksScoreAsStopped() public {
        DecapArena.BountyParams memory p = _hintParams(crackme8, sol8, 8, false);
        uint256 id = _create(p);
        vm.warp(block.timestamp + 1 days + arena.HINT_GRACE() + 1);
        assertTrue(arena.hintsStopped(id));
        arena.revealHint(id, _bit(sol8, 0), _hintSalt(0)); // late
        vm.warp(p.deadline + 1);
        arena.expire(id);
        assertTrue(arena.getRecord(id).hintsStopped);
        assertEq(arena.getRecord(id).hiddenBits, 7);
    }

    function test_lyingHintIsFlaggedWhenCracked() public {
        uint256 id = _create(_hintParams(crackme8, sol8, 8, true));
        arena.revealHint(id, _bit(sol8, 0) ^ 1, _hintSalt(0)); // the committed (false) bit
        _crack(alice, id, sol8);
        assertTrue(arena.getRecord(id).hintMismatch);
    }

    // ------------------------------------------------------------------ labels

    function test_labels() public {
        vm.prank(alice);
        arena.declareAgent("https://github.com/example/decap-solver");
        assertEq(uint8(arena.labelOf(alice)), uint8(DecapArena.Label.AI_DECLARED));
        uint256 id = _create(_params(crackme32));
        _commit(alice, id, sol32, "a");
        _commit(bob, id, wrong32, "b");
        DecapArena.Bounty memory b = arena.getBounty(id);
        assertEq(b.labelCommits[0], 1); // human
        assertEq(b.labelCommits[1], 1); // AI declared

        vm.prank(bob);
        vm.expectRevert(DecapArena.NotAttestor.selector);
        arena.setVerified(alice, true);
        vm.prank(attestor);
        arena.setVerified(alice, true);
        assertEq(uint8(arena.labelOf(alice)), uint8(DecapArena.Label.AI_VERIFIED));

        _next(2);
        _reveal(alice, id, sol32, "a");
        assertEq(uint8(arena.getBounty(id).winnerLabel), uint8(DecapArena.Label.AI_DECLARED), "label at commit time");

        vm.prank(alice);
        arena.declareAgent("");
        assertEq(uint8(arena.labelOf(alice)), uint8(DecapArena.Label.HUMAN));
    }

    // ------------------------------------------------------------------ bounty validation

    function test_createBountyValidation() public {
        DecapArena.BountyParams memory p = _params(crackme32);

        vm.prank(defender);
        vm.expectRevert(abi.encodeWithSelector(DecapArena.BadParams.selector, "prize"));
        arena.createBounty(p);

        p.deadline = uint64(block.timestamp);
        vm.prank(defender);
        vm.expectRevert(abi.encodeWithSelector(DecapArena.BadParams.selector, "deadline"));
        arena.createBounty{value: 1}(p);

        p = _params(crackme32);
        factory.register(address(cpu), false);
        vm.prank(defender);
        vm.expectRevert(DecapArena.NotRegisteredCPU.selector);
        arena.createBounty{value: 1}(p);
        factory.register(address(cpu), true);

        p = _params(oracleId); // 9 outputs: not an OUTPUT_ONE chip
        vm.prank(defender);
        vm.expectRevert(abi.encodeWithSelector(DecapArena.BadParams.selector, "nOut"));
        arena.createBounty{value: 1}(p);

        p = _lockedParams();
        p.keyBits = 15;
        vm.prank(defender);
        vm.expectRevert(abi.encodeWithSelector(DecapArena.BadParams.selector, "key pins"));
        arena.createBounty{value: 1}(p);

        p = _lockedParams();
        p.challenges = 64;
        p.evalGasCap = 5_000_000; // 64 * 2 * 5M > 180M
        vm.prank(defender);
        vm.expectRevert(abi.encodeWithSelector(DecapArena.BadParams.selector, "reveal gas"));
        arena.createBounty{value: 1}(p);

        p = _params(crackme8);
        p.hintInterval = 1 days;
        p.hintCommits = new bytes32[](9); // more hints than its 8 answer bits
        vm.prank(defender);
        vm.expectRevert(abi.encodeWithSelector(DecapArena.BadParams.selector, "hints"));
        arena.createBounty{value: 1}(p);

        p = _params(crackme32);
        p.depositNft = true;
        vm.prank(alice); // doesn't own the chip
        vm.expectRevert();
        arena.createBounty{value: 1}(p);
    }

    function test_constructorLimits() public {
        vm.expectRevert(abi.encodeWithSelector(DecapArena.BadParams.selector, "fee"));
        new DecapArena(ITapeOutFactory(address(factory)), 1001, feeTo, address(0));
        vm.expectRevert(abi.encodeWithSelector(DecapArena.BadParams.selector, "fee recipient"));
        new DecapArena(ITapeOutFactory(address(factory)), 100, address(0), address(0));
        DecapArena free = new DecapArena(ITapeOutFactory(address(factory)), 0, address(0), address(0));
        assertEq(free.feeBps(), 0);
    }

    // ------------------------------------------------------------------ reentrancy

    function test_withdrawCannotBeReentered() public {
        GreedyWinner g = new GreedyWinner(arena);
        uint256 id = _create(_params(crackme32));
        g.doCommit(id, _hash(id, sol32, "g", address(g)));
        _next(2);
        g.doReveal(id, sol32, "g");
        _next(arena.CLAIM_GRACE() + 1);
        arena.finalize(id);
        // The reentrant withdraw inside receive() reverts, so the whole withdrawal reverts.
        vm.expectRevert(DecapArena.TransferFailed.selector);
        g.doWithdraw();
        assertEq(address(g).balance, 0);
        assertGt(arena.balances(address(g)), 0, "balance kept, nothing double-paid");
    }

    // ------------------------------------------------------------------ fuzz

    function testFuzz_revealMustMatchCommit(bytes calldata answer, bytes32 salt, bytes32 otherSalt) public {
        vm.assume(salt != otherSalt);
        uint256 id = _create(_params(crackme32));
        _commit(alice, id, answer, salt);
        _next(2);
        vm.expectRevert(DecapArena.BadReveal.selector);
        _reveal(alice, id, answer, otherSalt);
    }

    function testFuzz_randomAnswersAreWrong(bytes4 guess) public {
        vm.assume(keccak256(abi.encodePacked(guess)) != keccak256(sol32));
        uint256 id = _create(_params(crackme32));
        bytes memory a = abi.encodePacked(guess);
        _commit(alice, id, a, "x");
        _next(2);
        _reveal(alice, id, a, "x");
        assertEq(arena.getBounty(id).wrongReveals, 1);
    }
}
