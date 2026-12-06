// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {SanadTrustRegistry} from "../src/SanadTrustRegistry.sol";
import {SanadMandateLedger} from "../src/SanadMandateLedger.sol";
import {ChainGuard} from "../scripts/ChainGuard.sol";

interface Vm {
    function addr(uint256 privateKey) external pure returns (address);
    function sign(uint256 privateKey, bytes32 digest) external pure returns (uint8 v, bytes32 r, bytes32 s);
    function prank(address msgSender) external;
    function startPrank(address msgSender) external;
    function stopPrank() external;
    function warp(uint256 newTimestamp) external;
    function chainId(uint256 newChainId) external;
    function etch(address target, bytes calldata newRuntimeBytecode) external;
    function setEnv(string calldata name, string calldata value) external;
    function expectRevert() external;
    function expectRevert(bytes4 revertSelector) external;
    function expectRevert(bytes calldata revertData) external;
    function expectEmit(bool checkTopic1, bool checkTopic2, bool checkTopic3, bool checkData) external;
    function assume(bool condition) external pure;
    function writeFile(string calldata path, string calldata data) external;
    function toString(bytes32 value) external pure returns (string memory);
}

contract ChainGuardHarness {
    function check() external view {
        ChainGuard.assertTestnetOrLocal();
    }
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
        vm.prank(attacker);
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

        vm.prank(borrower);
        ledger.revokeMandate(mandateId);
        assert(!ledger.isMandateActive(mandateId));
    }

    function test_twoStepOwnershipTransfer() public {
        address nextOwner = address(0xBEEF);

        vm.prank(owner);
        registry.transferOwnership(nextOwner);
        assert(registry.owner() == owner);
        assert(registry.pendingOwner() == nextOwner);

        vm.prank(attacker);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, attacker));
        registry.acceptOwnership();

        vm.prank(nextOwner);
        registry.acceptOwnership();
        assert(registry.owner() == nextOwner);

        vm.prank(owner);
        ledger.transferOwnership(nextOwner);
        assert(ledger.owner() == owner);
        assert(ledger.pendingOwner() == nextOwner);

        vm.prank(nextOwner);
        ledger.acceptOwnership();
        assert(ledger.owner() == nextOwner);
    }

    function test_registryAccessControlAndStatusRoot() public {
        bytes32 keyHash = keccak256("issuer-key");
        bytes32 schemaHash = keccak256("kyc-schema");
        bytes32 lenderId = keccak256("lender-a");
        address lenderAddr = address(0x9999);

        vm.prank(attacker);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, attacker));
        registry.registerIssuer(issuer, "did:web:kyc.sanad.demo", keyHash, schemaHash);

        vm.prank(attacker);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, attacker));
        registry.registerLender(lenderId, lenderAddr, "did:web:quickrepair.sanad.demo");

        vm.startPrank(owner);
        registry.registerIssuer(issuer, "did:web:kyc.sanad.demo", keyHash, schemaHash);
        registry.registerLender(lenderId, lenderAddr, "did:web:quickrepair.sanad.demo");
        vm.stopPrank();

        assert(registry.isIssuerActive(issuer));
        assert(registry.isLenderActive(lenderId));
        assert(registry.getIssuerCount() == 1);
        assert(registry.getLenderCount() == 1);

        vm.prank(attacker);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, attacker));
        registry.setIssuerActive(issuer, false);

        vm.prank(attacker);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, attacker));
        registry.setLenderActive(lenderId, false);

        bytes32 root1 = keccak256("status-root-1");
        vm.prank(attacker);
        vm.expectRevert(abi.encodeWithSelector(SanadTrustRegistry.UnauthorizedStatusUpdater.selector, attacker, issuer));
        registry.updateStatusRoot(issuer, root1);

        vm.prank(issuer);
        registry.updateStatusRoot(issuer, root1);
        assert(registry.getStatusRoot(issuer) == root1);

        bytes32 root2 = keccak256("status-root-2");
        vm.prank(owner);
        registry.updateStatusRoot(issuer, root2);
        assert(registry.getStatusRoot(issuer) == root2);

        vm.startPrank(owner);
        registry.setIssuerActive(issuer, false);
        registry.setLenderActive(lenderId, false);
        vm.stopPrank();

        assert(!registry.isIssuerActive(issuer));
        assert(!registry.isLenderActive(lenderId));
    }

    function test_chainGuardRejectsMainnetAndUnknownChains() public {
        ChainGuardHarness guard = new ChainGuardHarness();

        vm.chainId(84532);
        guard.check();

        vm.chainId(31337);
        guard.check();

        vm.chainId(1);
        vm.expectRevert(abi.encodeWithSelector(ChainGuard.MainnetForbidden.selector, 1));
        guard.check();

        vm.chainId(8453);
        vm.expectRevert(abi.encodeWithSelector(ChainGuard.MainnetForbidden.selector, 8453));
        guard.check();

        vm.chainId(999999);
        vm.expectRevert(abi.encodeWithSelector(ChainGuard.ChainNotAllowed.selector, 999999));
        guard.check();

        vm.chainId(31337);
        vm.setEnv("ALLOWED_CHAIN_IDS", "31337,999999");
        vm.expectRevert(abi.encodeWithSelector(ChainGuard.ChainNotAllowed.selector, 999999));
        guard.check();

        vm.setEnv("ALLOWED_CHAIN_IDS", "31337,8453");
        vm.expectRevert(abi.encodeWithSelector(ChainGuard.MainnetForbidden.selector, 8453));
        guard.check();

        vm.setEnv("ALLOWED_CHAIN_IDS", "31337");
    }

    function test_computeAndWriteEip712Vectors() public {
        address vectorContract = address(0x1111111111111111111111111111111111111111);
        vm.chainId(84532);
        vm.etch(vectorContract, address(ledger).code);
        SanadMandateLedger vectorLedger = SanadMandateLedger(vectorContract);

        bytes32 expectedDomainSeparator = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("Sanad"),
                keccak256("1"),
                uint256(84532),
                vectorContract
            )
        );
        assert(vectorLedger.domainSeparator() == expectedDomainSeparator);

        SanadMandateLedger.Mandate memory m1 = SanadMandateLedger.Mandate({
            borrower: 0xaAaAaAaaAaAaAaaAaAAAAAAAAaaaAaAaAaaAaaAa,
            maxAmount: 50000,
            maxEmi: 3000,
            lendersHash: 0x1111111111111111111111111111111111111111111111111111111111111111,
            disclosureMask: 23,
            nonce: 1,
            expiry: 1893456000
        });
        SanadMandateLedger.Mandate memory m2 = SanadMandateLedger.Mandate({
            borrower: 0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB,
            maxAmount: 10000,
            maxEmi: 500,
            lendersHash: 0x2222222222222222222222222222222222222222222222222222222222222222,
            disclosureMask: 7,
            nonce: 42,
            expiry: 1893459600
        });
        SanadMandateLedger.Mandate memory m3 = SanadMandateLedger.Mandate({
            borrower: 0xCcCCccccCCCCcCCCCCCcCcCccCcCCCcCcccccccC,
            maxAmount: 100000,
            maxEmi: 10000,
            lendersHash: 0x3333333333333333333333333333333333333333333333333333333333333333,
            disclosureMask: 31,
            nonce: 987654321,
            expiry: 1893463200
        });

        SanadMandateLedger.Acceptance memory a1 = SanadMandateLedger.Acceptance({
            mandateId: 0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa,
            offerHash: 0x1111111111111111111111111111111111111111111111111111111111111111,
            expiry: 1893456060,
            nonce: 1
        });
        SanadMandateLedger.Acceptance memory a2 = SanadMandateLedger.Acceptance({
            mandateId: 0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb,
            offerHash: 0x2222222222222222222222222222222222222222222222222222222222222222,
            expiry: 1893459660,
            nonce: 2
        });
        SanadMandateLedger.Acceptance memory a3 = SanadMandateLedger.Acceptance({
            mandateId: 0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc,
            offerHash: 0x3333333333333333333333333333333333333333333333333333333333333333,
            expiry: 1893463260,
            nonce: 9007199254740991
        });

        bytes32 dm1 = vectorLedger.hashMandate(m1);
        bytes32 dm2 = vectorLedger.hashMandate(m2);
        bytes32 dm3 = vectorLedger.hashMandate(m3);
        bytes32 da1 = vectorLedger.hashAcceptance(a1);
        bytes32 da2 = vectorLedger.hashAcceptance(a2);
        bytes32 da3 = vectorLedger.hashAcceptance(a3);

        assert(dm1 == 0x93b39ba1178349484eaa572553d745313fbb95bb18c51d5156d064fd09f511fc);
        assert(dm2 == 0x33ab1f0247b29eb0297d691d211a3af868f3c128004defc987bd36dcda3389a2);
        assert(dm3 == 0xbf5470046f61d749cdb7c2cf34f1b8129db3a58f2607ef94fa05c3fa22e9efb7);
        assert(da1 == 0xad545235a8d72b93d8e839bdc9237f6ec48573e897c276fcd4e0061bd2dc347a);
        assert(da2 == 0xa2b1f9ae94db540f848913b91d8016c05a665b91591c227dd98331268e34289e);
        assert(da3 == 0x3c891c6caeaa7157a9ff8b0e8639285f426af5588f7c829dc0ca2d1c32deed8c);
        assert(dm1 == keccak256(abi.encodePacked("\x19\x01", expectedDomainSeparator, vectorLedger.hashMandateStruct(m1))));
        assert(da1 == keccak256(abi.encodePacked("\x19\x01", expectedDomainSeparator, vectorLedger.hashAcceptanceStruct(a1))));

        string memory partMandates = string.concat(
            '{\n',
            '  "domain": {\n',
            '    "name": "Sanad",\n',
            '    "version": "1",\n',
            '    "chainId": 84532,\n',
            '    "verifyingContract": "0x1111111111111111111111111111111111111111"\n',
            '  },\n',
            '  "mandates": [\n',
            '    {\n',
            '      "name": "borrower-basic",\n',
            '      "message": {\n',
            '        "borrower": "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",\n',
            '        "maxAmount": "50000",\n',
            '        "maxEmi": "3000",\n',
            '        "lendersHash": "0x1111111111111111111111111111111111111111111111111111111111111111",\n',
            '        "disclosureMask": 23,\n',
            '        "nonce": "1",\n',
            '        "expiry": "1893456000"\n',
            '      },\n',
            '      "expectedDigest": "', vm.toString(dm1), '"\n',
            '    },\n',
            '    {\n',
            '      "name": "minimum-amount",\n',
            '      "message": {\n',
            '        "borrower": "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",\n',
            '        "maxAmount": "10000",\n',
            '        "maxEmi": "500",\n',
            '        "lendersHash": "0x2222222222222222222222222222222222222222222222222222222222222222",\n',
            '        "disclosureMask": 7,\n',
            '        "nonce": "42",\n',
            '        "expiry": "1893459600"\n',
            '      },\n',
            '      "expectedDigest": "', vm.toString(dm2), '"\n',
            '    },\n',
            '    {\n',
            '      "name": "maximum-amount",\n',
            '      "message": {\n',
            '        "borrower": "0xcccccccccccccccccccccccccccccccccccccccc",\n',
            '        "maxAmount": "100000",\n',
            '        "maxEmi": "10000",\n',
            '        "lendersHash": "0x3333333333333333333333333333333333333333333333333333333333333333",\n',
            '        "disclosureMask": 31,\n',
            '        "nonce": "987654321",\n',
            '        "expiry": "1893463200"\n',
            '      },\n',
            '      "expectedDigest": "', vm.toString(dm3), '"\n',
            '    }\n',
            '  ],\n'
        );

        string memory partAcceptances = string.concat(
            '  "acceptances": [\n',
            '    {\n',
            '      "name": "accepted-offer-a",\n',
            '      "message": {\n',
            '        "mandateId": "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",\n',
            '        "offerHash": "0x1111111111111111111111111111111111111111111111111111111111111111",\n',
            '        "expiry": "1893456060",\n',
            '        "nonce": "1"\n',
            '      },\n',
            '      "expectedDigest": "', vm.toString(da1), '"\n',
            '    },\n',
            '    {\n',
            '      "name": "accepted-offer-b",\n',
            '      "message": {\n',
            '        "mandateId": "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",\n',
            '        "offerHash": "0x2222222222222222222222222222222222222222222222222222222222222222",\n',
            '        "expiry": "1893459660",\n',
            '        "nonce": "2"\n',
            '      },\n',
            '      "expectedDigest": "', vm.toString(da2), '"\n',
            '    },\n',
            '    {\n',
            '      "name": "accepted-high-value",\n',
            '      "message": {\n',
            '        "mandateId": "0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",\n',
            '        "offerHash": "0x3333333333333333333333333333333333333333333333333333333333333333",\n',
            '        "expiry": "1893463260",\n',
            '        "nonce": "9007199254740991"\n',
            '      },\n',
            '      "expectedDigest": "', vm.toString(da3), '"\n',
            '    }\n',
            '  ],\n',
            '  "note": "Expected EIP-712 digests computed and verified against SanadMandateLedger Solidity EIP712 implementation."\n',
            '}\n'
        );

        vm.writeFile("../shared/test-vectors/eip712.json", string.concat(partMandates, partAcceptances));
    }

    function testFuzz_createMandateRandomExpiryAndNonce(uint64 expiry, uint256 wrongNonce) public {
        uint256 currentNonce = ledger.nonces(borrower);
        vm.assume(wrongNonce != currentNonce);

        if (expiry <= block.timestamp) {
            SanadMandateLedger.Mandate memory expiredMandate = _defaultMandate(currentNonce, expiry);
            bytes memory expiredSig = _signMandate(BORROWER_PK, expiredMandate);
            vm.expectRevert(
                abi.encodeWithSelector(SanadMandateLedger.MandateExpired.selector, expiry, block.timestamp)
            );
            ledger.createMandate(expiredMandate, expiredSig);
            return;
        }

        SanadMandateLedger.Mandate memory badNonceMandate = _defaultMandate(wrongNonce, expiry);
        bytes memory badNonceSig = _signMandate(BORROWER_PK, badNonceMandate);
        vm.expectRevert(
            abi.encodeWithSelector(SanadMandateLedger.InvalidNonce.selector, wrongNonce, currentNonce)
        );
        ledger.createMandate(badNonceMandate, badNonceSig);

        SanadMandateLedger.Mandate memory validMandate = _defaultMandate(currentNonce, expiry);
        bytes memory validSig = _signMandate(BORROWER_PK, validMandate);
        bytes32 mandateId = ledger.createMandate(validMandate, validSig);

        assert(ledger.isMandateActive(mandateId));
        assert(ledger.nonces(borrower) == currentNonce + 1);
    }

    function testFuzz_recordDisclosureAuthorisation(address caller, bytes32 disclosureHash) public {
        vm.assume(caller != address(0) && caller != recorder);
        vm.assume(disclosureHash != bytes32(0));

        uint64 expiry = uint64(block.timestamp + 1 hours);
        SanadMandateLedger.Mandate memory m = _defaultMandate(0, expiry);
        bytes32 mandateId = ledger.createMandate(m, _signMandate(BORROWER_PK, m));
        bytes32 lenderId = keccak256("lender-a");

        vm.prank(caller);
        vm.expectRevert(abi.encodeWithSelector(SanadMandateLedger.UnauthorizedRecorder.selector, caller));
        ledger.recordDisclosure(mandateId, lenderId, disclosureHash);

        vm.prank(recorder);
        ledger.recordDisclosure(mandateId, lenderId, disclosureHash);
    }
}
