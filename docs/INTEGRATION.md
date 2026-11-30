# SANAD frontend/backend integration

This document records the frontend API contract and maps it to Prompts 3–11 in
the [7-Day Build Playbook](../Sanad%207-Day%20Build%20Playbook.md). It is an
integration checklist, not evidence that a backend endpoint is implemented or
deployed.

**Status meanings**

- **Covered**: a playbook prompt describes the backend capability or endpoint.
  The frontend adapter may still need wire-contract work before it is usable.
- **NEEDS BACKEND**: the UI/API requires the route or capability, but Prompts
  3–11 do not define its contract.

## API function matrix

All current API functions are declared in
[`apps/web/lib/api/types.ts`](../apps/web/lib/api/types.ts). Those are
TypeScript signatures, not runtime request validators: there are no request
Zod schemas for these functions, and POST bodies are assembled in the live
adapters. Response schema identifiers below are exported from
[`apps/web/lib/schemas/index.ts`](../apps/web/lib/schemas/index.ts). Paths are
relative to the configured service base URL.

| Function | Group | Live endpoint and request | Response schema | Backend prompt | Status |
| --- | --- | --- | --- | --- | --- |
| `issueCredential(type, subjectId, issuerId?)` | credential | `POST /issue/:type`; `{ subjectId, issuerId? }` | `credentialResponseSchema` | 3 | **Covered** |
| `revokeCredential(id)` | credential | `POST /revoke`; `{ id }` | `revokeResponseSchema` | 4 | **Covered** |
| `getStatusList(issuerId, listId?)` | credential | `GET /status/:issuerId/:listId`; adapter uses `default` when `listId` is omitted | `statusListResponseSchema` (nullable) | 4 | **Covered** |
| `getBorrowers()` | wallet | `GET /borrowers`; no body | `borrowerListResponseSchema` | — | **NEEDS BACKEND** |
| `getBorrower(id)` | wallet | `GET /borrowers/:id`; `id` path parameter | `borrowerResponseSchema` (nullable) | — | **NEEDS BACKEND** |
| `getCredentials(borrowerId)` | wallet | `GET /borrowers/:id/credentials`; borrower ID path parameter | `credentialListResponseSchema` | — | **NEEDS BACKEND** |
| `getMandates(borrowerId)` | wallet | `GET /borrowers/:id/mandates`; borrower ID path parameter | `mandateListResponseSchema` | — | **NEEDS BACKEND** |
| `proposeMandate(text)` | mandate | `POST /mandates/proposal`; `{ text }` | `mandateProposalResponseSchema` | 8 | **Covered** |
| `createMandate(input)` | mandate | `POST /mandates`; `CreateMandateInput` (mandate fields plus `signature`) | `mandateResponseSchema` | 8 | **Covered** |
| `revokeMandate(id)` | mandate | `POST /mandates/:id/revoke`; current adapter sends `{}` | `revokeResponseSchema` | 8 | **Covered** |
| `startRun(mandateId)` | runs | `POST /runs`; `{ mandateId }` | `agentRunResponseSchema` (non-null) | 10 | **NEEDS BACKEND** |
| `subscribeRun(runId)` | runs | Current adapter: `GET /runs/:id` snapshot. Prompt 10 specifies `GET /runs/:id/events` as SSE. | `agentRunResponseSchema` (nullable) | 10 | **NEEDS BACKEND** |
| `acceptOffer(runId, offerId, signature)` | runs | `POST /runs/:id/accept`; `{ offerId, signature }` | `acceptOfferResponseSchema` | 11 | **Covered** |
| `getOffers(runId)` | runs | `GET /runs/:id/offers`; run ID path parameter | `offerListResponseSchema` | 10 | **NEEDS BACKEND** |
| `getActivity(borrowerId)` | activity | `GET /activity?borrower=:borrowerId` | `activityListResponseSchema` | 11 | **Covered** |
| `addMockReceipt(input)` | activity | `POST /disclosure-receipts`; `MockReceiptInput` | `mockReceiptResponseSchema` | 11 | **NEEDS BACKEND** |
| `getLenders()` | lender | `GET /lenders`; no body | `lenderListResponseSchema` | — | **NEEDS BACKEND** |
| `getLenderRequests(lenderId)` | lender | `GET /lenders/:id/requests`; lender ID path parameter | `lenderRequestListResponseSchema` | 7 | **Covered** |
| `getPolicies(lenderId?)` | lender | `GET /lenders/:id/policy`, or `GET /policies` without an ID | `policyListResponseSchema` | 6 | **NEEDS BACKEND** |
| `getAdminOverview()` | admin | `GET /admin/overview`; no body | `adminOverviewResponseSchema` | — | **NEEDS BACKEND** |
| `getIssuers()` | admin | `GET /issuers`; no body | `issuerListResponseSchema` | — | **NEEDS BACKEND** |
| `getAuditLog()` | admin | `GET /audit`; no body | `auditLogResponseSchema` | 9 | **NEEDS BACKEND** |
| `verifyAuditChain()` | admin | `GET /audit/verify`; no body | `auditVerifyResponseSchema` | 9 | **Covered** |
| `getAttackScenarios()` | admin | `GET /lab/attack-scenarios`; no body | `attackScenarioListResponseSchema` | — | **NEEDS BACKEND** (or keep demo-only) |
| `getChainEvents(filter?)` | chain | `GET /chain/events`; optional `type` and `limit` query parameters | `chainEventListResponseSchema` | — | **NEEDS BACKEND** |

