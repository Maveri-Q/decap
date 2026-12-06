// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice Test double for the TapeOut factory.
contract MockFactory {
    mapping(address => bool) public isCPU;

    function register(address cpu, bool on) external {
        isCPU[cpu] = on;
    }
}

/// @notice Test double for a TapeOut processor: stores TAP-02 netlists and evaluates them.
/// The evaluator is an independent Solidity implementation of TAP-02 §2-§5 for NAND/LATCH netlists
/// (no REF), so unit tests run the real chips our TypeScript generators produce.
contract MockProcessor {
    struct Circuit {
        bytes netlist;
        uint32 nIn;
        uint32 nOut;
        uint32 nState;
        uint32 gateCount;
    }

    mapping(uint256 => Circuit) private _circuits;
    mapping(uint256 => address) public ownerOf;
    mapping(uint256 => address) public getApproved;
    mapping(address => mapping(address => bool)) public isApprovedForAll;
    uint256 public nextId; // like X Layer: the LAST assigned id

    /// Test switch: make eval revert (to test EvalFailed handling).
    bool public breakEval;
    /// Test switch: make transfers revert (to test NFT fallback).
    bool public breakTransfers;

    function setBreakEval(bool on) external {
        breakEval = on;
    }

    function setBreakTransfers(bool on) external {
        breakTransfers = on;
    }

    function tapeout(bytes calldata nl, uint32 nIn, uint32 nOut) external returns (uint256 id) {
        require(nOut > 0, "no outputs");
        (uint32 gates, uint32 latches, uint256 signals) = _analyze(nl, nIn);
        require(2 + uint256(nIn) + nOut <= signals, "too few signals for outputs");
        id = ++nextId;
        _circuits[id] = Circuit(nl, nIn, nOut, latches, gates);
        ownerOf[id] = msg.sender;
    }

    function circuitInfo(uint256 id) external view returns (uint32, uint32, uint32, uint32) {
        Circuit storage c = _circuits[id];
        require(c.nOut > 0, "no circuit");
        return (c.nIn, c.nOut, c.nState, c.gateCount);
    }

    function netlist(uint256 id) external view returns (bytes memory) {
        return _circuits[id].netlist;
    }

    function eval(uint256 id, bytes calldata inputs) external view returns (bytes memory out) {
        require(!breakEval, "broken");
        Circuit storage c = _circuits[id];
        require(c.nOut > 0, "no circuit");
        require(c.nState == 0, "has latch: use step");
        bytes memory nl = c.netlist;
        uint256 nIn = c.nIn;
        uint256 S = 2 + nIn + c.gateCount;
        bytes memory s = new bytes(S);
        s[1] = 0x01;
        for (uint256 i; i < nIn; ++i) {
            uint256 byteIdx = i >> 3;
            uint8 v = byteIdx < inputs.length ? uint8(inputs[byteIdx]) : 0;
            s[2 + i] = bytes1((v >> (i & 7)) & 1);
        }
        uint256 k = 2 + nIn;
        uint256 p;
        while (p < nl.length) {
            // Every record is a NAND here (LATCH circuits were rejected above, REF isn't supported).
            uint256 a = (uint256(uint8(nl[p + 1])) << 16) | (uint256(uint8(nl[p + 2])) << 8) | uint8(nl[p + 3]);
            uint256 b = (uint256(uint8(nl[p + 4])) << 16) | (uint256(uint8(nl[p + 5])) << 8) | uint8(nl[p + 6]);
            s[k++] = (s[a] & s[b]) == 0x01 ? bytes1(0x00) : bytes1(0x01);
            p += 7;
        }
        uint256 nOut = c.nOut;
        out = new bytes((nOut + 7) / 8);
        for (uint256 i; i < nOut; ++i) {
            if (s[S - nOut + i] == 0x01) out[i >> 3] = bytes1(uint8(out[i >> 3]) | uint8(1 << (i & 7)));
        }
    }

    // --- minimal ERC-721
    function approve(address to, uint256 id) external {
        require(ownerOf[id] == msg.sender, "not owner");
        getApproved[id] = to;
    }

    function setApprovalForAll(address op, bool on) external {
        isApprovedForAll[msg.sender][op] = on;
    }

    function transferFrom(address from, address to, uint256 id) external {
        require(!breakTransfers, "transfers broken");
        require(ownerOf[id] == from, "wrong from");
        require(
            msg.sender == from || getApproved[id] == msg.sender || isApprovedForAll[from][msg.sender], "not approved"
        );
        require(to != address(0), "zero to");
        ownerOf[id] = to;
        delete getApproved[id];
    }

    function _analyze(bytes calldata nl, uint32 nIn) private pure returns (uint32 gates, uint32 latches, uint256 signals) {
        uint256 p;
        uint256 next = 2 + uint256(nIn);
        while (p < nl.length) {
            uint8 op = uint8(nl[p]);
            if (op == 0) {
                require(p + 7 <= nl.length, "truncated");
                uint256 a = (uint256(uint8(nl[p + 1])) << 16) | (uint256(uint8(nl[p + 2])) << 8) | uint8(nl[p + 3]);
                uint256 b = (uint256(uint8(nl[p + 4])) << 16) | (uint256(uint8(nl[p + 5])) << 8) | uint8(nl[p + 6]);
                require(a < next && b < next, "NAND: future signal");
                p += 7;
                gates++;
            } else if (op == 1) {
                require(p + 4 <= nl.length, "truncated");
                p += 4;
                gates++;
                latches++;
            } else {
                revert("mock: REF not supported");
            }
            next++;
        }
        signals = next;
    }
}
