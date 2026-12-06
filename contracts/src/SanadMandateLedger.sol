// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";

/**
 * @title SanadMandateLedger
 * @notice EIP-712 borrower mandate registry and privacy-preserving disclosure receipt ledger.
 *         Stores only borrower address, commitment hashes, expiry, and revocation status (no PII).
 */
contract SanadMandateLedger is Ownable2Step, Pausable, EIP712 {
    struct Mandate {
        address borrower;
        uint256 maxAmount;
        uint256 maxEmi;
        bytes32 lendersHash;
        uint32 disclosureMask;
        uint256 nonce;
        uint64 expiry;
    }

    struct MandateRecord {
        address borrower;
        bytes32 mandateHash;
        uint64 expiry;
        bool revoked;
    }

    struct Acceptance {
        bytes32 mandateId;
        bytes32 offerHash;
        uint64 expiry;
        uint256 nonce;
    }

    bytes32 public constant MANDATE_TYPEHASH = keccak256(
        "Mandate(address borrower,uint256 maxAmount,uint256 maxEmi,bytes32 lendersHash,uint32 disclosureMask,uint256 nonce,uint64 expiry)"
    );

    bytes32 public constant ACCEPTANCE_TYPEHASH = keccak256(
        "Acceptance(bytes32 mandateId,bytes32 offerHash,uint64 expiry,uint256 nonce)"
    );

    bytes32 public constant REVOKE_MANDATE_TYPEHASH = keccak256(
        "RevokeMandate(bytes32 mandateId,uint256 nonce,uint64 expiry)"
    );

    mapping(address => uint256) public nonces;
    mapping(bytes32 => MandateRecord) private _mandates;
    mapping(address => bool) public authorizedRecorders;

    error InvalidBorrower();
    error InvalidNonce(uint256 provided, uint256 expected);
    error MandateExpired(uint64 expiry, uint256 currentTime);
    error InvalidSignature();
    error MandateAlreadyExists(bytes32 mandateId);
    error MandateNotFound(bytes32 mandateId);
    error MandateAlreadyRevoked(bytes32 mandateId);
    error UnauthorizedRevoker(address caller, address borrower);
    error UnauthorizedRecorder(address caller);
    error ZeroAddress();
    error ZeroHash();

    event MandateCreated(
        bytes32 indexed mandateId,
        address indexed borrower,
        bytes32 mandateHash,
        uint64 expiry,
        uint256 nonce
    );
    event MandateRevoked(bytes32 indexed mandateId, address indexed borrower);
    event DisclosureRecorded(
        bytes32 indexed mandateId,
        bytes32 indexed lenderId,
        bytes32 disclosureHash,
        uint64 timestamp
    );
    event AuthorizedRecorderUpdated(address indexed recorder, bool authorized);

    constructor(address initialOwner) Ownable(initialOwner) EIP712("Sanad", "1") {}

    function setAuthorizedRecorder(address recorder, bool authorized) external onlyOwner {
        if (recorder == address(0)) revert ZeroAddress();
        authorizedRecorders[recorder] = authorized;
        emit AuthorizedRecorderUpdated(recorder, authorized);
    }

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    function hashMandateStruct(Mandate calldata m) public pure returns (bytes32) {
        return keccak256(
            abi.encode(
                MANDATE_TYPEHASH,
                m.borrower,
                m.maxAmount,
                m.maxEmi,
                m.lendersHash,
                m.disclosureMask,
                m.nonce,
                m.expiry
            )
        );
    }

    function hashMandate(Mandate calldata m) public view returns (bytes32) {
        return _hashTypedDataV4(hashMandateStruct(m));
    }

    function hashAcceptanceStruct(Acceptance calldata a) public pure returns (bytes32) {
        return keccak256(
            abi.encode(
                ACCEPTANCE_TYPEHASH,
                a.mandateId,
                a.offerHash,
                a.expiry,
                a.nonce
            )
        );
    }

    function hashAcceptance(Acceptance calldata a) public view returns (bytes32) {
        return _hashTypedDataV4(hashAcceptanceStruct(a));
    }

    function hashRevokeMandate(
        bytes32 mandateId,
        uint256 nonce,
        uint64 expiry
    ) public view returns (bytes32) {
        bytes32 structHash = keccak256(
            abi.encode(REVOKE_MANDATE_TYPEHASH, mandateId, nonce, expiry)
        );
        return _hashTypedDataV4(structHash);
    }

    function createMandate(
        Mandate calldata m,
        bytes calldata sig
    ) external whenNotPaused returns (bytes32 mandateId) {
        if (m.borrower == address(0)) revert InvalidBorrower();

        uint256 expectedNonce = nonces[m.borrower];
        if (m.nonce != expectedNonce) revert InvalidNonce(m.nonce, expectedNonce);
        if (m.expiry <= block.timestamp) revert MandateExpired(m.expiry, block.timestamp);

        bytes32 mandateHash = hashMandateStruct(m);
        mandateId = _hashTypedDataV4(mandateHash);
        if (_mandates[mandateId].borrower != address(0)) revert MandateAlreadyExists(mandateId);

        address signer = ECDSA.recover(mandateId, sig);
        if (signer != m.borrower) revert InvalidSignature();

        nonces[m.borrower] = expectedNonce + 1;
        _mandates[mandateId] = MandateRecord({
            borrower: m.borrower,
            mandateHash: mandateHash,
            expiry: m.expiry,
            revoked: false
        });

        emit MandateCreated(mandateId, m.borrower, mandateHash, m.expiry, m.nonce);
    }

    function revokeMandate(bytes32 mandateId) external {
        MandateRecord storage record = _mandates[mandateId];
        if (record.borrower == address(0)) revert MandateNotFound(mandateId);
        if (msg.sender != record.borrower) revert UnauthorizedRevoker(msg.sender, record.borrower);
        if (record.revoked) revert MandateAlreadyRevoked(mandateId);

        record.revoked = true;
        emit MandateRevoked(mandateId, record.borrower);
    }

    function revokeMandateWithSig(
        bytes32 mandateId,
        uint256 nonce,
        uint64 expiry,
        bytes calldata sig
    ) external {
        MandateRecord storage record = _mandates[mandateId];
        if (record.borrower == address(0)) revert MandateNotFound(mandateId);
        if (record.revoked) revert MandateAlreadyRevoked(mandateId);
        if (expiry <= block.timestamp) revert MandateExpired(expiry, block.timestamp);

        uint256 expectedNonce = nonces[record.borrower];
        if (nonce != expectedNonce) revert InvalidNonce(nonce, expectedNonce);

        bytes32 digest = hashRevokeMandate(mandateId, nonce, expiry);
        address signer = ECDSA.recover(digest, sig);
        if (signer != record.borrower) revert InvalidSignature();

        nonces[record.borrower] = expectedNonce + 1;
        record.revoked = true;
        emit MandateRevoked(mandateId, record.borrower);
    }

    function recordDisclosure(
        bytes32 mandateId,
        bytes32 lenderId,
        bytes32 disclosureHash
    ) external whenNotPaused {
        if (!authorizedRecorders[msg.sender]) revert UnauthorizedRecorder(msg.sender);
        if (lenderId == bytes32(0) || disclosureHash == bytes32(0)) revert ZeroHash();

        MandateRecord storage record = _mandates[mandateId];
        if (record.borrower == address(0)) revert MandateNotFound(mandateId);
        if (record.revoked) revert MandateAlreadyRevoked(mandateId);
        if (record.expiry <= block.timestamp) revert MandateExpired(record.expiry, block.timestamp);

        emit DisclosureRecorded(mandateId, lenderId, disclosureHash, uint64(block.timestamp));
    }

    function isMandateActive(bytes32 mandateId) external view returns (bool) {
        MandateRecord storage record = _mandates[mandateId];
        return record.borrower != address(0) && !record.revoked && record.expiry > block.timestamp;
    }

    function getMandate(bytes32 mandateId) external view returns (MandateRecord memory) {
        return _mandates[mandateId];
    }

    function domainSeparator() external view returns (bytes32) {
        return _domainSeparatorV4();
    }
}
