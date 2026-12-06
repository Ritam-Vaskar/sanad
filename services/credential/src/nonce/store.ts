import { Redis } from "ioredis";

export interface NonceStore {
  claimNonce(nonce: string, aud: string, ttlSeconds: number): Promise<boolean>;
  close(): Promise<void>;
}

export class InMemoryNonceStore implements NonceStore {
  private readonly used = new Map<string, number>();

  async claimNonce(nonce: string, aud: string, ttlSeconds: number): Promise<boolean> {
    const now = Date.now();
    for (const [k, expiresAt] of this.used.entries()) {
      if (expiresAt <= now) {
        this.used.delete(k);
      }
    }
    const key = `${aud}:${nonce}`;
    if (this.used.has(key)) {
      return false;
    }
    this.used.set(key, now + ttlSeconds * 1000);
    return true;
  }

  async close(): Promise<void> {
    this.used.clear();
  }
}

export class RedisNonceStore implements NonceStore {
  private readonly client: Redis;

  constructor(redisUrl: string) {
    this.client = new Redis(redisUrl, {
      maxRetriesPerRequest: 2,
      enableReadyCheck: true,
    });
  }

  async claimNonce(nonce: string, aud: string, ttlSeconds: number): Promise<boolean> {
    const key = `sanad:nonce:${aud}:${nonce}`;
    // Redis SET key "1" EX <ttl> NX behaves as atomic SETNX with TTL.
    const result = await this.client.set(key, "1", "EX", ttlSeconds, "NX");
    return result === "OK";
  }

  async close(): Promise<void> {
    await this.client.quit();
  }
}
