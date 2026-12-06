import assert from "node:assert/strict";
import { after, test } from "node:test";
import bs58 from "bs58";
import { buildApp } from "../src/app.js";
import {
  didKeyToJwk,
  didKeyToPublicKey,
  jwkToDidKey,
  publicKeyToDidKey,
  resolveDidKey,
  verifyDidKeyMatchesJwk,
} from "../src/crypto/did.js";
import { generateSecp256k1KeyPair } from "../src/crypto/secp256k1.js";

const app = buildApp({ logger: false });

after(async () => {
  await app.close();
});

test("did:key encodes secp256k1 public key with multicodec 0xe7 and base58btc", () => {
  const keyPair = generateSecp256k1KeyPair();
  const did = publicKeyToDidKey(keyPair.publicKey);

  assert.ok(did.startsWith("did:key:z"));
  const decoded = bs58.decode(did.slice("did:key:z".length));
  assert.equal(decoded[0], 0xe7);
  assert.equal(decoded[1], 0x01);
  assert.equal(decoded.length, 35);

  const recoveredPub = didKeyToPublicKey(did);
  assert.deepEqual(Buffer.from(recoveredPub), Buffer.from(keyPair.publicKey));
  assert.deepEqual(didKeyToJwk(did), keyPair.jwk);
  assert.equal(jwkToDidKey(keyPair.jwk), did);
  assert.equal(verifyDidKeyMatchesJwk(did, keyPair.jwk), true);

  const doc = resolveDidKey(did);
  assert.equal(doc.id, did);
  assert.equal(doc.verificationMethod[0].type, "JsonWebKey2020");
  assert.deepEqual(doc.verificationMethod[0].publicKeyJwk, keyPair.jwk);
});

test("did:key resolver rejects malformed or wrong-multicodec DIDs", () => {
  assert.throws(() => didKeyToPublicKey("did:web:kyc.sanad.demo"));
  // Ed25519 multicodec [0xed, 0x01] + 32 zero bytes
  const fakeEd25519 = new Uint8Array(34);
  fakeEd25519[0] = 0xed;
  fakeEd25519[1] = 0x01;
  assert.throws(() => didKeyToPublicKey(`did:key:z${bs58.encode(fakeEd25519)}`));
});

test("serves /.well-known/did.json for kyc, gig, and aa issuers", async () => {
  for (const slug of ["kyc", "gig", "aa"]) {
    const res = await app.inject({
      method: "GET",
      url: `/${slug}/.well-known/did.json`,
    });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.id, `did:web:${slug}.sanad.demo`);
    assert.equal(body.verificationMethod.length, 1);
    assert.equal(body.verificationMethod[0].publicKeyJwk.crv, "secp256k1");
    assert.equal(body.verificationMethod[0].publicKeyJwk.alg, "ES256K");
  }

  const keyPair = generateSecp256k1KeyPair();
  const holderDid = publicKeyToDidKey(keyPair.publicKey);
  const resolved = await app.inject({
    method: "GET",
    url: `/did/resolve/${encodeURIComponent(holderDid)}`,
  });
  assert.equal(resolved.statusCode, 200);
  assert.equal(resolved.json().id, holderDid);
});
