// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";

/**
 * @title SanadTrustRegistry
 * @notice Governance registry for trusted issuers, trusted lenders, and issuer status roots.
 *         Stores only public keys, DIDs, schema/key commitments, and status list roots (no PII).
 */
contract SanadTrustRegistry is Ownable2Step {
    struct Issuer {
        string did;
        bytes32 keyHash;
        bytes32 schemaHash;
        bytes32 statusRoot;
        bool active;
        bool registered;
    }

    struct Lender {
        address lenderAddr;
        string did;
        bool active;
        bool registered;
    }

    mapping(address => Issuer) private _issuers;
    address[] private _issuerList;

    mapping(bytes32 => Lender) private _lenders;
    bytes32[] private _lenderList;

    error ZeroAddress();
    error ZeroId();
    error EmptyDid();
    error IssuerAlreadyRegistered(address issuer);
    error IssuerNotRegistered(address issuer);
    error LenderAlreadyRegistered(bytes32 lenderId);
    error LenderNotRegistered(bytes32 lenderId);
    error UnauthorizedStatusUpdater(address caller, address issuer);

    event IssuerRegistered(
        address indexed issuerKeyAddr,
        string did,
        bytes32 keyHash,
        bytes32 schemaHash
    );
    event IssuerActiveChanged(address indexed issuerKeyAddr, bool active);
    event LenderRegistered(bytes32 indexed lenderId, address indexed lenderAddr, string did);
    event LenderActiveChanged(bytes32 indexed lenderId, bool active);
    event StatusRootUpdated(address indexed issuer, bytes32 indexed root, address indexed updatedBy);

    constructor(address initialOwner) Ownable(initialOwner) {}

    function registerIssuer(
        address issuerKeyAddr,
        string calldata did,
        bytes32 keyHash,
        bytes32 schemaHash
    ) external onlyOwner {
        if (issuerKeyAddr == address(0)) revert ZeroAddress();
        if (bytes(did).length == 0) revert EmptyDid();
        if (_issuers[issuerKeyAddr].registered) revert IssuerAlreadyRegistered(issuerKeyAddr);

        _issuers[issuerKeyAddr] = Issuer({
            did: did,
            keyHash: keyHash,
            schemaHash: schemaHash,
            statusRoot: bytes32(0),
            active: true,
            registered: true
        });
        _issuerList.push(issuerKeyAddr);

        emit IssuerRegistered(issuerKeyAddr, did, keyHash, schemaHash);
    }

    function setIssuerActive(address issuerKeyAddr, bool active) external onlyOwner {
        if (!_issuers[issuerKeyAddr].registered) revert IssuerNotRegistered(issuerKeyAddr);
        _issuers[issuerKeyAddr].active = active;
        emit IssuerActiveChanged(issuerKeyAddr, active);
    }

    function registerLender(
        bytes32 lenderId,
        address lenderAddr,
        string calldata did
    ) external onlyOwner {
        if (lenderId == bytes32(0)) revert ZeroId();
        if (lenderAddr == address(0)) revert ZeroAddress();
        if (bytes(did).length == 0) revert EmptyDid();
        if (_lenders[lenderId].registered) revert LenderAlreadyRegistered(lenderId);

        _lenders[lenderId] = Lender({
            lenderAddr: lenderAddr,
            did: did,
            active: true,
            registered: true
        });
        _lenderList.push(lenderId);

        emit LenderRegistered(lenderId, lenderAddr, did);
    }

    function setLenderActive(bytes32 lenderId, bool active) external onlyOwner {
        if (!_lenders[lenderId].registered) revert LenderNotRegistered(lenderId);
        _lenders[lenderId].active = active;
        emit LenderActiveChanged(lenderId, active);
    }

    function updateStatusRoot(address issuer, bytes32 root) external {
        if (!_issuers[issuer].registered) revert IssuerNotRegistered(issuer);
        if (msg.sender != issuer && msg.sender != owner()) {
            revert UnauthorizedStatusUpdater(msg.sender, issuer);
        }

        _issuers[issuer].statusRoot = root;
        emit StatusRootUpdated(issuer, root, msg.sender);
    }

    function getIssuer(address issuerKeyAddr) external view returns (Issuer memory) {
        return _issuers[issuerKeyAddr];
    }

    function isIssuerActive(address issuerKeyAddr) external view returns (bool) {
        return _issuers[issuerKeyAddr].registered && _issuers[issuerKeyAddr].active;
    }

    function getStatusRoot(address issuerKeyAddr) external view returns (bytes32) {
        return _issuers[issuerKeyAddr].statusRoot;
    }

    function getIssuerCount() external view returns (uint256) {
        return _issuerList.length;
    }

    function getIssuerAt(uint256 index) external view returns (address) {
        return _issuerList[index];
    }

    function getLender(bytes32 lenderId) external view returns (Lender memory) {
        return _lenders[lenderId];
    }

    function isLenderActive(bytes32 lenderId) external view returns (bool) {
        return _lenders[lenderId].registered && _lenders[lenderId].active;
    }

    function getLenderCount() external view returns (uint256) {
        return _lenderList.length;
    }

    function getLenderAt(uint256 index) external view returns (bytes32) {
        return _lenderList[index];
    }
}
