import { describe, expect, it } from "vitest";
import { fingerprint, generateSeedHex, publicKeyFromSeed, SIGNATURE_BYTES, signWithSeed, verifyLocally, PUBLIC_KEY_BYTES } from "./mldsa";

describe("ML-DSA-65 adapter", () => {
  it("derives deterministic 1952-byte keys and 3309-byte signatures bound to the AegisQ context", async () => {
    const seed = generateSeedHex();
    const pk = publicKeyFromSeed(seed);
    expect(pk.length).toBe(PUBLIC_KEY_BYTES);
    expect(publicKeyFromSeed(seed)).toEqual(pk);
    const msg = new TextEncoder().encode("intent");
    const sig = signWithSeed(seed, msg);
    expect(sig.length).toBe(SIGNATURE_BYTES);
    expect(verifyLocally(pk, msg, sig)).toBe(true);
    expect(verifyLocally(pk, new TextEncoder().encode("intent2"), sig)).toBe(false);
    expect(await fingerprint(pk)).toMatch(/^([0-9a-f]{4} ){7}[0-9a-f]{4}$/);
  });
  it("rejects malformed seeds", () => {
    expect(() => publicKeyFromSeed("abc")).toThrow();
  });
});
