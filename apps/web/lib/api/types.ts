/**
 * API group interfaces.
 *
 * Each group defines the contract between the UI and the data layer.
 * Mock implementations (current behaviour) and live implementations
 * (real fetch calls) both satisfy these interfaces.
 */

import type {
  ActivityEntry, AdminData, AgentRun, AttackScenario, AuditEntry,
  Borrower, ChainEvent, Credential, IssuedCredentialMetadata, Issuer, Lender, LenderPolicyDocument,
  LenderRequest, Mandate, Offer, RunStep, StatusList,
} from '@/types'
import type { SignedAcceptance } from '@/lib/protocol/types'

// ── credential group ─────────────────────────────────────────────────────────

export interface CredentialApi {
  /** POST /issue/:type */
  issueCredential(
    type: Credential['type'],
    subjectId: string,
    selectedIssuerId?: string,
  ): Promise<Credential>

  /** POST /revoke */
  revokeCredential(id: string): Promise<{ id: string; status: 'revoked' }>

  /** GET /status/:issuer/:listId */
  getStatusList(issuerId: string, listId?: string): Promise<StatusList | null>

  /** GET /profiles (synthetic issuer subject picker; no issued claims) */
  getIssuerSubjects(): Promise<Borrower[]>

  /** GET /issuers/:id/issued (metadata only; never returns claims) */
  getIssuedCredentials(issuerId: string): Promise<IssuedCredentialMetadata[]>

  /** GET /issuers/:id/activity */
  getIssuerActivity(issuerId: string): Promise<ActivityEntry[]>
}

// ── wallet-facing group ──────────────────────────────────────────────────────

export interface WalletApi {
  /** GET /profiles */
  getProfiles(): Promise<Borrower[]>

  /** GET /profiles/:id */
  getProfile(id: string): Promise<Borrower | null>

  /** Browser wallet only. Credentials and claims are never fetched from a server. */
  getCredentials(borrowerId: string): Promise<Credential[]>

  /** GET /mandates?borrower=address */
  getMandates(borrowerId: string): Promise<Mandate[]>
}

// ── mandate group ────────────────────────────────────────────────────────────

export type MandateProposal = {
  purpose: string
  maxAmount: number
  maxEmi: number
  allowedLenders: string[]
  sourceText: string
}

export type CreateMandateInput = Omit<Mandate, 'id' | 'mandateHash' | 'txHash' | 'status'> & {
  signature: string
}

export interface MandateApi {
  /** POST /mandates/proposal */
  proposeMandate(text: string): Promise<MandateProposal>

  /** POST /mandates */
  createMandate(input: CreateMandateInput): Promise<Mandate>

  /** POST /mandates/:id/revoke */
  revokeMandate(id: string): Promise<{ id: string; status: 'revoked' }>
}

// ── runs group ───────────────────────────────────────────────────────────────

export interface RunsApi {
  /** GET /runs/:id/events (SSE start) */
  startRun(mandateId: string): Promise<AgentRun>

  /** GET /runs/:id/events (SSE subscribe) */
  subscribeRun(runId: string): Promise<AgentRun | null>

  /** Mock timeline snapshot; live streams are delivered by RunEventsSource. */
  getRunEvents(runId: string): Promise<RunStep[]>

  /** Persist a mock timeline event; live run events are already backend-owned. */
  recordRunEvent(runId: string, event: RunStep): Promise<void>

  /** POST /runs/:id/accept */
  acceptOffer(
    runId: string,
    offerId: string,
    signedAcceptance: SignedAcceptance,
  ): Promise<{ runId: string; offerId: string; accepted: true; txHash?: string }>

  /** GET /runs/:id/offers */
  getOffers(runId: string): Promise<Offer[]>

  /** Mock simulator state transition; live support is a backend-owned run event. */
  setRunStatus(runId: string, status: string): Promise<void>
}

// ── activity group ───────────────────────────────────────────────────────────

export type MockReceiptInput = {
  mandateId: string
  lenderId: string
  categories: string[]
  requestId: string
}

export type ConsentReceipt = ActivityEntry & {
  mandateId: string
  lenderId: string
  categories: string[]
  requestId: string
  commitmentHash: string
  txHash: string
  block: number
}

export interface ActivityApi {
  /** GET /activity?borrower= */
  getActivity(borrowerId: string): Promise<ActivityEntry[]>

