import { describe, expect, it } from "vitest";
import { derToRawLowS, p256PointFromSpki } from "./passkey";

const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const big = (b: Uint8Array) => b.reduce((a, x) => (a << 8n) | BigInt(x), 0n);
function intBytes(v: bigint): Uint8Array {
  const hex = v.toString(16).padStart(64, "0");
  let b = Uint8Array.from(hex.match(/../g)!.map((h) => parseInt(h, 16)));
  while (b.length > 1 && b[0] === 0 && b[1] < 0x80) b = b.slice(1);
  if (b[0] & 0x80) b = Uint8Array.from([0, ...b]);
  return b;
}
function der(r: bigint, s: bigint): Uint8Array {
  const R = intBytes(r);
  const S = intBytes(s);
  return Uint8Array.from([0x30, 4 + R.length + S.length, 0x02, R.length, ...R, 0x02, S.length, ...S]);
}

async function keyAndSig(msg: Uint8Array) {
  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const spki = new Uint8Array(await crypto.subtle.exportKey("spki", kp.publicKey));
  const raw = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, kp.privateKey, msg as BufferSource));
  return { kp, spki, raw };
}

describe("passkey helpers", () => {
  it("extracts the uncompressed point from a P-256 SPKI", async () => {
    const { kp, spki } = await keyAndSig(new Uint8Array([1]));
    const point = p256PointFromSpki(spki);
    const rawPub = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
    expect(point).toHaveLength(65);
    expect(point[0]).toBe(4);
    expect(Array.from(point)).toEqual(Array.from(rawPub));
  });

  it("rejects a non-P-256 SPKI", () => {
    expect(() => p256PointFromSpki(new Uint8Array(44))).toThrow();
  });

  it("converts DER to raw r||s, normalizing high S to low S, and the result verifies", async () => {
    const msg = new TextEncoder().encode("aegisq passkey");
    const { kp, raw } = await keyAndSig(msg);
    const r = big(raw.slice(0, 32));
    const s = big(raw.slice(32));
    const low = s > N / 2n ? N - s : s;
    const high = N - low;
    for (const variant of [der(r, low), der(r, high)]) {
      const out = derToRawLowS(variant);
      expect(out).toHaveLength(64);
      expect(big(out.slice(0, 32))).toBe(r);
      expect(big(out.slice(32))).toBe(low);
      expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, kp.publicKey, out as BufferSource, msg as BufferSource)).toBe(true);
    }
  });

  it("rejects malformed or out-of-range DER", () => {
    expect(() => derToRawLowS(new Uint8Array([0x31, 0]))).toThrow();
    expect(() => derToRawLowS(der(0n, 1n))).toThrow();
    expect(() => derToRawLowS(der(1n, N))).toThrow();
  });
});
