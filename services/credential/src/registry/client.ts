import { Contract, JsonRpcProvider, Wallet, ZeroHash } from "ethers";

const REGISTRY_ABI = [
  "function getIssuer(address issuerKeyAddr) view returns (tuple(string did, bytes32 keyHash, bytes32 schemaHash, bytes32 statusRoot, bool active, bool registered))",
  "function isIssuerActive(address issuerKeyAddr) view returns (bool)",
  "function getStatusRoot(address issuerKeyAddr) view returns (bytes32)",
  "function updateStatusRoot(address issuer, bytes32 root)",
];

const MAINNET_CHAIN_IDS = new Set([1, 10, 56, 137, 8453, 42161]);

export interface RegistryIssuerInfo {
  did: string;
  keyHash: string;
  schemaHash: string;
  statusRoot: string;
  active: boolean;
  registered: boolean;
}

export interface TrustRegistryClient {
  getIssuer(issuerAddr: string): Promise<RegistryIssuerInfo | null>;
  isIssuerActive(issuerAddr: string): Promise<boolean>;
  getStatusRoot(issuerAddr: string): Promise<string>;
  updateStatusRoot(issuerAddr: string, root: string): Promise<{ txHash?: string }>;
}

export class InMemoryTrustRegistryClient implements TrustRegistryClient {
  private readonly records = new Map<string, RegistryIssuerInfo>();

  seedIssuer(issuerAddr: string, info: Omit<RegistryIssuerInfo, "registered">): void {
    this.records.set(issuerAddr.toLowerCase(), {
      ...info,
      registered: true,
    });
  }

  removeIssuer(issuerAddr: string): void {
    this.records.delete(issuerAddr.toLowerCase());
  }

  setIssuerActive(issuerAddr: string, active: boolean): void {
    const key = issuerAddr.toLowerCase();
    const current = this.records.get(key);
    if (!current) {
      throw new Error(`Issuer ${issuerAddr} not registered.`);
    }
    this.records.set(key, { ...current, active });
  }

  async getIssuer(issuerAddr: string): Promise<RegistryIssuerInfo | null> {
    return this.records.get(issuerAddr.toLowerCase()) ?? null;
  }

  async isIssuerActive(issuerAddr: string): Promise<boolean> {
    const rec = this.records.get(issuerAddr.toLowerCase());
    return Boolean(rec && rec.registered && rec.active);
  }

  async getStatusRoot(issuerAddr: string): Promise<string> {
    return this.records.get(issuerAddr.toLowerCase())?.statusRoot ?? ZeroHash;
  }

  async updateStatusRoot(issuerAddr: string, root: string): Promise<{ txHash?: string }> {
    const key = issuerAddr.toLowerCase();
    const current = this.records.get(key);
    if (!current || !current.registered) {
      throw new Error(`Issuer ${issuerAddr} not registered in registry.`);
    }
    this.records.set(key, { ...current, statusRoot: root });
    return {};
  }
}

export class EthersTrustRegistryClient implements TrustRegistryClient {
  private readonly provider: JsonRpcProvider;
  private readonly contract: Contract;
  private readonly signerKey?: string;

  constructor(options: { rpcUrl: string; registryAddress: string; signerKey?: string }) {
    this.provider = new JsonRpcProvider(options.rpcUrl);
    this.contract = new Contract(options.registryAddress, REGISTRY_ABI, this.provider);
    this.signerKey = options.signerKey;
  }

  private async assertAllowedNetwork(): Promise<void> {
    const network = await this.provider.getNetwork();
    const chainId = Number(network.chainId);
    if (MAINNET_CHAIN_IDS.has(chainId)) {
      throw new Error(`Refusing to interact with mainnet chainId ${chainId}.`);
    }
  }

  async getIssuer(issuerAddr: string): Promise<RegistryIssuerInfo | null> {
    await this.assertAllowedNetwork();
    const res = await this.contract.getIssuer(issuerAddr);
    if (!res.registered) return null;
    return {
      did: res.did,
      keyHash: res.keyHash,
      schemaHash: res.schemaHash,
      statusRoot: res.statusRoot,
      active: res.active,
      registered: res.registered,
    };
  }

  async isIssuerActive(issuerAddr: string): Promise<boolean> {
    await this.assertAllowedNetwork();
    return Boolean(await this.contract.isIssuerActive(issuerAddr));
  }

  async getStatusRoot(issuerAddr: string): Promise<string> {
    await this.assertAllowedNetwork();
    return String(await this.contract.getStatusRoot(issuerAddr));
  }

  async updateStatusRoot(issuerAddr: string, root: string): Promise<{ txHash?: string }> {
    await this.assertAllowedNetwork();
    if (!this.signerKey) {
      throw new Error("Cannot call updateStatusRoot without a configured signer key.");
    }
    const wallet = new Wallet(this.signerKey, this.provider);
    const connected = this.contract.connect(wallet) as Contract;
    const tx = await connected.updateStatusRoot(issuerAddr, root);
    const receipt = await tx.wait();
    return { txHash: receipt?.hash ?? tx.hash };
  }
}
