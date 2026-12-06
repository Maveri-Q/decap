// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ITapeOutFactory, ITapeOutProcessor, IERC721Receiver} from "./interfaces/ITapeOut.sol";

/// @title DecapArena
/// @notice Bounties for cracking TapeOut chips on X Layer. A defender posts a chip with a prize.
/// Solvers (humans or AI agents) commit to an answer, then reveal it. The chain checks the answer
/// by running the chip with the processor's own `eval`. The earliest valid commit wins the prize
/// (minus a fixed protocol fee) and, if it was deposited, the chip NFT itself.
/// If nobody cracks the chip before the deadline, the prize and NFT go back to the defender and the
/// chip gets a survival record. Optional daily key-bit hints turn that record into a strength score:
/// how many answer bits were still hidden when the chip fell or survived.
///
/// There is no owner and no admin function. The fee rate and fee recipient are fixed at deployment.
/// Payouts are pull-based (`withdraw`).
contract DecapArena is IERC721Receiver {
    // ------------------------------------------------------------------ types

    enum Mode {
        /// eval(answer) must return exactly one byte 0x01.
        OUTPUT_ONE,
        /// For N challenge inputs x derived from a blockhash after the commit,
        /// locked.eval(x ‖ key) must equal oracle.eval(x). Probabilistic: see docs.
        MATCH_ORACLE
    }

    enum Status {
        NONE,
        OPEN,
        PENDING, // a valid answer was revealed; earlier commits may still reveal until claimEndBlock
        CRACKED,
        SURVIVED
    }

    enum Label {
        HUMAN,
        AI_DECLARED,
        AI_VERIFIED
    }

    struct BountyParams {
        address processor;
        uint256 circuitId;
        Mode mode;
        address oracleProcessor; // MATCH_ORACLE only
        uint256 oracleId; // MATCH_ORACLE only
        uint16 dataBits; // MATCH_ORACLE only
        uint16 keyBits; // MATCH_ORACLE only
        uint8 challenges; // MATCH_ORACLE only
        uint64 deadline;
        uint32 evalGasCap;
        bool depositNft;
        uint32 season;
        bytes32 seedCommitment;
        bytes32[] hintCommits; // hint i commits to answer bit i: keccak256(abi.encode(processor, circuitId, i, bit, salt))
        uint32 hintInterval; // seconds between hints
    }

    struct Bounty {
        // configuration
        address sponsor;
        Status status;
        Mode mode;
        bool nftDeposited;
        address processor;
        uint256 circuitId;
        address oracleProcessor;
        uint256 oracleId;
        uint16 dataBits;
        uint16 answerBits;
        uint8 challenges;
        uint32 evalGasCap;
        uint32 season;
        uint64 start;
        uint64 deadline;
        uint64 activationBlock;
        uint256 prize;
        bytes32 seedCommitment;
        // hints
        uint32 hintInterval;
        uint16 hintCount;
        uint16 hintsRevealed;
        bool hintsLate;
        uint256 revealedBits; // bit i = revealed value of answer bit i
        // activity
        uint32 commits;
        uint32 wrongReveals;
        uint32[3] labelCommits;
        // pending / final winner
        address winner;
        uint64 winnerCommitBlock;
        uint64 winnerCommitSeq;
        uint64 claimEndBlock;
        Label winnerLabel;
    }

    struct Commit {
        bytes32 hash;
        uint64 blockNumber;
        uint64 seq;
        Label label;
    }

    struct Record {
        uint256 bountyId;
        bool cracked;
        address winner; // zero if survived
        Label winnerLabel;
        uint64 blocksToSolve; // winner's commit block - activation block (cracked only)
        uint64 start;
        uint64 end;
        uint256 prize;
        uint32 commits;
        uint32 wrongReveals;
        uint32[3] labelCommits;
        uint16 answerBits;
        uint16 hiddenBits; // strength score: answer bits still hidden at the end
        bool hintsStopped; // the defender missed a hint (score not comparable)
        bool hintMismatch; // OUTPUT_ONE: a revealed hint contradicts the winning answer
    }

    struct DefenderStats {
        uint32 posted;
        uint32 cracked;
        uint32 survived;
    }

    // ------------------------------------------------------------------ constants

    /// Minimum blocks between commit and reveal. Two, so blockhash(commitBlock + 1) exists at reveal.
    uint256 public constant MIN_REVEAL_DELAY = 2;
    /// Maximum blocks between commit and reveal (blockhash is only available for 256 blocks).
    uint256 public constant REVEAL_WINDOW = 240;
    /// After the first valid reveal, blocks during which an earlier commit may still reveal and win.
    uint256 public constant CLAIM_GRACE = 60;
    /// How late a hint may be before it counts as missed.
    uint256 public constant HINT_GRACE = 1 hours;
    uint256 public constant MAX_FEE_BPS = 1000; // 10%
    uint256 public constant MAX_EVAL_GAS = 100_000_000;
    uint256 public constant MAX_REVEAL_EVAL_GAS = 180_000_000;
    uint256 public constant MAX_ANSWER_BITS = 4096;
    uint256 public constant MAX_RETURN = 1024;

    // ------------------------------------------------------------------ immutable config

    ITapeOutFactory public immutable factory;
    uint16 public immutable feeBps;
    address public immutable feeRecipient;
    /// Address allowed to mark solvers AI_VERIFIED after checking a hardware attestation.
    /// Zero disables the label. It can't touch funds.
    address public immutable attestor;

    // ------------------------------------------------------------------ state

    uint256 public bountyCount;
    uint64 private _commitSeq;
    mapping(uint256 => Bounty) private _bounties;
    mapping(uint256 => mapping(address => Commit)) public commits;
    mapping(uint256 => Record) private _records;
    mapping(address => mapping(uint256 => uint256)) public latestRecordOf; // processor => circuit => bountyId
    mapping(address => uint256) public balances;
    mapping(uint256 => address) public nftOwed; // bountyId => who may claim an NFT whose transfer failed
    mapping(address => Label) public labelOf;
    mapping(address => string) public agentInfo; // public code / logs link for AI_DECLARED solvers
    mapping(address => DefenderStats) public defenderStats;
    mapping(address => uint32) public wins;
    uint256 private _locked = 1;

    // ------------------------------------------------------------------ events

    event BountyCreated(
        uint256 indexed bountyId,
        address indexed sponsor,
        address indexed processor,
        uint256 circuitId,
        Mode mode,
        uint256 prize,
        uint64 deadline,
        uint32 season
    );
    event BountyDetails(
        uint256 indexed bountyId,
        bool nftDeposited,
        bytes32 seedCommitment,
        uint16 answerBits,
        uint16 hintCount,
        uint32 hintInterval
    );
    event Committed(uint256 indexed bountyId, address indexed solver, Label label, uint64 blockNumber, uint64 seq);
    event Revealed(uint256 indexed bountyId, address indexed solver, bool valid, bytes answer);
    event WinnerPending(uint256 indexed bountyId, address indexed solver, uint64 commitBlock, uint64 claimEndBlock);
    event BountyCracked(
        uint256 indexed bountyId,
        address indexed winner,
        Label label,
        uint256 payout,
        uint256 fee,
        uint64 blocksToSolve,
        uint16 hiddenBits,
        bool hintMismatch
    );
    event BountySurvived(uint256 indexed bountyId, uint32 commits, uint16 hiddenBits, bool hintsStopped);
    event HintRevealed(uint256 indexed bountyId, uint16 index, uint8 bit, bool late);
    event NftTransferFailed(uint256 indexed bountyId, address indexed to);
    event NftClaimed(uint256 indexed bountyId, address indexed to);
    event LabelSet(address indexed solver, Label label, string info);
    event Withdrawn(address indexed to, uint256 amount);

    // ------------------------------------------------------------------ errors

    error Reentrancy();
    error BadParams(string why);
    error NotRegisteredCPU();
    error WrongStatus();
    error PastDeadline();
    error NotYet();
    error NoCommit();
    error BadReveal();
    error RevealWindow();
    error NotEarlier();
    error EvalFailed();
    error InsufficientGas();
    error BadHint();
    error NothingToWithdraw();
    error TransferFailed();
    error NotAttestor();

    modifier nonReentrant() {
        if (_locked != 1) revert Reentrancy();
        _locked = 2;
        _;
        _locked = 1;
    }

    constructor(ITapeOutFactory factory_, uint16 feeBps_, address feeRecipient_, address attestor_) {
        if (address(factory_) == address(0)) revert BadParams("factory");
        if (feeBps_ > MAX_FEE_BPS) revert BadParams("fee");
        if (feeBps_ > 0 && feeRecipient_ == address(0)) revert BadParams("fee recipient");
        factory = factory_;
        feeBps = feeBps_;
        feeRecipient = feeRecipient_;
        attestor = attestor_;
    }

    // ------------------------------------------------------------------ bounties

    /// @notice Posts a chip as a bounty. msg.value is the prize. With depositNft, the circuit NFT is
    /// pulled from the sender (approve this contract first) and held until the bounty ends.
    function createBounty(BountyParams calldata p) external payable nonReentrant returns (uint256 id) {
        if (msg.value == 0) revert BadParams("prize");
        if (p.deadline <= block.timestamp || p.deadline > block.timestamp + 365 days) revert BadParams("deadline");
        if (p.evalGasCap < 50_000 || p.evalGasCap > MAX_EVAL_GAS) revert BadParams("eval gas cap");
        if (!factory.isCPU(p.processor)) revert NotRegisteredCPU();
        (uint32 nIn, uint32 nOut, uint32 nState,) = ITapeOutProcessor(p.processor).circuitInfo(p.circuitId);
        if (nState != 0) revert BadParams("sequential chip");

        uint256 answerBits;
        if (p.mode == Mode.OUTPUT_ONE) {
            if (nOut != 1) revert BadParams("nOut");
            answerBits = nIn;
        } else {
            if (!factory.isCPU(p.oracleProcessor)) revert NotRegisteredCPU();
            (uint32 oIn, uint32 oOut, uint32 oState,) =
                ITapeOutProcessor(p.oracleProcessor).circuitInfo(p.oracleId);
            if (oState != 0) revert BadParams("sequential oracle");
            if (oOut != nOut || oIn != p.dataBits) revert BadParams("oracle pins");
            if (uint256(p.dataBits) + p.keyBits != nIn || nIn > 256 || p.keyBits == 0) revert BadParams("key pins");
            if (p.challenges == 0 || p.challenges > 64) revert BadParams("challenges");
            if (uint256(p.challenges) * 2 * p.evalGasCap > MAX_REVEAL_EVAL_GAS) revert BadParams("reveal gas");
            answerBits = p.keyBits;
        }
        if (answerBits == 0 || answerBits > MAX_ANSWER_BITS) revert BadParams("answer bits");
        if (p.hintCommits.length > answerBits || p.hintCommits.length > 256) revert BadParams("hints");
        if (p.hintCommits.length > 0 && p.hintInterval < 60) revert BadParams("hint interval");

        id = ++bountyCount;
        Bounty storage b = _bounties[id];
        b.sponsor = msg.sender;
        b.status = Status.OPEN;
        b.mode = p.mode;
        b.processor = p.processor;
        b.circuitId = p.circuitId;
        b.oracleProcessor = p.oracleProcessor;
        b.oracleId = p.oracleId;
        b.dataBits = p.dataBits;
        b.answerBits = uint16(answerBits);
        b.challenges = p.challenges;
        b.evalGasCap = p.evalGasCap;
        b.season = p.season;
        b.start = uint64(block.timestamp);
        b.deadline = p.deadline;
        b.activationBlock = uint64(block.number);
        b.prize = msg.value;
        b.seedCommitment = p.seedCommitment;
        b.hintInterval = p.hintInterval;
        b.hintCount = uint16(p.hintCommits.length);
        for (uint256 i; i < p.hintCommits.length; ++i) _hintCommits[id].push(p.hintCommits[i]);
        defenderStats[msg.sender].posted++;

        if (p.depositNft) {
            b.nftDeposited = true;
            ITapeOutProcessor(p.processor).transferFrom(msg.sender, address(this), p.circuitId);
        }

        emit BountyCreated(id, msg.sender, p.processor, p.circuitId, p.mode, msg.value, p.deadline, p.season);
        emit BountyDetails(
            id, p.depositNft, p.seedCommitment, uint16(answerBits), uint16(p.hintCommits.length), p.hintInterval
        );
    }

    mapping(uint256 => bytes32[]) private _hintCommits;

    // ------------------------------------------------------------------ commit / reveal

    /// @notice Commits to an answer. hash = keccak256(abi.encode(bountyId, answer, salt, msg.sender)).
    /// A new commit replaces your previous one on this bounty.
    function commit(uint256 bountyId, bytes32 hash) external {
        Bounty storage b = _bounties[bountyId];
        if (b.status != Status.OPEN) revert WrongStatus();
        if (block.timestamp > b.deadline) revert PastDeadline();
        if (hash == bytes32(0)) revert BadParams("hash");
        Label label = labelOf[msg.sender];
        uint64 seq = ++_commitSeq;
        commits[bountyId][msg.sender] = Commit(hash, uint64(block.number), seq, label);
        b.commits++;
        b.labelCommits[uint8(label)]++;
        emit Committed(bountyId, msg.sender, label, uint64(block.number), seq);
    }

    /// @notice Reveals a committed answer. A wrong answer is recorded and uses up the commit.
    /// If eval itself fails (not a wrong answer), the call reverts and the commit is kept.
    function reveal(uint256 bountyId, bytes calldata answer, bytes32 salt) external nonReentrant {
        Bounty storage b = _bounties[bountyId];
        Commit memory c = commits[bountyId][msg.sender];
        if (c.hash == bytes32(0)) revert NoCommit();
        if (keccak256(abi.encode(bountyId, answer, salt, msg.sender)) != c.hash) revert BadReveal();
        if (block.number < c.blockNumber + MIN_REVEAL_DELAY || block.number > c.blockNumber + REVEAL_WINDOW) {
            revert RevealWindow();
        }
        if (b.status == Status.OPEN) {
            if (block.timestamp > b.deadline) revert PastDeadline();
        } else if (b.status == Status.PENDING) {
            if (block.number > b.claimEndBlock) revert WrongStatus();
            if (!_earlier(c.blockNumber, c.seq, b.winnerCommitBlock, b.winnerCommitSeq)) revert NotEarlier();
        } else {
            revert WrongStatus();
        }

        delete commits[bountyId][msg.sender];
        bool valid = _check(b, bountyId, answer, c.blockNumber, msg.sender);
        emit Revealed(bountyId, msg.sender, valid, answer);
        if (!valid) {
            b.wrongReveals++;
            return;
        }
        if (b.status == Status.OPEN) {
            b.status = Status.PENDING;
            b.claimEndBlock = uint64(block.number + CLAIM_GRACE);
        }
        b.winner = msg.sender;
        b.winnerCommitBlock = c.blockNumber;
        b.winnerCommitSeq = c.seq;
        b.winnerLabel = c.label;
        _winningAnswer[bountyId] = answer;
        emit WinnerPending(bountyId, msg.sender, c.blockNumber, b.claimEndBlock);
    }

    mapping(uint256 => bytes) private _winningAnswer;

    /// @notice Pays the winner once the claim grace period is over. Anyone may call.
    function finalize(uint256 bountyId) external nonReentrant {
        Bounty storage b = _bounties[bountyId];
        if (b.status != Status.PENDING) revert WrongStatus();
        if (block.number <= b.claimEndBlock) revert NotYet();
        b.status = Status.CRACKED;

        uint256 fee = (b.prize * feeBps) / 10_000;
        uint256 payout = b.prize - fee;
        balances[b.winner] += payout;
        if (fee > 0) balances[feeRecipient] += fee;
        wins[b.winner]++;
        defenderStats[b.sponsor].cracked++;

        uint64 blocksToSolve = b.winnerCommitBlock - b.activationBlock;
        uint16 hidden = b.answerBits - b.hintsRevealed;
        bool mismatch = b.mode == Mode.OUTPUT_ONE && _hintMismatch(b, _winningAnswer[bountyId]);
        _records[bountyId] = Record({
            bountyId: bountyId,
            cracked: true,
            winner: b.winner,
            winnerLabel: b.winnerLabel,
            blocksToSolve: blocksToSolve,
            start: b.start,
            end: uint64(block.timestamp),
            prize: b.prize,
            commits: b.commits,
            wrongReveals: b.wrongReveals,
            labelCommits: b.labelCommits,
            answerBits: b.answerBits,
            hiddenBits: hidden,
            hintsStopped: _hintsStopped(b, block.timestamp),
            hintMismatch: mismatch
        });
        latestRecordOf[b.processor][b.circuitId] = bountyId;

        if (b.nftDeposited) _sendNft(bountyId, b.processor, b.circuitId, b.winner);
        emit BountyCracked(bountyId, b.winner, b.winnerLabel, payout, fee, blocksToSolve, hidden, mismatch);
    }

    /// @notice Ends a bounty nobody cracked: refunds the defender and writes the survival record.
    function expire(uint256 bountyId) external nonReentrant {
        Bounty storage b = _bounties[bountyId];
        if (b.status != Status.OPEN) revert WrongStatus();
        if (block.timestamp <= b.deadline) revert NotYet();
        b.status = Status.SURVIVED;
        balances[b.sponsor] += b.prize;
        defenderStats[b.sponsor].survived++;

        uint16 hidden = b.answerBits - b.hintsRevealed;
        bool stopped = _hintsStopped(b, b.deadline);
        _records[bountyId] = Record({
            bountyId: bountyId,
            cracked: false,
            winner: address(0),
            winnerLabel: Label.HUMAN,
            blocksToSolve: 0,
            start: b.start,
            end: b.deadline,
            prize: b.prize,
            commits: b.commits,
            wrongReveals: b.wrongReveals,
            labelCommits: b.labelCommits,
            answerBits: b.answerBits,
            hiddenBits: hidden,
            hintsStopped: stopped,
            hintMismatch: false
        });
        latestRecordOf[b.processor][b.circuitId] = bountyId;

        if (b.nftDeposited) _sendNft(bountyId, b.processor, b.circuitId, b.sponsor);
        emit BountySurvived(bountyId, b.commits, hidden, stopped);
    }

    // ------------------------------------------------------------------ hints (strength score)

    /// @notice Reveals the next hint bit. Anyone holding the bit and salt may call (normally the defender).
    function revealHint(uint256 bountyId, uint8 bit, bytes32 salt) external {
        Bounty storage b = _bounties[bountyId];
        if (b.status != Status.OPEN) revert WrongStatus();
        uint16 i = b.hintsRevealed;
        if (i >= b.hintCount || bit > 1) revert BadHint();
        if (keccak256(abi.encode(b.processor, b.circuitId, uint256(i), uint256(bit), salt)) != _hintCommits[bountyId][i]) {
            revert BadHint();
        }
        bool late = block.timestamp > uint256(b.start) + uint256(i + 1) * b.hintInterval + HINT_GRACE;
        if (late) b.hintsLate = true;
        if (bit == 1) b.revealedBits |= (uint256(1) << i);
        b.hintsRevealed = i + 1;
        emit HintRevealed(bountyId, i, bit, late);
    }

    // ------------------------------------------------------------------ solver labels

    /// @notice Declares yourself an AI agent, with a link to its public code or logs. Labels never
    /// affect payouts, only the leaderboard. Pass an empty string to go back to HUMAN.
    function declareAgent(string calldata info) external {
        Label l = bytes(info).length == 0 ? Label.HUMAN : Label.AI_DECLARED;
        if (labelOf[msg.sender] == Label.AI_VERIFIED && l == Label.AI_DECLARED) l = Label.AI_VERIFIED;
        labelOf[msg.sender] = l;
        agentInfo[msg.sender] = info;
        emit LabelSet(msg.sender, l, info);
    }

    /// @notice The attestor marks a declared agent as hardware-verified (or removes it).
    function setVerified(address solver, bool verified) external {
        if (msg.sender != attestor || attestor == address(0)) revert NotAttestor();
        Label l = verified ? Label.AI_VERIFIED : (bytes(agentInfo[solver]).length == 0 ? Label.HUMAN : Label.AI_DECLARED);
        labelOf[solver] = l;
        emit LabelSet(solver, l, agentInfo[solver]);
    }

    // ------------------------------------------------------------------ payouts

    function withdraw() external nonReentrant {
        uint256 amount = balances[msg.sender];
        if (amount == 0) revert NothingToWithdraw();
        balances[msg.sender] = 0;
        (bool ok,) = msg.sender.call{value: amount}("");
        if (!ok) revert TransferFailed();
        emit Withdrawn(msg.sender, amount);
    }

    /// @notice Retries an NFT transfer that failed at finalize/expire.
    function claimNft(uint256 bountyId) external nonReentrant {
        address to = nftOwed[bountyId];
        if (to == address(0)) revert NothingToWithdraw();
        delete nftOwed[bountyId];
        Bounty storage b = _bounties[bountyId];
        ITapeOutProcessor(b.processor).transferFrom(address(this), to, b.circuitId);
        emit NftClaimed(bountyId, to);
    }

    function onERC721Received(address, address, uint256, bytes calldata) external pure returns (bytes4) {
        return IERC721Receiver.onERC721Received.selector;
    }

    // ------------------------------------------------------------------ views

    function getBounty(uint256 bountyId) external view returns (Bounty memory) {
        return _bounties[bountyId];
    }

    function getRecord(uint256 bountyId) external view returns (Record memory) {
        return _records[bountyId];
    }

    /// @notice The latest finished record for a circuit (cracked or survived), for badges.
    function certificationOf(address processor, uint256 circuitId) external view returns (Record memory) {
        return _records[latestRecordOf[processor][circuitId]];
    }

    function hintCommitsOf(uint256 bountyId) external view returns (bytes32[] memory) {
        return _hintCommits[bountyId];
    }

    /// @notice Answer bits still hidden right now (the live strength score).
    function hiddenBits(uint256 bountyId) external view returns (uint16) {
        Bounty storage b = _bounties[bountyId];
        return b.answerBits - b.hintsRevealed;
    }

    function hintsStopped(uint256 bountyId) external view returns (bool) {
        return _hintsStopped(_bounties[bountyId], block.timestamp);
    }

    function winningAnswer(uint256 bountyId) external view returns (bytes memory) {
        return _winningAnswer[bountyId];
    }

    /// @notice The challenge inputs a MATCH_ORACLE reveal will be checked on (for clients and tests).
    function challengeInputs(uint256 bountyId, uint64 commitBlock, address solver)
        external
        view
        returns (uint256[] memory xs)
    {
        Bounty storage b = _bounties[bountyId];
        bytes32 seed = _challengeSeed(bountyId, commitBlock, solver);
        xs = new uint256[](b.challenges);
        for (uint256 i; i < b.challenges; ++i) xs[i] = _challenge(seed, i, b.dataBits);
    }

    // ------------------------------------------------------------------ internals

    function _earlier(uint64 blockA, uint64 seqA, uint64 blockB, uint64 seqB) private pure returns (bool) {
        return blockA < blockB || (blockA == blockB && seqA < seqB);
    }

    function _check(Bounty storage b, uint256 bountyId, bytes calldata answer, uint64 commitBlock, address solver)
        private
        view
        returns (bool)
    {
        // Answers must be exactly ceil(bits/8) bytes with zero padding, so each answer has one encoding.
        if (!_canonical(answer, b.answerBits)) return false;
        if (b.mode == Mode.OUTPUT_ONE) {
            bytes memory out = _eval(b.processor, b.circuitId, answer, b.evalGasCap);
            return out.length == 1 && out[0] == 0x01;
        }
        bytes32 seed = _challengeSeed(bountyId, commitBlock, solver);
        uint256 key = _readLE(answer);
        for (uint256 i; i < b.challenges; ++i) {
            if (!_matchesOracle(b, _challenge(seed, i, b.dataBits), key)) return false;
        }
        return true;
    }

    /// locked.eval(x ‖ key) == oracle.eval(x), with inputs packed LSB-first (data bits, then key bits).
    function _matchesOracle(Bounty storage b, uint256 x, uint256 key) private view returns (bool) {
        uint256 dataBits = b.dataBits;
        bytes memory lockedIn = _writeLE(x | (key << dataBits), (dataBits + b.answerBits + 7) / 8);
        bytes memory lockedOut = _eval(b.processor, b.circuitId, lockedIn, b.evalGasCap);
        bytes memory oracleOut = _eval(b.oracleProcessor, b.oracleId, _writeLE(x, (dataBits + 7) / 8), b.evalGasCap);
        return keccak256(lockedOut) == keccak256(oracleOut);
    }

    function _challengeSeed(uint256 bountyId, uint64 commitBlock, address solver) private view returns (bytes32) {
        bytes32 h = blockhash(uint256(commitBlock) + 1);
        if (h == bytes32(0)) revert RevealWindow();
        return keccak256(abi.encode(h, bountyId, solver));
    }

    function _challenge(bytes32 seed, uint256 i, uint256 dataBits) private pure returns (uint256) {
        uint256 x = uint256(keccak256(abi.encode(seed, i)));
        return dataBits >= 256 ? x : x & ((uint256(1) << dataBits) - 1);
    }

    /// Runs eval with a gas cap, bounded return data, and strict ABI decoding.
    /// Reverts (EvalFailed) if the call itself fails, so a broken processor never costs a solver their commit.
    function _eval(address processor, uint256 id, bytes memory input, uint256 cap) private view returns (bytes memory out) {
        if (gasleft() < cap + cap / 63 + 30_000) revert InsufficientGas();
        bytes memory data = abi.encodeCall(ITapeOutProcessor.eval, (id, input));
        bool ok;
        bytes memory ret;
        uint256 maxRet = MAX_RETURN;
        assembly ("memory-safe") {
            ok := staticcall(cap, processor, add(data, 32), mload(data), 0, 0)
            let size := returndatasize()
            if gt(size, maxRet) { size := maxRet }
            ret := mload(0x40)
            mstore(ret, size)
            returndatacopy(add(ret, 32), 0, size)
            mstore(0x40, add(add(ret, 32), and(add(size, 31), not(31))))
        }
        if (!ok || ret.length < 64) revert EvalFailed();
        uint256 offset;
        uint256 len;
        assembly ("memory-safe") {
            offset := mload(add(ret, 32))
            len := mload(add(ret, 64))
        }
        if (offset != 32 || len > ret.length - 64) revert EvalFailed();
        out = new bytes(len);
        for (uint256 i; i < len; ++i) out[i] = ret[64 + i];
    }

    function _canonical(bytes calldata answer, uint256 bits) private pure returns (bool) {
        if (answer.length != (bits + 7) / 8) return false;
        uint256 rem = bits % 8;
        if (rem == 0) return true;
        return uint8(answer[answer.length - 1]) >> rem == 0;
    }

    /// Little-endian read: byte 0 holds bits 0..7 (TAP-02 packing). Only used for keys (<= 256 bits).
    function _readLE(bytes calldata b) private pure returns (uint256 v) {
        for (uint256 i; i < b.length && i < 32; ++i) v |= uint256(uint8(b[i])) << (8 * i);
    }

    function _writeLE(uint256 v, uint256 nBytes) private pure returns (bytes memory b) {
        b = new bytes(nBytes);
        for (uint256 i; i < nBytes && i < 32; ++i) b[i] = bytes1(uint8(v >> (8 * i)));
    }

    function _hintsStopped(Bounty storage b, uint256 at) private view returns (bool) {
        if (b.hintsLate) return true;
        if (b.hintsRevealed >= b.hintCount) return false;
        uint256 due = uint256(b.start) + uint256(b.hintsRevealed + 1) * b.hintInterval;
        return at > due + HINT_GRACE;
    }

    function _hintMismatch(Bounty storage b, bytes memory answer) private view returns (bool) {
        for (uint256 i; i < b.hintsRevealed; ++i) {
            uint256 got = (uint8(answer[i / 8]) >> (i % 8)) & 1;
            if (got != (b.revealedBits >> i) & 1) return true;
        }
        return false;
    }

    function _sendNft(uint256 bountyId, address processor, uint256 circuitId, address to) private {
        try ITapeOutProcessor(processor).transferFrom(address(this), to, circuitId) {}
        catch {
            nftOwed[bountyId] = to;
            emit NftTransferFailed(bountyId, to);
        }
    }
}
