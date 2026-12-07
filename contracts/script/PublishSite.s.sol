// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Script, console} from "forge-std/Script.sol";

interface IOpener {
    function accountOf(address processor, uint256 id) external view returns (address);
    function isOpened(address processor, uint256 id) external view returns (bool);
    function open(address processor, uint256 id) external payable returns (address);
    function FEE() external view returns (uint256);
}

interface ISiteRegistry {
    function fileInfo(address container, string calldata path)
        external
        view
        returns (uint32 size, string memory contentType, bytes32 sha256Hash, uint40 updatedAt, uint256 chunkCount);
    function pathCount(address container) external view returns (uint256);
    function pathsRange(address container, uint256 from, uint256 count) external view returns (string[] memory);
    function putFile(address container, string calldata path, string calldata contentType, bytes32 sha, bytes calldata firstChunk) external;
    function appendChunk(address container, string calldata path, uint256 index, bytes calldata data) external;
    function removeFile(address container, string calldata path) external;
}

interface IDomainBinding {
    function monthlyFee() external view returns (uint256);
    function isContainerLive(address container) external view returns (bool);
    function bind(string calldata name, address container, uint256 months) external payable;
}

interface IProcessor {
    function ownerOf(uint256 id) external view returns (address);
}

/**
 * Publishes the DECAP web app (web/dist, packed by web/scripts/site-pack.ts) to X Layer DeWEB.
 *
 *  1. Opens the container of our circuit (one time, opener FEE, 0.08 OKB today).
 *  2. Writes every new or changed file to SiteRegistry, in 24,000-byte pieces. Unchanged files are skipped.
 *  3. Removes files that are on chain but no longer in the build.
 *  4. Binds the name <id>.2.<processor number>.tape (monthly fee is 0 on X Layer today).
 *
 * Safe to rerun: finished files are skipped, so an upload cut off by a power or network drop just continues.
 * The signer must hold the circuit NFT. Env: CIRCUIT_ID (default 1), PROCESSOR_NUMBER (default 491), MONTHS (default 12).
 */
contract PublishSite is Script {
    IOpener constant OPENER = IOpener(0x536adD8F30f03b69f6fbF29d425A816A0dC50106);
    ISiteRegistry constant SITES = ISiteRegistry(0xd6EFb7adCc9c83dC4924Ad56f6a8E4e969b9ADB6);
    IDomainBinding constant NAMES = IDomainBinding(0x68809Fd2fb343aA57D0aeB7f33Defe477c9666f9);
    address constant PROCESSOR = 0x4FEF0Bf92732Fb3b8EcD87b6BeB786a8E9BD3155;

    string[] paths;
    string[] types;
    bytes32[] shas;
    uint256[] sizes;
    uint256[] chunks;
    address container;

    function run() external {
        uint256 id = vm.envOr("CIRCUIT_ID", uint256(1));
        _load();
        container = OPENER.accountOf(PROCESSOR, id);
        bool opened = OPENER.isOpened(PROCESSOR, id);
        address holder = IProcessor(PROCESSOR).ownerOf(id);
        console.log("circuit", id, "container", container);
        console.log("holder", holder);

        vm.startBroadcast();
        require(msg.sender == holder, "signer does not hold the circuit NFT");
        if (!opened) {
            uint256 fee = OPENER.FEE();
            console.log("opening container, fee (wei):", fee);
            OPENER.open{value: fee}(PROCESSOR, id);
        }
        _writeFiles();
        if (opened) _removeStale();
        _bind(id);
        vm.stopBroadcast();
        console.log(string.concat("site: https://", vm.toString(id), "-2-", vm.toString(vm.envOr("PROCESSOR_NUMBER", uint256(491))), ".tapekit.org/"));
    }

    function _load() internal {
        string memory json = vm.readFile("site/manifest.json");
        paths = vm.parseJsonStringArray(json, ".paths");
        types = vm.parseJsonStringArray(json, ".types");
        shas = vm.parseJsonBytes32Array(json, ".shas");
        sizes = vm.parseJsonUintArray(json, ".sizes");
        chunks = vm.parseJsonUintArray(json, ".chunks");
    }

    function _writeFiles() internal {
        uint256 written;
        uint256 pieces;
        for (uint256 i = 0; i < paths.length; i++) {
            if (_same(i)) continue; // already on chain
            SITES.putFile(container, paths[i], types[i], shas[i], _piece(i, 0));
            for (uint256 c = 1; c < chunks[i]; c++) SITES.appendChunk(container, paths[i], c, _piece(i, c));
            written++;
            pieces += chunks[i];
            console.log("wrote", paths[i]);
        }
        console.log("files written:", written, "pieces:", pieces);
    }

    function _same(uint256 i) internal view returns (bool) {
        (uint32 size,, bytes32 sha,, uint256 count) = SITES.fileInfo(container, paths[i]);
        return count == chunks[i] && sha == shas[i] && size == sizes[i]; // a half-written file has fewer pieces
    }

    /// Remove files from older builds (hashed asset names change every build).
    function _removeStale() internal {
        uint256 n = SITES.pathCount(container);
        if (n == 0) return;
        string[] memory onChain = SITES.pathsRange(container, 0, n);
        for (uint256 j = 0; j < onChain.length; j++) {
            bool keep;
            for (uint256 i = 0; i < paths.length && !keep; i++) keep = keccak256(bytes(paths[i])) == keccak256(bytes(onChain[j]));
            if (!keep) {
                SITES.removeFile(container, onChain[j]);
                console.log("removed", onChain[j]);
            }
        }
    }

    function _bind(uint256 id) internal {
        if (NAMES.isContainerLive(container)) return;
        uint256 months = vm.envOr("MONTHS", uint256(12));
        string memory name = string.concat(vm.toString(id), ".2.", vm.toString(vm.envOr("PROCESSOR_NUMBER", uint256(491))), ".tape");
        uint256 cost = months * NAMES.monthlyFee();
        console.log("binding name, cost (wei):", cost);
        console.log(name);
        NAMES.bind{value: cost}(name, container, months);
    }

    function _piece(uint256 i, uint256 c) internal view returns (bytes memory) {
        return vm.readFileBinary(string.concat("site/chunks/", vm.toString(i), "_", vm.toString(c), ".bin"));
    }
}
