# WSL2 development setup

Run the repository's backend, contract, and container tooling inside a WSL2 Linux distribution. Keep the clone in the Linux filesystem (for example, `~/src/sanad`), not under `/mnt/c`; this avoids slow file access, permission mismatches, and line-ending problems.

## Initial setup

From the WSL2 terminal:

1. Install Git, Node.js, pnpm, Python 3, GNU Make, and Foundry using their official Linux installation instructions.
2. Install Docker Desktop on Windows and enable its WSL2 integration for the chosen distribution. Run Docker commands from that distribution.
3. Clone the repository under your Linux home directory, then install JavaScript dependencies with `pnpm install`.
4. Create local environment files by copying the relevant `.env.example` templates. Keep all values local and empty until a specific development phase requires them. Never put secrets in `NEXT_PUBLIC_*` variables.

## Foundry

Use Foundry's Linux installation (`foundryup`) from WSL2. Run `forge build` and `forge test` from the repository root or `contracts/` as appropriate. Do not deploy until the contract tests pass and the deployment script verifies the testnet allowlist.

After deploying locally or to an approved testnet, sync the contract addresses and chain ID:

```sh
pnpm sync:deployments
```

This copies `shared/deployments.json` to the web app and updates only public address/chain-ID values in `.env.example` templates. It rejects mainnet and unsupported chain IDs; it never reads or writes private keys. Pass `--source <path>` to sync from a different deployment JSON file.

## Python

Create and activate an isolated environment from WSL2:

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r services/core/requirements.txt
```

Run Python services and tests from the activated environment. Future Python scripts must enforce the same `ALLOWED_CHAIN_IDS` testnet-only policy as `shared/testnet-guard.ts`, including rejecting any allowlist containing a mainnet chain ID.

## Make

Install GNU Make in the WSL2 distribution and run targets from the repository root, for example:

```sh
make scan-secrets
make test
```

The secret scan requires Gitleaks v8.24.2. The pre-commit configuration pins that release; it is older than the 14-day release-age window and does not add a pnpm dependency.

Install the configured Git hook from WSL2:

```sh
python3 -m pip install pre-commit
pre-commit install
```

## Docker

With Docker Desktop's WSL2 integration enabled, use the repository's Compose commands from the WSL2 clone:

```sh
docker compose up --build
docker compose down
```

Keep source files in the WSL filesystem even when Docker Desktop is installed on Windows. Do not commit populated local env files.

## Line endings and chain safety

`.gitattributes` enforces LF endings for scripts, shell scripts, Solidity, and Python files. Keep this setting enabled and avoid editing the WSL2 working tree through Windows tools that rewrite line endings.

The TypeScript chain guard is in `shared/testnet-guard.ts`. Before adding Python or Foundry scripts that connect to a chain, implement equivalent checks: require the requested chain ID in `ALLOWED_CHAIN_IDS` and fail if the list contains any mainnet ID (`1`, `10`, `56`, `137`, `8453`, or `42161`).