  /** Mock-only synthetic receipt helper; disabled in live mode. */
  addMockReceipt(input: MockReceiptInput): Promise<ConsentReceipt>
}

// ── lender group ─────────────────────────────────────────────────────────────

export interface LenderApi {
  /** GET /lenders */
  getLenders(): Promise<Lender[]>

  /** GET /lenders/:id/requests */
  getLenderRequests(lenderId: string): Promise<LenderRequest[]>

  /** GET /lenders/:id/policy */
  getPolicies(lenderId?: string): Promise<LenderPolicyDocument[]>

  /** GET /lenders/:id/offers */
  getLenderOffers(lenderId: string): Promise<Offer[]>

  /** GET /lenders/:id/compliance (disclosed categories and retention metadata only) */
  getComplianceLog(lenderId: string): Promise<ActivityEntry[]>

  /** PUT /lenders/:id/policy */
  savePolicy(lenderId: string, values: { foirLimit?: number; feePercent?: number; minIncome?: number }): Promise<void>

  /** PATCH /lenders/:id/settings */
  saveSettings(lenderId: string, values: Partial<Pick<Lender, 'apiKeyMasked' | 'webhookUrl' | 'notifications'>>): Promise<void>

  /** POST /lenders/:id/api-key/rotate */
  rotateApiKey(lenderId: string): Promise<void>
}

// ── admin group ──────────────────────────────────────────────────────────────

export type AdminOverview = AdminData & { issuers: Issuer[]; lenders: Lender[] }

export type AuditVerifyResult = {
  valid: boolean
  brokenIndex: number
  entries: number
}

export interface AdminApi {
  /** GET /admin/overview */
  getAdminOverview(): Promise<AdminOverview>

  /** GET /issuers */
  getIssuers(): Promise<Issuer[]>

  /** GET /audit */
  getAuditLog(): Promise<AuditEntry[]>

  /** GET /audit/verify */
  verifyAuditChain(): Promise<AuditVerifyResult>

  /** GET /lab/attack-scenarios */
  getAttackScenarios(): Promise<AttackScenario[]>

  /** POST /admin/queue/:id/approve */
  approveRegistration(id: string, kind: 'issuer' | 'lender'): Promise<void>

  /** POST /admin/queue/:id/reject */
  rejectRegistration(id: string, kind: 'issuer' | 'lender', reason: string): Promise<void>

  /** POST /admin/issuers/:id/active */
  setIssuerActive(id: string, active: boolean): Promise<void>

  /** POST /admin/lenders/:id/active */
  setLenderActive(id: string, active: boolean): Promise<void>

  /** POST /admin/issuers/:id/rotate-key (prototype-only until backend support exists) */
  rotateIssuerKey(id: string): Promise<void>

  /** Prototype-only tamper fixture control; never enabled for live audit data. */
  setAuditTampering(enabled: boolean): Promise<void>
}

// ── chain group ──────────────────────────────────────────────────────────────

export interface ChainApi {
  /** Chain RPC / indexer query */
  getChainEvents(filter?: { type?: string; limit?: number }): Promise<ChainEvent[]>

  /** Mock-only simulated event append. Live chain data is read-only from the browser. */
  recordMockChainEvent(event: ChainEvent): Promise<void>

  /** Public mandate metadata from indexed chain events; contains no borrower claims. */
  getPublicMandates(): Promise<PublicMandate[]>

  /** Public receipt identifiers only; excludes borrower profile and claim values. */
  getPublicReceipts(): Promise<PublicReceipt[]>
}

export type PublicMandate = Pick<Mandate, 'id' | 'mandateHash' | 'expiresAt' | 'status' | 'txHash'>
export type PublicReceipt = Pick<ActivityEntry, 'id' | 'lenderId' | 'mandateId' | 'requestId' | 'timestamp' | 'txHash' | 'commitmentHash' | 'block'>

// ── combined ─────────────────────────────────────────────────────────────────

export type ApiGroupName =
  | 'credential'
  | 'wallet'
  | 'mandate'
  | 'runs'
  | 'activity'
  | 'lender'
  | 'admin'
  | 'chain'

export interface SanadApi {
  credential: CredentialApi
  wallet: WalletApi
  mandate: MandateApi
  runs: RunsApi
  activity: ActivityApi
  lender: LenderApi
  admin: AdminApi
  chain: ChainApi
}

