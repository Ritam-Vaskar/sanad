# Mock and live API contract

The API router in `lib/api/index.ts` exposes **45 methods across 8 groups**. UI components call the groups through this boundary; mock implementations use seeded JSON and the Zustand store as their persistence adapter. Live responses are validated with `lib/schemas/index.ts`.

| Group | Method | Input → output | Mock behavior | Live endpoint/status |
| --- | --- | --- | --- | --- |
| credential | `issueCredential` | type, subjectId, optional issuerId → Credential | Validates eligibility, issuer and status-list capacity; stores synthetic credential | `POST /issue/:type` |
| credential | `revokeCredential` | credentialId → revoked result | Revokes credential; updates status list and chain feed | `POST /revoke` |
| credential | `getStatusList` | issuerId, optional listId → StatusList or null | Reads mock status list | `GET /status/:issuer/:listId` |
| credential | `getIssuerSubjects` | none → Borrower[] | Returns synthetic profiles | `GET /issuer/subjects` (NEEDS BACKEND) |
| credential | `getIssuedCredentials` | issuerId → IssuedCredentialMetadata[] | Returns issuer/type/status/dates/index only; no claims | `GET /issuers/:id/issued` (NEEDS BACKEND) |
| credential | `getIssuerActivity` | issuerId → ActivityEntry[] | Returns events for that issuer's credentials | `GET /issuers/:id/activity` (NEEDS BACKEND) |
| wallet | `getProfiles` | none → Borrower[] | Returns synthetic profiles | `GET /profiles` |
| wallet | `getProfile` | profileId → Borrower or null | Returns one synthetic profile | `GET /profiles/:id` |
| wallet | `getCredentials` | borrowerId → Credential[] | Mock wallet credential records | Local encrypted browser wallet; no server credential-list endpoint |
| wallet | `getMandates` | borrowerId → Mandate[] | Filters mandates by borrower | `GET /mandates?borrower=<address>` (NEEDS BACKEND) |
| mandate | `proposeMandate` | text → MandateProposal | Mock-only deterministic intent parsing | `POST /mandates/proposal` |
| mandate | `createMandate` | mandate fields plus signature → Mandate | Validates limits, lender status, protections and mock-wallet signature; records mock event | `POST /mandates` |
| mandate | `revokeMandate` | mandateId → revoked result | Revokes and stops related mock runs | `POST /mandates/:id/revoke` |
| runs | `startRun` | mandateId → AgentRun | Creates synthetic lender requests, run and offers | `POST /runs` (NEEDS BACKEND) |
| runs | `subscribeRun` | runId → AgentRun or null | Reads run snapshot | `GET /runs/:id` (NEEDS BACKEND) |
| runs | `getRunEvents` | runId → RunStep[] | Returns mock event history | No live snapshot; use `useRunEvents()` SSE |
| runs | `recordRunEvent` | runId, RunStep → void | Persists event and creates a synthetic receipt for proof events | No live write; core owns event/receipt persistence |
| runs | `acceptOffer` | runId, offerId, SignedAcceptance → accepted result | Checks acceptance shape, borrower signer, run/offer/mandate, expiry and nonce; records mock outcome | `POST /runs/:id/accept` |
| runs | `getOffers` | runId → Offer[] | Filters offers by run | `GET /runs/:id/offers` (NEEDS BACKEND) |
| runs | `setRunStatus` | runId, status → void | Updates mock run | `POST /runs/:id/status` (NEEDS BACKEND) |
| activity | `getActivity` | borrowerId → ActivityEntry[] | Filters activity by borrower's mandate IDs | `GET /activity?borrower=<address>` |
| activity | `addMockReceipt` | mandateId, lenderId, categories, requestId → ConsentReceipt | Creates synthetic receipt and event for mock proof step | No live endpoint; live writes are core/contract-owned and this method throws |
| lender | `getLenders` | none → Lender[] | Reads mock lender registry | `GET /lenders` (NEEDS BACKEND) |
| lender | `getLenderRequests` | lenderId → LenderRequest[] | Filters requests | `GET /lenders/:id/requests` |
| lender | `getPolicies` | optional lenderId → LenderPolicyDocument[] | Reads policy fixtures | `GET /lenders/:id/policy` or `GET /policies` (NEEDS BACKEND) |
| lender | `getLenderOffers` | lenderId → Offer[] | Filters offers by lender | `GET /lenders/:id/offers` (NEEDS BACKEND) |
| lender | `getComplianceLog` | lenderId → ActivityEntry[] | Returns disclosed-category and retention metadata | `GET /lenders/:id/compliance` (NEEDS BACKEND) |
| lender | `savePolicy` | lenderId, policy fields → void | Updates mock policy/version | `PUT /lenders/:id/policy` (NEEDS BACKEND) |
| lender | `saveSettings` | lenderId, settings → void | Updates mock settings | `PATCH /lenders/:id/settings` (NEEDS BACKEND) |
| lender | `rotateApiKey` | lenderId → void | Changes masked demo key only | `POST /lenders/:id/api-key/rotate` (NEEDS BACKEND) |
| admin | `getAdminOverview` | none → AdminOverview | Combines chain/admin and registry fixtures | `GET /admin/overview` (NEEDS BACKEND) |
| admin | `getIssuers` | none → Issuer[] | Reads mock registry | `GET /issuers` (NEEDS BACKEND) |
| admin | `getAuditLog` | none → AuditEntry[] | Reads mock chain and applies tamper fixture | `GET /audit` (NEEDS BACKEND) |
| admin | `verifyAuditChain` | none → validity and broken index | Recomputes mock audit chain | `GET /audit/verify` |
| admin | `getAttackScenarios` | none → AttackScenario[] | Reads synthetic scenario fixtures | `GET /lab/attack-scenarios` (NEEDS BACKEND) |
| admin | `approveRegistration` | registrationId, kind → void | Approves mock queue item | `POST /admin/queue/:id/approve` (NEEDS BACKEND) |
| admin | `rejectRegistration` | registrationId, kind, reason → void | Requires reason; rejects mock queue item | `POST /admin/queue/:id/reject` (NEEDS BACKEND) |
| admin | `setIssuerActive` | issuerId, active → void | Changes mock registry and appends event | `POST /admin/issuers/:id/active` (NEEDS BACKEND) |
| admin | `setLenderActive` | lenderId, active → void | Changes mock registry and appends event | `POST /admin/lenders/:id/active` (NEEDS BACKEND) |
| admin | `rotateIssuerKey` | issuerId → void | Mock governance action only | `POST /admin/issuers/:id/rotate-key` (NEEDS BACKEND) |
| admin | `setAuditTampering` | enabled → void | Toggles isolated mock audit fixture | No live endpoint; this method throws in live mode |
| chain | `getChainEvents` | optional type/limit → ChainEvent[] | Reads mock event feed | `GET /chain/events` (NEEDS BACKEND; or configured RPC reader) |
| chain | `recordMockChainEvent` | ChainEvent → void | Appends demo-only event | No live endpoint; throws in live mode |
| chain | `getPublicMandates` | none → PublicMandate[] metadata | Projects id/hash/expiry/status/tx only; excludes borrower profile and claims | `GET /chain/mandates` (NEEDS BACKEND) |
| chain | `getPublicReceipts` | none → PublicReceipt[] | Projects identifiers/hashes only | `GET /chain/receipts` (NEEDS BACKEND) |

## Related live seams

`useWallet()` owns wallet lifecycle and local credential storage. `useRunEvents()` validates events against `runEventSchema`; `useChain()` reads public chain metadata. They are separate from the 45 API methods. Live wallet cryptography and live chain reads remain incomplete; see [`docs/INTEGRATION.md`](../../../../docs/INTEGRATION.md).

## Environment

| Variable | Default | Description |
| --- | --- | --- |
| `NEXT_PUBLIC_API_MODE` | `mock` | Global mode selector |
| `NEXT_PUBLIC_LIVE_GROUPS` | empty | Comma-separated groups switched live |
| `NEXT_PUBLIC_CORE_URL` | empty | Core service URL |
| `NEXT_PUBLIC_CREDENTIAL_URL` | empty | Credential service URL |
| `NEXT_PUBLIC_CHAIN_ID` | `84532` | EIP-712 domain chain ID |
| `NEXT_PUBLIC_MANDATE_LEDGER_ADDRESS` | zero address | Mock default only; supply the deployed address for live typed data |

The mock wallet's P-256 serialized-payload signatures and synthetic chain events are demonstrations only. They are not valid EIP-712 signatures or on-chain records.
