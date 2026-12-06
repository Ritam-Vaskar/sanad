# SANAD Protocol Contract (Phase 0)

This document freezes the frontend-facing protocol shapes for the contract and backend teams. Values shown as mock data remain simulations; they are not signatures, on-chain transactions, or proof of a real credential.

## Disclosure mask

The mask is an unsigned 8-bit integer. Bit positions are fixed:

| Category | Bit | Allowed in a mandate |
| --- | ---: | --- |
| `kycStatus` | 0 | Yes |
| `ageOver21` | 1 | Yes |
| `incomeThreshold` | 2 | Yes |
| `incomeBand` | 3 | Yes |
| `cashflowStability` | 4 | Yes |
| `employerName` | 5 | **Never** |
| `rawStatements` | 6 | **Never** |
| `exactIncome` | 7 | **Never** |

TypeScript constants and conversions are in [`apps/web/lib/protocol/disclosure-mask.ts`](../apps/web/lib/protocol/disclosure-mask.ts). `disclosureMaskFromFlags` rejects any enabled protected category; `disclosureFlagsFromMask` accepts only integers from 0 through 255.

## EIP-712

Domain: `{ name: "Sanad", version: "1", chainId, verifyingContract }`.

```text
Mandate(
  address borrower,
  uint256 maxAmount,
  uint256 maxEmi,
  bytes32 lendersHash,
  uint32 disclosureMask,
  uint256 nonce,
  uint64 expiry
)

Acceptance(
  bytes32 mandateId,
  bytes32 offerHash,
  uint64 expiry,
  uint256 nonce
)
```

The field order is normative and is captured by [`typed-data.ts`](../apps/web/lib/protocol/typed-data.ts). Message uint values are decimal strings in JSON to avoid JavaScript integer precision loss. `SignedAcceptance` is `{ typedData, signature, signer }`, with `primaryType: "Acceptance"`. Its schema is [`SignedAcceptance.schema.json`](../shared/schemas/SignedAcceptance.schema.json), with message/domain schemas alongside it.

`shared/test-vectors/eip712.json` contains three fixed message inputs for each type. `expectedDigest` is `null` until Phase 1 computes and verifies hashes against the Solidity implementation. The mock wallet signs a serialized payload with its browser P-256 key; this is deliberately **not** EIP-712 signing and must never be treated as a live acceptance.

The mock UI maps seed identifiers into deterministic `bytes32` placeholders only to exercise the required object shape. Live code must supply actual contract mandate IDs and offer hashes; configure `NEXT_PUBLIC_CHAIN_ID` and `NEXT_PUBLIC_MANDATE_LEDGER_ADDRESS` for the live deployment.

## Rule and error catalog

Protocol denials use `{ "code": string, "message": string, "rule"?: string }`. `ProtocolViolation` serializes to this shape. Rule identifiers are stable API values; user-facing text below is the mock chip/message text.

| Rule | UI text |
| --- | --- |
| `amount_cap` | Amount is above the maximum permitted cap. |
| `emi_range` | EMI must be at least ₹500 and no greater than the requested amount. |
| `lender_not_registered` | The selected lender is not registered. |
| `lender_inactive` | The selected lender is inactive. |
| `expiry_window` | Permission expiry must be in the future and within 24 hours. |
| `protected_category` | Protected information cannot be included in a permission. |
| `accept_not_delegable` | Only the borrower can accept a loan. |
| `mandate_missing` | A signed mandate is required. |
| `mandate_signature_invalid` | The mandate signature is invalid. |
| `mandate_revoked` | The mandate has been revoked. |
| `mandate_expired` | The mandate has expired. |
| `action_not_allowed` | This action is not permitted by the mandate. |
| `mandate_cap_exceeded` | The requested amount or EMI exceeds mandate limits. |
| `lender_not_allowed` | The lender is not in the signed mandate. |
| `lender_in_mandate` | Lender is included in your permission. |
| `disclosure_not_permitted` | The requested disclosure is not permitted. |
| `disclosure_subset_of_mandate` | Requested proofs are within your permission. |
| `bank_statement_never_allowed` | Bank statements can never be disclosed by the agent. |
| `signature_invalid` | Credential signature verification failed. |
| `issuer_not_in_registry` | Credential issuer is not trusted in the registry. |
| `credential_expired` | Credential has expired. |
| `credential_revoked` | Credential has been revoked. |
| `key_binding_invalid` | Presentation is not bound to the holder key. |
| `nonce_already_used` | Presentation nonce has already been used. |
| `audience_mismatch` | Presentation audience does not match the request. |
| `request_expired` | Presentation request has expired. |
| `human_signature_required` | A fresh borrower signature is required for acceptance. |

The rule constants and mock validation helpers live in [`apps/web/lib/protocol/`](../apps/web/lib/protocol/). Rules not yet exercised by a live policy-enforcement endpoint remain backend requirements, not proof of enforcement.

## Run event contract

Run events are validated by `runEventSchema` in [`apps/web/lib/runs/types.ts`](../apps/web/lib/runs/types.ts) and documented by [`RunEvent.schema.json`](../shared/schemas/RunEvent.schema.json). Events contain `offsetSeconds`, `type`, `title`, and optional detail, lender, decision, rule and claim labels. `presentation_request` includes `{ credentialId, requestedClaims, nonce, aud }`. It must never include raw credential claims beyond what the borrower has approved for disclosure.

## Endpoint ownership

| Endpoint family | Owner | Notes |
| --- | --- | --- |
| `POST /issue/:type`, `POST /revoke`, `GET /status/:issuer/:listId`, `POST /verify` | Credential service | Issuer signs; verifier checks; return issuer metadata or disclosed claims only. |
| `GET /profiles`, `GET /profiles/:id` | Credential service (and Core directory mirror) | Synthetic borrower profiles for personas and the issuer subject picker; no credential storage. |
| `GET /issuer/subjects` | Credential service | Issuer subject picker; synthetic subjects only. |
| `GET /issuers`, `GET /issuers/:id/issued` | Credential service | `GET /issuers` joins `SanadTrustRegistry` status with issuer metadata; `GET /issuers/:id/issued` returns metadata-only issuance history (`credentialId`, `type`, `subjectAlias`, `statusIndex`, `status`, dates), never claims. |
| `GET /lenders`, `GET /lenders/:id/*` | Core service | Lender gateway/policy data; secure administrative writes. |
| `POST /mandates/proposal`, `POST /mandates`, `POST /mandates/:id/revoke`, `GET /mandates` | Core service | Proposal is untrusted; core validates signatures and deterministic limits. |
| `POST /runs`, `GET /runs/:id`, `GET /runs/:id/offers`, `GET /runs/:id/events`, `POST /runs/:id/presentation`, `POST /runs/:id/accept` | Core service | Agent events and acceptance are backend-owned; only a fresh borrower signature accepts. |
| `GET /activity`, `GET /audit`, `GET /audit/verify` | Core service | Activity contains disclosure metadata, not claims; audit is hash-chained. |
| `GET /admin/*`, `POST /admin/*`, `GET /lab/*` | Core service | Requires an authorization model before live exposure. |
| Chain reads / indexing | Chain RPC or core indexer | Explorer data is identifiers/hashes only. Mock live-feed writes are disabled. |

Never add a server endpoint that returns the borrower's complete credential list. Credential data stays in browser wallet storage; issuer services return metadata-only issuance history.
