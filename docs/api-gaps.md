# Phase 0.2 API coverage audit

Status: no remaining component-level reads or writes of business records bypass `lib/api`. Mock implementations are expected to read/write the Zustand store; the store is the mock persistence adapter, not an alternative component API.

## Completed routing

| Data/action | UI path | Owning API group/function |
| --- | --- | --- |
| Issuer subject picker | `components/portals/issuer-portal.tsx` | `credential.getIssuerSubjects` |
| Issued credential metadata table | Issuer and Admin portals | `credential.getIssuedCredentials` (metadata only; no claims) |
| Issuer activity | Issuer portal | `credential.getIssuerActivity` |
| Credential issue/revoke/status | Issuer portal and borrower proof flow | `credential.issueCredential`, `credential.revokeCredential`, `credential.getStatusList` |
| Admin queue approvals/rejections | Admin portal | `admin.approveRegistration`, `admin.rejectRegistration` |
| Issuer/lender activation | Admin portal | `admin.setIssuerActive`, `admin.setLenderActive` |
| Lender policy and settings changes | Lender portal | `lender.savePolicy`, `lender.saveSettings`, `lender.rotateApiKey` |
| Lender offer and compliance tables | Lender portal | `lender.getLenderOffers`, `lender.getComplianceLog` |
| Mandates, proposals, revocation | Borrower app | `mandate.*`, `wallet.getMandates` |
| Run lifecycle, timeline, offers and acceptance | Borrower app | `runs.*` |
| Consent activity and public receipts | Borrower and Explorer | `activity.getActivity`, `chain.getPublicReceipts`; mock receipt recording is only in the mock implementation |
| Registry, audit and attack-scenario reads | Admin portal | `admin.*` |
| Public chain events and records | Explorer | `chain.*` and `useChain()` |

## Intentional non-API state

The following are view/session state, not backend-owned business records: selected persona, demo speed, language, technical-detail visibility, live-feed toggle, wallet lock/unlock, and hydration status. Their components read or update these persisted UI preferences through the hydration-safe Zustand store. Credential bytes and signing keys remain wallet-provider owned; components do not read credential JSON directly.

`lib/sim/runSimulator.ts` and `lib/sim/chainFeed.ts` are mock adapters only. They must use the API/mock adapter boundary for run/event reads and writes; their remaining direct store access is limited to simulation preferences. They are not live backend endpoints.

## Known live gaps (explicitly not safe to fake)

| Gap | Current behavior | Required backend/API work |
| --- | --- | --- |
| Start run and fetch run snapshot/offers | Live routes are marked NEEDS BACKEND | Core: `POST /runs`, `GET /runs/:id`, `GET /runs/:id/offers` |
| Run event persistence and status mutation | Live SSE owns events; live status route remains NEEDS BACKEND | Core owns timeline/status; UI skips mock event writes in live mode |
| Lender/admin directory and dashboard data | Several live methods target planned paths | Define authenticated read/write routes for lenders, policies, offers, compliance, registry, queue and overview |
| Mock receipt creation | Live API intentionally throws; it never posts a fabricated receipt | Core/contract records actual disclosure receipts during presentation |
| Chain event append/live feed | Mock-only simulation | Live mode must read the indexer/RPC; never append synthetic events |
| Credential reads | Browser wallet only; no server credential-list endpoint | Live wallet provider reads local encrypted credential storage |
| Admin and Attack Lab authorization | Demo-only controls | Add authenticated/authorized core routes before exposing these operations |

The API inventory and endpoint statuses are maintained in [`apps/web/lib/api/README.md`](../apps/web/lib/api/README.md). Protocol ownership and wire formats are in [`PROTOCOL.md`](./PROTOCOL.md).
