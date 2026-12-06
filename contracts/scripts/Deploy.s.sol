// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {SanadTrustRegistry} from "../src/SanadTrustRegistry.sol";
import {SanadMandateLedger} from "../src/SanadMandateLedger.sol";
import {ScriptVm, ChainGuard} from "./ChainGuard.sol";

contract Deploy {
    ScriptVm private constant vm =
        ScriptVm(address(uint160(uint256(keccak256("hevm cheat code")))));

    function run() external returns (SanadTrustRegistry registry, SanadMandateLedger ledger) {
        ChainGuard.assertTestnetOrLocal();

        uint256 deployerKey = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address deployer = vm.addr(deployerKey);
        address owner = vm.envOr("GOVERNANCE_ADDRESS", deployer);
        address relayer = vm.envOr("RELAYER_ADDRESS", deployer);

        vm.startBroadcast(deployerKey);
        registry = new SanadTrustRegistry(deployer);
        ledger = new SanadMandateLedger(deployer);
        ledger.setAuthorizedRecorder(relayer, true);

        if (owner != deployer) {
            registry.transferOwnership(owner);
            ledger.transferOwnership(owner);
        }
        vm.stopBroadcast();

        string memory networkName = _networkName(block.chainid);
        string memory json = string.concat(
            "{\n",
            '  "network": "', networkName, '",\n',
            '  "chainId": ', vm.toString(block.chainid), ',\n',
            '  "SanadTrustRegistry": "', vm.toString(address(registry)), '",\n',
            '  "SanadMandateLedger": "', vm.toString(address(ledger)), '"\n',
            "}\n"
        );

        vm.writeFile("../shared/deployments.json", json);
        vm.writeFile("../apps/web/public/deployments.json", json);
    }

    function _networkName(uint256 chainId) private pure returns (string memory) {
        if (chainId == 31337) return "anvil";
        if (chainId == 84532) return "base-sepolia";
        if (chainId == 80002) return "polygon-amoy";
        if (chainId == 11155111) return "sepolia";
        return "testnet";
    }
}
