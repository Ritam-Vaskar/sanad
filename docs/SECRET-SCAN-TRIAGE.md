# Secret scan triage

## Scope and result

Gitleaks v8.24.2 was run with `--redact=100`. The working-tree scan produced
10 findings and the full-history scan produced 21 findings (31 finding
records total). Reports were written under `/tmp`; secret and match fields
were not displayed. Gitleaks' `dir` command is filesystem-only; this version
does not accept a `--no-git` flag.

All findings are `generic-api-key` matches in borrower `did` fields. The
matched substrings are 34–38 characters with mixed characters and DID-style
punctuation. None match the checked provider-key prefixes or the `0x` plus
64-hex private-key format. Each finding is classified A: synthetic/demo data.
There are no B, C, or D findings, so no credential rotation is indicated by
this scan.

| Rule | File | Lines and finding commit | First-seen commit | Scope | Classification and reasoning | Action |
|---|---|---|---|---|---|---|
| `generic-api-key` | `apps/web/data/borrowers.json` | 7, 20, 33, 46, 60, 73, 86, 99, 112, 125; `a0d068e8` | `49bfa8fe` | Both: 10 working-tree and 10 history findings | A. Mock borrower DID values consumed through `apps/web/lib/api/seed-data.ts`; no provider-key format. Finding commit message: “fixes”. | Exact fingerprints in `.gitleaksignore` only. |
| `generic-api-key` | `data/borrowers.json` | 2–11; `49bfa8fe` | `49bfa8fe` | History only: 10 findings | A. Dummy borrower data from the initial UI flow. Commit message: “initial UI flow made with dummy data”. | Exact fingerprints in `.gitleaksignore` only. |
| `generic-api-key` | `data/borrowers.json` | 2; `1b6d3c06` | `49bfa8fe` | History only: 1 finding | A. Synthetic DID already present in the initial data. Commit message: “update flow, test types,”. | Exact fingerprint in `.gitleaksignore` only. |

## Data-path and exposure checks

- Git recorded `data/borrowers.json` as a 100% rename to
  `apps/web/data/borrowers.json` in `ed18adcd`. The parsed JSON and the set of
  10 DID values are equal across the rename. The root path is absent at the
  current revision; only the app path is tracked.
- Hash-based comparison found none of the 10 matched DID values in safe,
  tracked text files outside data directories across reachable history.
- No env/key/pem/keystore-like paths were added in history. There are no
  tracked files currently ignored by `.gitignore`.

## Exception scope and future fixtures

`.gitleaksignore` contains the exact fingerprints for these findings, not a
path-wide or rule-wide exception. `.gitleaks.toml` remains unchanged and
continues extending the default rules. New matches at other lines or commits
remain visible for triage.

To reduce future false positives, consider replacing fixture DIDs with
obviously synthetic values such as `did:example:borrower-01` if accepted by
the seed schema. A synthetic-data marker would clarify intent but would not
by itself prevent this detector from matching a DID value.
