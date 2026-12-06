// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {SanadTrustRegistry} from "../src/SanadTrustRegistry.sol";
import {ScriptVm, ChainGuard} from "./ChainGuard.sol";

contract RegisterEntities {
    ScriptVm private constant vm =
        ScriptVm(address(uint160(uint256(keccak256("hevm cheat code")))));

    function run() external {
        ChainGuard.assertTestnetOrLocal();

        uint256 ownerKey = vm.envUint("DEPLOYER_PRIVATE_KEY");
        SanadTrustRegistry registry = SanadTrustRegistry(vm.envAddress("REGISTRY_ADDRESS"));

        vm.startBroadcast(ownerKey);
        _registerIssuerFromEnv(registry, "ISSUER_1", "KycCredential");
        _registerIssuerFromEnv(registry, "ISSUER_2", "GigIncomeCredential");
        _registerIssuerFromEnv(registry, "ISSUER_3", "CashFlowCredential");

        _registerLenderFromEnv(registry, "LENDER_1", "lender-a");
        _registerLenderFromEnv(registry, "LENDER_2", "lender-b");
        vm.stopBroadcast();
    }

    function _registerIssuerFromEnv(
        SanadTrustRegistry registry,
        string memory prefix,
        string memory defaultSchemaName
    ) private {
        address issuerAddr = vm.envAddress(string.concat(prefix, "_ADDR"));
        if (registry.getIssuer(issuerAddr).registered) return;

        string memory did = vm.envString(string.concat(prefix, "_DID"));
        bytes32 keyHash = vm.envOr(
            string.concat(prefix, "_KEY_HASH"),
            keccak256(abi.encodePacked(issuerAddr))
        );
        bytes32 schemaHash = vm.envOr(
            string.concat(prefix, "_SCHEMA_HASH"),
            keccak256(bytes(defaultSchemaName))
        );
        registry.registerIssuer(issuerAddr, did, keyHash, schemaHash);
    }

    function _registerLenderFromEnv(
        SanadTrustRegistry registry,
        string memory prefix,
        string memory defaultIdName
    ) private {
        bytes32 lenderId = vm.envOr(
            string.concat(prefix, "_ID"),
            keccak256(bytes(defaultIdName))
        );
        if (registry.getLender(lenderId).registered) return;

        address lenderAddr = vm.envAddress(string.concat(prefix, "_ADDR"));
        string memory did = vm.envString(string.concat(prefix, "_DID"));
        registry.registerLender(lenderId, lenderAddr, did);
    }
}