### Wire-contract items to resolve

Prompt coverage does not guarantee that the current live adapter sends or
receives the prompt's exact contract. Resolve these before switching the
affected group to live:

- **Credential issuance:** the adapter sends a mock `subjectId` and optional
  `issuerId` to `/issue/:type`. Prompt 3 specifies `/issue/kyc`,
  `/issue/income`, and `/issue/cashflow`, with a holder DID, public JWK, and
  synthetic profile ID. Agree on the type-to-route mapping and request shape;
  do not send real borrower profile data from the browser.
- **Mandate revocation:** Prompt 8 requires a signed revoke, but
  `revokeMandate(id)` currently sends an empty body and exposes no signature
  argument.
- **Run events:** the live adapter currently fetches a run snapshot from
  `GET /runs/:id`; it does not implement an SSE client. Prompt 10 specifies
  `GET /runs/:id/events` and `POST /runs/:id/presentation`. Decide whether to
  update the frontend adapter to the SSE/presentation contract or additionally
  define a snapshot endpoint. Do not treat the current `subscribeRun` as SSE.
- **Acceptance:** Prompt 11 requires an EIP-712 acceptance bound to the
  mandate, offer hash, expiry, and nonce. The current body contains only an
  offer ID and signature; agree how the signed fields and replay protection
  are represented and verified.
- **Disclosure receipts:** Prompt 11 describes server-side/on-chain receipt
  recording after acceptance. The current `POST /disclosure-receipts` is a
  frontend mock seam, not a prompt-defined client endpoint. Prefer deriving
  recorded categories from verified disclosures on the server rather than
  trusting client-supplied categories.
- **Audit listing:** Prompt 9 defines the hash-chained log and
  `GET /audit/verify`, but not the `GET /audit` listing contract.
- **Policies:** Prompt 6 defines lender policy files and evaluation, but not
  the policy read/update API exposed by the UI.

## UI-required endpoints not defined by Prompts 3–11

The following are API needs or suggested route shapes for the backend
addendum—not finalized contracts. The frontend currently uses mock store data
or has only a partial read adapter for these screens.

| UI capability | Endpoint/API need |
| --- | --- |
| Issuer subject browser | Issuer-scoped subject search/list, for example `GET /issuers/:issuerId/subjects`. The current portal obtains subjects through unscoped `GET /borrowers`; define authorization, consent, and minimization before exposing any subject data. |
| Issuer credential inventory | Issuer-scoped credential list/filter, for example `GET /issuers/:issuerId/credentials?subjectId=...`. Current credential reads are borrower-scoped; the issuer portal also filters mock state locally. |
| Registry actions | Read and mutate issuer/lender registry status; approve or reject pending registrations with a reason; publish the governance event. Possible shapes include `PATCH /registry/issuers/:id`, `PATCH /registry/lenders/:id`, and `POST /registry/registrations/:id/{approve,reject}`. |
| Issuer keys and schema registry | Persist key rotation and registry metadata, and expose schema/version data used by the issuer/admin portals. A key-rotation API must never return private key material to the browser. |
| Lender policy management | `GET /lenders/:id/policy` exists only as a live adapter; Prompt 6 does not define it. The UI also edits policies, so define a validated/versioned write route such as `PUT /lenders/:id/policy`. |
| Lender offer outcomes | The lender portal displays offers alongside requests, but `GET /lenders/:id/requests` returns request summaries. Define whether those responses embed offers or add an endpoint such as `GET /lenders/:id/offers`. |
| Lender settings | The mock UI rotates a masked API key and edits webhook/notification settings. Define authorized persistence/rotation routes if these controls remain in the live product; never expose or store a real lender secret in `NEXT_PUBLIC_*` configuration. |
| Run creation and offer retrieval | Define `POST /runs` and `GET /runs/:id/offers`; Prompt 10 describes the agent graph and comparison but does not specify these HTTP contracts. Also define run status/snapshot behavior if the UI needs it in addition to SSE. |
| Admin overview and audit listing | Define the data and access rules for `GET /admin/overview`, `GET /issuers`, and `GET /audit`; the prompts do not specify these read APIs. |
| Chain explorer/indexing | Define `GET /chain/events` (filters, ordering, pagination, finality, and reorg behavior) and the indexer or direct-read implementation. Prompts 2 and 11 cover contract/on-chain actions, not this UI query API. |
| Attack Lab | `GET /lab/attack-scenarios` is currently mock/demo data. Keep it explicitly demo-only or specify whether scenarios and results are to be persisted by a backend. |

