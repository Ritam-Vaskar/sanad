# Shared policy rules

The pure validators in `lib/policy/` are shared by the borrower assistant, mock API, run simulator, lender verification checks, and Attack Lab. Rule identifiers are returned with denials so the same policy decision drives both audit entries and UI indicators.

| Rule | Enforced by | UI chip/message |
| --- | --- | --- |
| `amount_cap` | `validateMandate` clamps the maximum amount to ₹1,00,000. | Amount is above the maximum permitted cap. |
| `emi_range` | `validateMandate` rejects invalid EMI limits. | EMI must be at least ₹500 and no greater than the requested amount. |
| `lender_not_registered` | `validateMandate`, PEP lender lookup. | The selected lender is not registered. |
| `lender_inactive` | `validateMandate`, PEP lender lookup. | The selected lender is inactive. |
| `expiry_window` | `validateMandate` requires expiry within 24 hours. | Permission expiry must be in the future and within 24 hours. |
| `protected_category` | `validateMandate` disables protected claims. | Protected information cannot be included in a permission. |
| `accept_not_delegable` | `validateMandate` forces `allowAccept` false. | Only the borrower can accept a loan. |
| `mandate_missing` | PEP requires an existing mandate. | A signed mandate is required. |
| `mandate_signature_invalid` | PEP requires a valid mandate signature. | The mandate signature is invalid. |
| `mandate_revoked` | PEP and run simulator check revocation before each step. | The mandate has been revoked. |
| `mandate_expired` | PEP checks the mandate expiry before each action. | The mandate has expired. |
| `action_not_allowed` | PEP checks the action against the allowed action set. | This action is not permitted by the mandate. |
| `mandate_cap_exceeded` | PEP checks requested amount and EMI against signed limits. | The requested amount or EMI exceeds mandate limits. |
| `lender_not_allowed` | PEP checks lender membership in the signed mandate. | The lender is not in the signed mandate. |
| `lender_in_mandate` | PEP permits a request only for a registered, active, allowed lender. | Lender is included in your permission. |
| `disclosure_not_permitted` | PEP checks requested categories against mandate disclosures. | The requested disclosure is not permitted. |
| `disclosure_subset_of_mandate` | PEP allows only categories included in the mandate. | Requested proofs are within your permission. |
| `bank_statement_never_allowed` | PEP always denies raw bank statements. | Bank statements can never be disclosed by the agent. |
| `signature_invalid` | Presentation verifier checks the issuer signature; acceptance validates typed-data binding. | Credential signature verification failed. |
| `issuer_not_in_registry` | Presentation verifier checks issuer registry status. | Credential issuer is not trusted in the registry. |
| `credential_expired` | Presentation verifier checks credential validity dates. | Credential has expired. |
| `credential_revoked` | Presentation verifier checks the issuer status-list bit. | Credential has been revoked. |
| `key_binding_invalid` | Presentation verifier checks the holder binding. | Presentation is not bound to the holder key. |
| `nonce_already_used` | Presentation and acceptance validators reject consumed nonces. | Presentation nonce has already been used. |
| `audience_mismatch` | Presentation verifier checks the lender audience. | Presentation audience does not match the request. |
| `request_expired` | Presentation and acceptance validators check request/offer expiry. | Presentation request has expired. |
| `human_signature_required` | PEP denies agent acceptance; acceptance validator requires a fresh borrower signature. | A fresh borrower signature is required for acceptance. |

Mock signing and registry checks are prototype behavior only. They are not substitutes for cryptographic signature verification, trusted backend authorization, or chain state.
