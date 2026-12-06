#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const MAINNET_CHAIN_IDS = new Set([1, 10, 56, 137, 8453, 42161]);
const SUPPORTED_CHAIN_IDS = new Set([31337, 84532, 80002, 11155111]);
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

function isAddress(value) {
  return typeof value === "string" && /^0x[0-9a-fA-F]{40}$/.test(value);
}

function resolveSourcePath(args) {
  const sourceFlagIndex = args.indexOf("--source");
  if (sourceFlagIndex !== -1 && args[sourceFlagIndex + 1]) {
    return path.resolve(rootDir, args[sourceFlagIndex + 1]);
  }
  const candidates = [
    path.join(rootDir, "shared", "deployments.json"),
    path.join(rootDir, "contracts", "deployments.json"),
    path.join(rootDir, "deployments.json"),
  ];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) {
    throw new Error("Could not find deployments.json in shared/, contracts/, or repo root.");
  }
  return found;
}

function validateDeployment(data) {
  if (!data || typeof data !== "object") {
    throw new Error("deployments.json must be a JSON object.");
  }
  const chainId = Number(data.chainId);
  if (!Number.isSafeInteger(chainId) || chainId < 1) {
    throw new Error("deployments.json chainId must be a positive integer.");
  }
  if (MAINNET_CHAIN_IDS.has(chainId)) {
    throw new Error(`Refusing to sync mainnet chainId ${chainId}; testnet/local only.`);
  }
  if (!SUPPORTED_CHAIN_IDS.has(chainId)) {
    throw new Error(`Refusing to sync unsupported chainId ${chainId}; use local Anvil or an approved testnet.`);
  }
  if (!isAddress(data.SanadTrustRegistry) || !isAddress(data.SanadMandateLedger)) {
    throw new Error("deployments.json must contain valid 20-byte addresses for SanadTrustRegistry and SanadMandateLedger.");
  }
  if (data.SanadTrustRegistry === ZERO_ADDRESS || data.SanadMandateLedger === ZERO_ADDRESS) {
    throw new Error("deployments.json contract addresses must not be the zero address.");
  }
  return {
    network: String(data.network || "testnet"),
    chainId,
    SanadTrustRegistry: data.SanadTrustRegistry,
    SanadMandateLedger: data.SanadMandateLedger,
  };
}

function updateEnvExample(filePath, updates) {
  if (!fs.existsSync(filePath)) return false;
  const original = fs.readFileSync(filePath, "utf8");
  const eol = original.includes("\r\n") ? "\r\n" : "\n";
  const lines = original.split(/\r?\n/);
  const found = new Set();

  const updated = lines.map((line) => {
    for (const [key, value] of Object.entries(updates)) {
      if (line.startsWith(`${key}=`)) {
        if (found.has(key)) {
          throw new Error(`${filePath} contains duplicate ${key} entries.`);
        }
        found.add(key);
        return `${key}=${value}`;
      }
    }
    return line;
  });

  const missing = Object.keys(updates).filter((key) => !found.has(key));
  if (missing.length > 0) {
    throw new Error(`${filePath} is missing required public deployment entries: ${missing.join(", ")}.`);
  }

  const nextContent = updated.join(eol);
  if (nextContent !== original) {
    fs.writeFileSync(filePath, nextContent, "utf8");
    return true;
  }
  return false;
}

function main() {
  const sourcePath = resolveSourcePath(process.argv.slice(2));
  const parsed = JSON.parse(fs.readFileSync(sourcePath, "utf8"));
  const deployment = validateDeployment(parsed);
  const formatted = `${JSON.stringify(deployment, null, 2)}\n`;

  const targets = [
    path.join(rootDir, "shared", "deployments.json"),
    path.join(rootDir, "apps", "web", "public", "deployments.json"),
  ];

  for (const target of targets) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, formatted, "utf8");
  }

  // Only update non-secret contract address and public chain ID placeholders in .env.example files.
  const deploymentEnvUpdates = {
    CHAIN_ID: String(deployment.chainId),
    REGISTRY_ADDRESS: deployment.SanadTrustRegistry,
    LEDGER_ADDRESS: deployment.SanadMandateLedger,
  };
  const webEnvUpdates = {
    NEXT_PUBLIC_CHAIN_ID: String(deployment.chainId),
    NEXT_PUBLIC_MANDATE_LEDGER_ADDRESS: deployment.SanadMandateLedger,
  };

  const envExamples = [
    { path: path.join(rootDir, ".env.example"), updates: { ...deploymentEnvUpdates, ...webEnvUpdates } },
    { path: path.join(rootDir, "contracts", ".env.example"), updates: deploymentEnvUpdates },
    { path: path.join(rootDir, "services", "core", ".env.example"), updates: deploymentEnvUpdates },
    { path: path.join(rootDir, "apps", "web", ".env.example"), updates: webEnvUpdates },
  ];

  const touchedEnvFiles = envExamples
    .filter(({ path: envFile }) => fs.existsSync(envFile))
    .filter(({ path: envFile, updates }) => updateEnvExample(envFile, updates));

  console.log(
    JSON.stringify(
      {
        syncedFrom: path.relative(rootDir, sourcePath),
        targets: targets.map((t) => path.relative(rootDir, t)),
        envExamplesUpdated: touchedEnvFiles.map(({ path: envFile }) => path.relative(rootDir, envFile)),
      },
      null,
      2,
    ),
  );
}

main();