Some backend routes are already described by the playbook but are not exposed
by the current frontend API wrapper: Prompt 4's `POST /verify`; Prompt 7's
`POST /lenders/:id/offer-request` and `POST /lenders/:id/present`; and Prompt
10's `POST /runs/:id/presentation` plus SSE event stream. Wire these into the
wallet and lender/run UI before claiming those live journeys are complete.

## Mock behavior that must become real

- **Credential signing and verification:** issue signed credentials from
  registered issuer keys; verify signatures, issuer status, expiry, holder
  binding, audience, nonce, and selectively disclosed claims.
- **Status lists:** publish signed status lists, revoke credentials, update
  status roots on-chain, and verify that the published list matches the
  registry root where available.
- **Wallet key handling and presentation:** generate and protect holder keys
  in the browser, encrypt stored credentials, create selective presentations,
  and sign holder/key-binding proofs. Keys and passphrases must not be sent to
  the backend.
- **Mandates:** validate requests deterministically, verify borrower
  signatures against canonical EIP-712 data, enforce expiry and disclosure
  restrictions, and write create/revoke operations on-chain.
- **On-chain writes:** use authorized signers/relayers for the registry,
  mandate, acceptance, and disclosure-receipt transactions; return verifiable
  transaction references and handle pending/failure states.
- **Agent and SSE events:** run the agent server-side, stream ordered timeline
  events, accept wallet presentations through the defined endpoint, and stop
  work when a mandate is revoked.
- **Policy enforcement point (PEP):** enforce mandate, lender, amount, EMI,
  action, and disclosure rules server-side before each protected action; log
  decisions to the tamper-evident audit chain.
- **Chain indexing:** index and serve contract events for the Explorer and
  status/activity views, with documented pagination, confirmation/finality,
  and reorg handling.
- **Demo-only state:** registry approvals, lender policy/settings edits,
  Attack Lab outcomes, simulated timelines, and any other Zustand-only
  mutations must either gain authorized persistence and audit trails or remain
  clearly labelled as demonstrations.

## Environment variables

These are the web API variables in the repository's [`.env.example`](../.env.example):

| Variable | Default | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_API_MODE` | `mock` | `mock` routes all groups to mocks; `live` enables only groups named below. |
| `NEXT_PUBLIC_LIVE_GROUPS` | empty | Comma-separated group names: `credential`, `wallet`, `mandate`, `runs`, `activity`, `lender`, `admin`, `chain`. Unlisted groups remain mocked. |
| `NEXT_PUBLIC_CREDENTIAL_URL` | `http://localhost:4000` | Base URL for the live `credential` group. |
| `NEXT_PUBLIC_CORE_URL` | `http://localhost:8000` | Base URL for live `wallet`, `mandate`, `runs`, `activity`, `lender`, `admin`, and `chain` groups. |

`NEXT_PUBLIC_*` values are exposed to the browser and must contain no secrets.
The HTTP client supports bearer tokens, but the API router currently has no
environment-based token configuration. Live services must allow the web
origin through CORS. For browser-driven local testing, use host-reachable URLs
such as `http://localhost:4000` and `http://localhost:8000`; Docker service
names such as `credential` and `core` are not normally resolvable by the
user's browser. Restart the dev server after changing variables; rebuild the
web app when changing public variables in a production build.

## Running mock and live groups

### Mock mode

From the repository root:

```sh
pnpm install
pnpm dev:web
```

Mock mode is the default. It keeps all eight groups on the local mock API.
Alternatively, `make up` starts the Compose stack; the web service is
explicitly configured with `NEXT_PUBLIC_API_MODE=mock`.

### Live mode, one group at a time

The repository's current [`credential` service](../services/credential/src/index.ts)
and [`core` service](../services/core/main.py) expose only `/health`; their
business routes are not implemented yet. The commands below show how to select
a group once its backend endpoints are ready, not a claim that live journeys
currently work. Start the implemented backend service(s), then set the
variables before starting Next.js. For example, in PowerShell to enable only
the credential group:

```powershell
$env:NEXT_PUBLIC_API_MODE = "live"
$env:NEXT_PUBLIC_LIVE_GROUPS = "credential"
$env:NEXT_PUBLIC_CREDENTIAL_URL = "http://localhost:4000"
pnpm dev:web
```

For a core-service group, set its group name and `NEXT_PUBLIC_CORE_URL`, for
example:

```powershell
$env:NEXT_PUBLIC_API_MODE = "live"
$env:NEXT_PUBLIC_LIVE_GROUPS = "mandate"
$env:NEXT_PUBLIC_CORE_URL = "http://localhost:8000"
pnpm dev:web
```

Use a comma-separated list only when every selected group's endpoints and
contract tests are ready, for example
`NEXT_PUBLIC_LIVE_GROUPS=credential,mandate`. Groups not listed continue to
use mocks. Do not enable a group just because a live adapter exists: first
verify its request/response contract, authorization, error handling, and
browser CORS behavior end to end.
