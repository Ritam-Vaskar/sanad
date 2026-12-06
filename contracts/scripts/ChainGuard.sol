// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface ScriptVm {
    function envUint(string calldata name) external view returns (uint256);
    function envOr(string calldata name, uint256 defaultValue) external view returns (uint256);
    function envOr(string calldata name, address defaultValue) external view returns (address);
    function envOr(string calldata name, string calldata defaultValue) external view returns (string memory);
    function envOr(string calldata name, bytes32 defaultValue) external view returns (bytes32);
    function envAddress(string calldata name) external view returns (address);
    function envString(string calldata name) external view returns (string memory);
    function addr(uint256 privateKey) external pure returns (address);
    function startBroadcast(uint256 privateKey) external;
    function stopBroadcast() external;
    function writeFile(string calldata path, string calldata data) external;
    function toString(address value) external pure returns (string memory);
    function toString(uint256 value) external pure returns (string memory);
}

library ChainGuard {
    ScriptVm private constant vm =
        ScriptVm(address(uint160(uint256(keccak256("hevm cheat code")))));

    error MainnetForbidden(uint256 chainId);
    error ChainNotAllowed(uint256 chainId);
    error InvalidAllowlist();

    function isMainnet(uint256 cid) internal pure returns (bool) {
        return cid == 1 || cid == 10 || cid == 56 || cid == 137 || cid == 8453 || cid == 42161;
    }

    function isSupportedChain(uint256 cid) internal pure returns (bool) {
        return cid == 31337 || cid == 84532 || cid == 80002 || cid == 11155111;
    }

    function assertTestnetOrLocal() internal view {
        uint256 cid = block.chainid;
        if (isMainnet(cid)) revert MainnetForbidden(cid);

        string memory rawAllowlist = vm.envOr("ALLOWED_CHAIN_IDS", string("31337,84532,80002,11155111"));
        bytes memory data = bytes(rawAllowlist);
        if (data.length == 0) revert InvalidAllowlist();

        bool matched = false;
        uint256 current = 0;
        bool hasDigits = false;

        for (uint256 i = 0; i <= data.length; i++) {
            bytes1 ch = i < data.length ? data[i] : bytes1(",");
            if (ch == ",") {
                if (!hasDigits || current == 0) revert InvalidAllowlist();
                if (isMainnet(current)) revert MainnetForbidden(current);
                if (!isSupportedChain(current)) revert ChainNotAllowed(current);
                if (current == cid) matched = true;
                current = 0;
                hasDigits = false;
            } else if (ch == " " || ch == "\t") {
                continue;
            } else if (ch >= "0" && ch <= "9") {
                current = current * 10 + uint8(ch) - 48;
                hasDigits = true;
            } else {
                revert InvalidAllowlist();
            }
        }

        if (!matched) revert ChainNotAllowed(cid);
    }
}
