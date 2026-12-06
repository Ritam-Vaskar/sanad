// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {SanadTrustRegistry} from "../src/SanadTrustRegistry.sol";
import {SanadMandateLedger} from "../src/SanadMandateLedger.sol";

interface Vm {
    function addr(uint256 privateKey) external pure returns (address);
    function sign(uint256 privateKey, bytes32 digest) external pure returns (uint8 v, bytes32 r, bytes32 s);
    function prank(address msgSender) external;
    function startPrank(address msgSender) external;
    function stopPrank() external;
    function warp(uint256 newTimestamp) external;
    function expectRevert() external;
    function expectRevert(bytes4 revertSelector) external;
    function expectRevert(bytes calldata revertData) external;
    function expectEmit(bool checkTopic1, bool checkTopic2, bool checkTopic3, bool checkData) external;
    function assume(bool condition) external pure;
}

contract SanadContractsTest {
    Vm private constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    SanadTrustRegistry private registry;
    SanadMandateLedger private ledger;

    uint256 private constant OWNER_PK = 0x1111;
    uint256 private constant BORROWER_PK = 0x2222;
    uint256 private constant ATTACKER_PK = 0x3333;
    uint256 private constant ISSUER_PK = 0x4444;
    uint256 private constant RECORDER_PK = 0x5555;

    address private owner;
    address private borrower;
    address private attacker;
    address private issuer;
    address private recorder;

    function setUp() public {
        owner = vm.addr(OWNER_PK);
        borrower = vm.addr(BORROWER_PK);
        attacker = vm.addr(ATTACKER_PK);
        issuer = vm.addr(ISSUER_PK);
        recorder = vm.addr(RECORDER_PK);

        vm.warp(1_700_000_000);
        registry = new SanadTrustRegistry(owner);
        ledger = new SanadMandateLedger(owner);

        vm.prank(owner);
        ledger.setAuthorizedRecorder(recorder, true);
    }

    function _defaultMandate(uint256 nonce, uint64 expiry) internal view returns (SanadMandateLedger.Mandate memory) {
        return SanadMandateLedger.Mandate({
            borrower: borrower,
            maxAmount: 50_000,
            maxEmi: 3_000,
            lendersHash: keccak256("lender-a,lender-b"),
            disclosureMask: 23,
            nonce: nonce,
            expiry: expiry
        });
    }

    function _signMandate(
        uint256 privateKey,
        SanadMandateLedger.Mandate memory m
    ) internal view returns (bytes memory) {
        bytes32 digest = ledger.hashMandate(m);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(privateKey, digest);
        return abi.encodePacked(r, s, v);
    }

    function _signRevoke(
        uint256 privateKey,
        bytes32 mandateId,
        uint256 nonce,
        uint64 expiry
    ) internal view returns (bytes memory) {
        bytes32 digest = ledger.hashRevokeMandate(mandateId, nonce, expiry);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(privateKey, digest);
        return abi.encodePacked(r, s, v);
    }

    function test_validMandateCreation() public {
        uint64 expiry = uint64(block.timestamp + 1 hours);
        SanadMandateLedger.Mandate memory m = _defaultMandate(0, expiry);
        bytes memory sig = _signMandate(BORROWER_PK, m);

        bytes32 expectedId = ledger.hashMandate(m);
        bytes32 expectedStructHash = ledger.hashMandateStruct(m);

        vm.expectEmit(true, true, false, true);
        emit SanadMandateLedger.MandateCreated(expectedId, borrower, expectedStructHash, expiry, 0);

        bytes32 mandateId = ledger.createMandate(m, sig);
        assert(mandateId == expectedId);
        assert(ledger.isMandateActive(mandateId));
        assert(ledger.nonces(borrower) == 1);

        SanadMandateLedger.MandateRecord memory rec = ledger.getMandate(mandateId);
        assert(rec.borrower == borrower);
        assert(rec.mandateHash == expectedStructHash);
        assert(rec.expiry == expiry);
        assert(!rec.revoked);
    }

    function test_createMandateRevertsOnWrongSigner() public {
        uint64 expiry = uint64(block.timestamp + 1 hours);
        SanadMandateLedger.Mandate memory m = _defaultMandate(0, expiry);
        bytes memory wrongSig = _signMandate(ATTACKER_PK, m);

        vm.expectRevert(SanadMandateLedger.InvalidSignature.selector);
        ledger.createMandate(m, wrongSig);
    }

    function test_createMandateRevertsOnReplayedNonce() public {
        uint64 expiry = uint64(block.timestamp + 1 hours);
        SanadMandateLedger.Mandate memory m = _defaultMandate(0, expiry);
        bytes memory sig = _signMandate(BORROWER_PK, m);

        ledger.createMandate(m, sig);

        vm.expectRevert(abi.encodeWithSelector(SanadMandateLedger.InvalidNonce.selector, 0, 1));
        ledger.createMandate(m, sig);
    }

    function test_createMandateRevertsWhenExpired() public {
        uint64 pastExpiry = uint64(block.timestamp);
        SanadMandateLedger.Mandate memory m = _defaultMandate(0, pastExpiry);
        bytes memory sig = _signMandate(BORROWER_PK, m);

        vm.expectRevert(abi.encodeWithSelector(SanadMandateLedger.MandateExpired.selector, pastExpiry, block.timestamp));
        ledger.createMandate(m, sig);
    }

    function test_expiredMandateBecomesInactiveAndBlocksDisclosure() public {
        uint64 expiry = uint64(block.timestamp + 1 hours);
        SanadMandateLedger.Mandate memory m = _defaultMandate(0, expiry);
        bytes memory sig = _signMandate(BORROWER_PK, m);
        bytes32 mandateId = ledger.createMandate(m, sig);

        assert(ledger.isMandateActive(mandateId));

        vm.warp(expiry);
        assert(!ledger.isMandateActive(mandateId));

        bytes32 lenderId = keccak256("lender-a");
        bytes32 disclosureHash = keccak256("commitment-1");
        vm.prank(recorder);
        vm.expectRevert(abi.encodeWithSelector(SanadMandateLedger.MandateExpired.selector, expiry, expiry));
        ledger.recordDisclosure(mandateId, lenderId, disclosureHash);
    }

    function test_revokeThenRecordDisclosureReverts() public {
        uint64 expiry = uint64(block.timestamp + 1 hours);
        SanadMandateLedger.Mandate memory m = _defaultMandate(0, expiry);
        bytes memory sig = _signMandate(BORROWER_PK, m);
        bytes32 mandateId = ledger.createMandate(m, sig);

        vm.prank(attacker);
        vm.expectRevert(abi.encodeWithSelector(SanadMandateLedger.UnauthorizedRevoker.selector, attacker, borrower));
        ledger.revokeMandate(mandateId);

        vm.expectEmit(true, true, false, true);
        emit SanadMandateLedger.MandateRevoked(mandateId, borrower);
        vm.prank(borrower);
        ledger.revokeMandate(mandateId);

        assert(!ledger.isMandateActive(mandateId));

        bytes32 lenderId = keccak256("lender-a");
        bytes32 disclosureHash = keccak256("commitment-1");
        vm.prank(recorder);
        vm.expectRevert(abi.encodeWithSelector(SanadMandateLedger.MandateAlreadyRevoked.selector, mandateId));
        ledger.recordDisclosure(mandateId, lenderId, disclosureHash);
    }

    function test_revokeMandateWithSigForRelayer() public {
        uint64 expiry = uint64(block.timestamp + 1 hours);
        SanadMandateLedger.Mandate memory m = _defaultMandate(0, expiry);
        bytes32 mandateId = ledger.createMandate(m, _signMandate(BORROWER_PK, m));

        uint64 revokeExpiry = uint64(block.timestamp + 10 minutes);
        bytes memory badSig = _signRevoke(ATTACKER_PK, mandateId, 1, revokeExpiry);
        vm.expectRevert(SanadMandateLedger.InvalidSignature.selector);
        ledger.revokeMandateWithSig(mandateId, 1, revokeExpiry, badSig);

        bytes memory revokeSig = _signRevoke(BORROWER_PK, mandateId, 1, revokeExpiry);
        vm.prank(attacker); // any relayer can submit the borrower's signature
        ledger.revokeMandateWithSig(mandateId, 1, revokeExpiry, revokeSig);

        assert(!ledger.isMandateActive(mandateId));
        assert(ledger.nonces(borrower) == 2);
    }

    function test_unauthorisedRecorderRevertsAndAuthorisedSucceeds() public {
        uint64 expiry = uint64(block.timestamp + 1 hours);
        SanadMandateLedger.Mandate memory m = _defaultMandate(0, expiry);
        bytes32 mandateId = ledger.createMandate(m, _signMandate(BORROWER_PK, m));

        bytes32 lenderId = keccak256("lender-a");
        bytes32 disclosureHash = keccak256("commitment-1");

        vm.prank(attacker);
        vm.expectRevert(abi.encodeWithSelector(SanadMandateLedger.UnauthorizedRecorder.selector, attacker));
        ledger.recordDisclosure(mandateId, lenderId, disclosureHash);

        vm.expectEmit(true, true, false, true);
        emit SanadMandateLedger.DisclosureRecorded(mandateId, lenderId, disclosureHash, uint64(block.timestamp));
        vm.prank(recorder);
        ledger.recordDisclosure(mandateId, lenderId, disclosureHash);
    }

    function test_pauseBlocksCreateAndRecordButAllowsRevoke() public {
        uint64 expiry = uint64(block.timestamp + 1 hours);
        SanadMandateLedger.Mandate memory m0 = _defaultMandate(0, expiry);
        bytes32 mandateId = ledger.createMandate(m0, _signMandate(BORROWER_PK, m0));

        vm.prank(owner);
        ledger.pause();

        SanadMandateLedger.Mandate memory m1 = _defaultMandate(1, expiry);
        bytes memory sig1 = _signMandate(BORROWER_PK, m1);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        ledger.createMandate(m1, sig1);

        vm.prank(recorder);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        ledger.recordDisclosure(mandateId, keccak256("lender-a"), keccak256("hash"));

        // Borrower can always revoke even while paused
        vm.prank(borrower);
        ledger.revokeMandate(mandateId);
        assert(!ledger.isMandateActive(mandateId));
    }

    function test_registryAccessControlAndStatusRoot() public {
        bytes32 keyHash = keccak256("issuer-key");
        bytes32 schemaHash = keccak256("kyc-schema");
        bytes32 lenderId = keccak256("lender-a");
        address lenderAddr = address(0x9999);

        // Non-owner cannot register issuer or lender
        vm.prank(attacker);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, attacker));
        registry.registerIssuer(issuer, "did:web:kyc.sanad.demo", keyHash, schemaHash);

        vm.prank(attacker);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, attacker));
        registry.registerLender(lenderId, lenderAddr, "did:web:quickrepair.sanad.demo");

        // Owner registers issuer and lender
        vm.startPrank(owner);
        registry.registerIssuer(issuer, "did:web:kyc.sanad.demo", keyHash, schemaHash);
        registry.registerLender(lenderId, lenderAddr, "did:web:quickrepair.sanad.demo");
        vm.stopPrank();

        assert(registry.isIssuerActive(issuer));
        assert(registry.isLenderActive(lenderId));
        assert(registry.getIssuerCount() == 1);
        assert(registry.getLenderCount() == 1);

        // Non-owner cannot toggle active flags
        vm.prank(attacker);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, attacker));
        registry.setIssuerActive(issuer, false);

        vm.prank(attacker);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, attacker));
        registry.setLenderActive(lenderId, false);

        // Outsider cannot update status root
        bytes32 root1 = keccak256("status-root-1");
        vm.prank(attacker);
        vm.expectRevert(abi.encodeWithSelector(SanadTrustRegistry.UnauthorizedStatusUpdater.selector, attacker, issuer));
        registry.updateStatusRoot(issuer, root1);

        // Issuer itself can update its own status root
        vm.prank(issuer);
        registry.updateStatusRoot(issuer, root1);
        assert(registry.getStatusRoot(issuer) == root1);

        // Owner can also update status root
        bytes32 root2 = keccak256("status-root-2");
        vm.prank(owner);
        registry.updateStatusRoot(issuer, root2);
        assert(registry.getStatusRoot(issuer) == root2);

        // Owner can deactivate issuer and lender
        vm.startPrank(owner);
        registry.setIssuerActive(issuer, false);
        registry.setLenderActive(lenderId, false);
        vm.stopPrank();

        assert(!registry.isIssuerActive(issuer));
        assert(!registry.isLenderActive(lenderId));
    }

    function testFuzz_createMandateNonceAndExpiry(uint64 deltaExpiry) public {
        vm.assume(deltaExpiry > 0 && deltaExpiry < 365 days);
        uint64 expiry = uint64(block.timestamp) + deltaExpiry;
        uint256 currentNonce = ledger.nonces(borrower);

        SanadMandateLedger.Mandate memory m = _defaultMandate(currentNonce, expiry);
        bytes memory sig = _signMandate(BORROWER_PK, m);
        bytes32 mandateId = ledger.createMandate(m, sig);

        assert(ledger.isMandateActive(mandateId));
        assert(ledger.nonces(borrower) == currentNonce + 1);
    }

    function testFuzz_recordDisclosureOnlyAuthorizedRecorder(address caller) public {
        vm.assume(caller != recorder && caller != address(0));
        uint64 expiry = uint64(block.timestamp + 1 hours);
        SanadMandateLedger.Mandate memory m = _defaultMandate(0, expiry);
        bytes32 mandateId = ledger.createMandate(m, _signMandate(BORROWER_PK, m));

        vm.prank(caller);
        vm.expectRevert(abi.encodeWithSelector(SanadMandateLedger.UnauthorizedRecorder.selector, caller));
        ledger.recordDisclosure(mandateId, keccak256("lender-a"), keccak256("commitment"));
    }
}
