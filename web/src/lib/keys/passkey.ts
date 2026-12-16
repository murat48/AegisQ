/**
 * WebAuthn passkeys for Hybrid mode. The private key never leaves the
 * authenticator; AegisQ only keeps the public key and credential id, which are
 * also stored on-chain. Assertions sign the Soroban authorization payload (the
 * WebAuthn challenge), the same 32 bytes the ML-DSA signature covers.
 */

/** P-256 group order. */
const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;

export interface NewPasskey {
  credentialId: Uint8Array;
  /** Uncompressed SEC-1 point, 65 bytes. */
  publicKey: Uint8Array;
  rpId: string;
  rpIdHash: Uint8Array;
}

export interface PasskeyAssertion {
  authenticatorData: Uint8Array;
  clientDataJSON: Uint8Array;
  /** r || s, 64 bytes, low-S. */
  signature: Uint8Array;
}

export function webauthnAvailable(): boolean {
  return typeof window !== "undefined" && typeof window.PublicKeyCredential === "function" && window.isSecureContext;
}

async function sha256(b: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", b as BufferSource));
}

/** Extracts the 65-byte point from a P-256 SubjectPublicKeyInfo (91 bytes DER). */
export function p256PointFromSpki(spki: Uint8Array): Uint8Array {
  if (spki.length !== 91 || spki[26] !== 0x04) throw new Error("The authenticator did not return a P-256 public key.");
  return spki.slice(26);
}

const toBig = (b: Uint8Array) => b.reduce((acc, x) => (acc << 8n) | BigInt(x), 0n);
function toBytes32(v: bigint): Uint8Array {
  const out = new Uint8Array(32);
  for (let i = 31; i >= 0; i--) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

/** ECDSA DER (SEQUENCE{INTEGER r, INTEGER s}) to raw r || s with s normalized to the lower half. */
export function derToRawLowS(der: Uint8Array): Uint8Array {
  let i = 0;
  const expect = (tag: number) => {
    if (der[i++] !== tag) throw new Error("Malformed ECDSA signature");
  };
  const len = () => {
    let l = der[i++];
    if (l & 0x80) {
      const n = l & 0x7f;
      l = 0;
      for (let k = 0; k < n; k++) l = (l << 8) | der[i++];
    }
    return l;
  };
  expect(0x30);
  len();
  expect(0x02);
  const rl = len();
  const r = toBig(der.slice(i, i + rl));
  i += rl;
  expect(0x02);
  const sl = len();
  let s = toBig(der.slice(i, i + sl));
  if (r <= 0n || r >= N || s <= 0n || s >= N) throw new Error("ECDSA signature out of range");
  if (s > N / 2n) s = N - s;
  const out = new Uint8Array(64);
  out.set(toBytes32(r), 0);
  out.set(toBytes32(s), 32);
  return out;
}

/** Creates a passkey bound to this site. Requires user verification. */
export async function registerPasskey(userName: string): Promise<NewPasskey> {
  if (!webauthnAvailable()) throw new Error("Passkeys are not available in this browser or context (needs HTTPS or localhost).");
  const rpId = window.location.hostname;
  const cred = (await navigator.credentials.create({
    publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      rp: { id: rpId, name: "AegisQ" },
      user: { id: crypto.getRandomValues(new Uint8Array(16)), name: userName, displayName: userName },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }],
      authenticatorSelection: { userVerification: "required", residentKey: "preferred" },
      attestation: "none",
      timeout: 120_000,
    },
  })) as PublicKeyCredential | null;
  if (!cred) throw new Error("Passkey creation was cancelled.");
  const resp = cred.response as AuthenticatorAttestationResponse;
  if (resp.getPublicKeyAlgorithm() !== -7) throw new Error("The authenticator did not create a P-256 (ES256) key.");
  const spki = resp.getPublicKey();
  if (!spki) throw new Error("The browser did not expose the passkey's public key.");
  return {
    credentialId: new Uint8Array(cred.rawId),
    publicKey: p256PointFromSpki(new Uint8Array(spki)),
    rpId,
    rpIdHash: await sha256(new TextEncoder().encode(rpId)),
  };
}

/** Asks the authenticator to sign `challenge` (the Soroban auth payload). */
export async function assertPasskey(credentialId: Uint8Array, challenge: Uint8Array): Promise<PasskeyAssertion> {
  if (!webauthnAvailable()) throw new Error("This account is in Hybrid mode and needs its passkey, but passkeys are not available here.");
  let cred: PublicKeyCredential | null;
  try {
    cred = (await navigator.credentials.get({
      publicKey: {
        challenge: challenge as BufferSource,
        rpId: window.location.hostname,
        allowCredentials: [{ type: "public-key", id: credentialId as BufferSource }],
        userVerification: "required",
        timeout: 120_000,
      },
    })) as PublicKeyCredential | null;
  } catch (e) {
    const why = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    throw new Error(`Passkey signature failed, nothing was submitted (${why}). This Hybrid account needs its passkey and its ML-DSA key.`);
  }
  if (!cred) throw new Error("Passkey signature was cancelled.");
  const resp = cred.response as AuthenticatorAssertionResponse;
  return {
    authenticatorData: new Uint8Array(resp.authenticatorData),
    clientDataJSON: new Uint8Array(resp.clientDataJSON),
    signature: derToRawLowS(new Uint8Array(resp.signature)),
  };
}
