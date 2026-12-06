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
    error MainnetForbidden(uint256 chainId);
    error ChainNotAllowed(uint256 chainId);

    function assertTestnetOrLocal() internal view {
        uint256 cid = block.chainid;
        // Reject known EVM mainnet chain IDs unconditionally
        if (
            cid == 1 ||
            cid == 10 ||
            cid == 56 ||
            cid == 137 ||
            cid == 8453 ||
            cid == 42161
        ) {
            revert MainnetForbidden(cid);
        }

        // Allow local Anvil (31337) and standard Sanad testnets (Base Sepolia 84532, Polygon Amoy 80002, Sepolia 11155111)
        if (cid != 31337 && cid != 84532 && cid != 80002 && cid != 11155111) {
            revert ChainNotAllowed(cid);
        }
    }
}
