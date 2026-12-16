/**
 * ML-DSA-65 signing adapter (FIPS 204, pure mode with context), backed by
 * @noble/post-quantum. Secret keys are derived from the seed inside each call
 * and never returned.
 */
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";

export const ML_DSA_VARIANT = "ML-DSA-65";
export const PUBLIC_KEY_BYTES = 1952;
export const SIGNATURE_BYTES = 3309;
/** FIPS 204 context string used by contracts/protected-account. */
export const ML_DSA_CONTEXT = new TextEncoder().encode("AegisQ/v1/soroban-auth");
/** Prefix of the signed message used by contracts/protected-account. */
export const MSG_DOMAIN = new TextEncoder().encode("AEGISQ-AUTH-V1");

/** Context of recovery-key signatures (`begin_recovery`), distinct from account auth. */
export const RECOVERY_CONTEXT = new TextEncoder().encode("AegisQ/v1/recovery");

const hexToBytes = (h: string) => {
  if (!/^[0-9a-fA-F]{64}$/.test(h)) throw new Error("Seed must be 32 bytes of hex (64 characters)");
  return Uint8Array.from(h.match(/../g)!.map((x) => parseInt(x, 16)));
};
export const bytesToHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

export function generateSeedHex(): string {
  return bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
}

export function isValidSeedHex(h: string): boolean {
  return /^[0-9a-fA-F]{64}$/.test(h.trim());
}

export function publicKeyFromSeed(seedHex: string): Uint8Array {
  return ml_dsa65.keygen(hexToBytes(seedHex)).publicKey;
}

/** Signs `message` with the AegisQ context. Returns the 3309-byte signature. */
export function signWithSeed(seedHex: string, message: Uint8Array): Uint8Array {
  const { secretKey } = ml_dsa65.keygen(hexToBytes(seedHex));
  try {
    return ml_dsa65.sign(message, secretKey, { context: ML_DSA_CONTEXT });
  } finally {
    secretKey.fill(0);
  }
}

/** Signs a `recovery_msg` with the recovery seed under the recovery context. */
export function signRecoveryWithSeed(seedHex: string, message: Uint8Array): Uint8Array {
  const { secretKey } = ml_dsa65.keygen(hexToBytes(seedHex));
  try {
    return ml_dsa65.sign(message, secretKey, { context: RECOVERY_CONTEXT });
  } finally {
    secretKey.fill(0);
  }
}

export function verifyLocally(publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array): boolean {
  return ml_dsa65.verify(signature, message, publicKey, { context: ML_DSA_CONTEXT });
}

/** SHA-256 fingerprint of the public key: first 16 bytes, grouped. */
export async function fingerprint(publicKey: Uint8Array): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", publicKey as BufferSource));
  return bytesToHex(d.slice(0, 16)).match(/.{4}/g)!.join(" ");
}
