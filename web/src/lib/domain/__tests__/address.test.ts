import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { checkAddress, compareAddresses, findLookalikes } from "../address";

const trusted = "GDP32EETVM2INPR3TKXPSPOU3DYXYB6VQ7ZBHDVR564UZ64453PSOGOA";

/** Brute-force a valid address sharing the first `pre` characters (after G) with `target`. */
function lookalike(target: string, pre: number): string {
  for (let i = 0; i < 2_000_000; i++) {
    const k = Keypair.random().publicKey();
    if (k.slice(0, pre) === target.slice(0, pre)) return k;
  }
  throw new Error("no lookalike found");
}

describe("checkAddress", () => {
  it("accepts valid G and C addresses", () => {
    expect(checkAddress(trusted)).toMatchObject({ ok: true, kind: "account" });
    expect(checkAddress("CDWLOTBOANB5AMAFNDXLNFV4TG63KHOKPXMAPGRRUWQMXRLQ3LBLD6EZ")).toMatchObject({ ok: true, kind: "contract" });
  });
  it("rejects checksum errors, muxed addresses and secret keys", () => {
    const bad = trusted.slice(0, -1) + (trusted.endsWith("A") ? "B" : "A");
    expect(checkAddress(bad).ok).toBe(false);
    expect(checkAddress("MA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJUAAAAAAAAAAAAGZFQ").ok).toBe(false);
    const secret = Keypair.random().secret();
    const r = checkAddress(secret);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/SECRET/);
    expect(StrKey.isValidEd25519SecretSeed(secret)).toBe(true);
  });
});

describe("compareAddresses", () => {
  it("reports identical addresses", () => {
    const c = compareAddresses(trusted, trusted);
    expect(c.identical).toBe(true);
    expect(c.lookalike).toBe(false);
    expect(c.diffIndices).toEqual([]);
  });
  it("flags a matching prefix as a lookalike and lists differing positions", () => {
    const fake = lookalike(trusted, 3);
    const c = compareAddresses(trusted, fake, 2);
    expect(c.prefixMatch).toBeGreaterThanOrEqual(3);
    expect(c.lookalike).toBe(true);
    expect(c.diffIndices.length).toBeGreaterThan(0);
    for (const i of c.diffIndices) expect(trusted[i]).not.toBe(fake[i]);
  });
  it("detects matching suffix (what wallets show at the end)", () => {
    const a = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWXYZ";
    const b = "GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBWXYZ";
    const c = compareAddresses(a, b);
    expect(c.suffixMatch).toBe(4);
    expect(c.lookalike).toBe(true);
  });
  it("does not treat the shared type prefix alone as a lookalike", () => {
    const other = Keypair.random().publicKey();
    const c = compareAddresses(trusted, other);
    if (c.prefixMatch < 5 && c.suffixMatch < 4) expect(c.lookalike).toBe(false);
  });
  it("findLookalikes ignores exact matches", () => {
    expect(findLookalikes(trusted, [trusted])).toEqual([]);
  });
});
