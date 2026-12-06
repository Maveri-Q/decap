// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice TapeOut processor factory on X Layer (0x1f09DAeFA827f02CBb40967cc91b259763760761).
/// Verified read-only on 2026-12-04, see docs/TAPEOUT_NOTES.md §2.
interface ITapeOutFactory {
    /// @dev Keyed by the processor's circuits (ERC-721) address.
    function isCPU(address circuits) external view returns (bool);
}

/// @notice A TapeOut processor (its circuits contract). Interface from TAP-02 §6.
interface ITapeOutProcessor {
    function circuitInfo(uint256 id) external view returns (uint32 nIn, uint32 nOut, uint32 nState, uint32 gateCount);
    function eval(uint256 id, bytes calldata inputs) external view returns (bytes memory outputs);
    function ownerOf(uint256 id) external view returns (address);
    function transferFrom(address from, address to, uint256 id) external;
}

interface IERC721Receiver {
    function onERC721Received(address operator, address from, uint256 tokenId, bytes calldata data)
        external
        returns (bytes4);
}
