# SANAD Frontend–Backend Integration Guide

This guide describes the current `apps/web` boundary and what must exist before switching a group to live services. The API layer exposes **45 methods in 8 groups**; the complete inputs, outputs, mock behavior and endpoint status are listed in [`apps/web/lib/api/README.md`](../apps/web/lib/api/README.md).

## Safety invariants

- Components use `lib/api` for domain records and mutations. The mock API is the only layer that reads or writes those records in Zustand.
- Credential contents and encrypted wallet material stay in the browser wallet. Do not implement `GET /borrowers/:id/credentials` or another server endpoint that returns a borrower's credential list.
- Issuer history is metadata-only: issuer/type/status/dates/status-list index, never claims.
- A live disclosure receipt is emitted by the core service/contract after a real authorized presentation. The frontend's `addMockReceipt` and `recordMockChainEvent` are disabled in live mode.
- Agent and mock-wallet signatures are not equivalent to real EIP-712 or credential signatures. Only a fresh borrower EIP-712 signature authorizes live acceptance.
- Admin actions and the Attack Lab require authentication/authorization before live exposure.

## Groups

| Group | Responsibility | Live prerequisites |
| --- | --- | --- |
| `credential` | Issue/revoke/status and issuer metadata | Credential service endpoints; issuer subject picker uses synthetic `/profiles` |
| `wallet` | Synthetic profiles, local credentials, borrower mandates | IndexedDB wallet implementation; core `GET /mandates?borrower=` |
| `mandate` | Proposal, create and revoke | Core validation, signature verification, registry/ledger writes |
| `runs` | Run start/snapshot/offers/acceptance and mock-only event persistence | Core run endpoints/SSE; live events and receipts remain backend-owned |
| `activity` | Borrower activity and mock-only receipt helper | Core activity route; no live fabricated receipt route |
| `lender` | Lender requests, policies, offers, compliance and settings | Authenticated core routes listed in API README |
| `admin` | Registry, queue, governance and audit | Authenticated admin routes; tampering is mock-only |
| `chain` | Public events, mandates and receipt metadata | Indexer or configured EVM reader; synthetic event append is mock-only |

## Endpoints still needed

The backend playbook defines credential issue/revoke/status/verify, lender offer-request/presentation/requests, mandate proposal/create/revoke, run SSE/presentation/accept, activity, and audit verification. Additional routes referenced by the UI and marked NEEDS BACKEND in the API inventory include:

- Core: `POST /runs`, `GET /runs/:id`, `GET /runs/:id/offers`, `POST /runs/:id/status`.
- Directory/issuer metadata: `GET /profiles`, `GET /profiles/:id`, `GET /issuer/subjects`, `GET /issuers`, `GET /issuers/:id/issued`, `GET /issuers/:id/activity`.
- Lender portal: `GET /lenders`, policy, offer and compliance reads/writes, settings and API-key rotation.
- Admin: overview, audit entries, attack-scenario list, registry/queue reads and mutations, key rotation.
- Explorer: chain event, public mandate and public receipt reads/indexing.

These are API integration gaps, not permission to store credentials server-side. `docs/api-gaps.md` records the completed UI routing audit and lists outstanding live requirements.

## Protocol and seams

EIP-712 structures, disclosure mask, stable policy rule names, standard error shape, run-event schema, and endpoint ownership are frozen in [`PROTOCOL.md`](./PROTOCOL.md). The three C6 seams are:

- `useWallet()` — browser wallet lifecycle, local credential storage, presentation and typed-data signing.
- `useRunEvents()` — zod-validated mock or SSE event stream.
- `useChain()` — mock/indexed chain reads.

Live wallet cryptography and chain reads are not complete. `shared/test-vectors/eip712.json` has fixed input examples; Phase 1 must calculate the expected digests against Solidity.

## Environment and running

From the repository root, mock mode is the default:

```powershell
pnpm install
pnpm --filter sanad-web dev
```

Set `NEXT_PUBLIC_API_MODE=live` and enumerate only ready groups in `NEXT_PUBLIC_LIVE_GROUPS`. Supply `NEXT_PUBLIC_CORE_URL`, `NEXT_PUBLIC_CREDENTIAL_URL`, `NEXT_PUBLIC_CHAIN_ID`, and `NEXT_PUBLIC_MANDATE_LEDGER_ADDRESS` as required. Keep all unready groups on mock. The API router throws explicit configuration and network errors rather than silently falling back to successful mock responses.
