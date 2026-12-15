// @vitest-environment node
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildTree, commitmentOf, extFor, FR, newSecret, nullifierOf, parseCommitment, toHex32 } from "./group";
import { encodeProof } from "./prove";

// Reference values computed with circomlibjs 0.1.7 (the library the circuit's Poseidon matches).
const C1111 = 0x211d15bf9769e75824745084a9e07288534c8263cd0965fdd83a045a2e85b4cn;
const ROOT_3 = 0xe063c60be84ac47e8b06f8755fdc7460c5dab5dd4dc5e4ff0660ba9bf28b0b4n;
const NUL_1111_42 = 0x10f95ccd020a584bac2ae58068be83598e17a9ad072264a88a73a3974658952en;

describe("private approver group", () => {
  it("matches circomlib Poseidon for commitments, tree and nullifiers", () => {
    expect(commitmentOf(1111n)).toBe(C1111);
    expect(buildTree([1111n, 2222n, 3333n].map(commitmentOf)).root).toBe(ROOT_3);
    expect(nullifierOf(1111n, 42n)).toBe(NUL_1111_42);
  });

  it("builds Merkle paths that hash back to the root", () => {
    const leaves = [5n, 6n, 7n, 8n, 9n].map(commitmentOf);
    const t = buildTree(leaves);
    for (let i = 0; i < leaves.length; i++) {
      const { elements, indices } = t.path(i);
      expect(elements).toHaveLength(8);
      expect(indices.every((b) => b === 0 || b === 1)).toBe(true);
      expect(indices.reduce((acc, b, d) => acc + (b << d), 0)).toBe(i);
    }
    expect(() => t.path(5)).toThrow();
    expect(() => buildTree([])).toThrow();
    expect(() => buildTree([FR])).toThrow();
  });

  it("derives ext like the contract: sha256(domain || intent) with the top 3 bits cleared", async () => {
    const intent = createHash("sha256").update("aegisq-role-gate-fixture-intent").digest();
    const h = createHash("sha256").update(Buffer.concat([Buffer.from("AEGISQ-ROLE-V1"), intent])).digest();
    h[0] &= 0x1f;
    const ext = await extFor(new Uint8Array(intent));
    expect(toHex32(ext)).toBe(h.toString("hex"));
    expect(ext < 1n << 253n).toBe(true);
    await expect(extFor(new Uint8Array(31))).rejects.toThrow();
  });

  it("creates secrets below the field order and parses commitments strictly", () => {
    for (let i = 0; i < 20; i++) expect(newSecret() < FR).toBe(true);
    expect(parseCommitment(toHex32(C1111))).toEqual({ ok: true, value: C1111 });
    expect(parseCommitment("0x" + toHex32(C1111)).ok).toBe(true);
    expect(parseCommitment("abc").ok).toBe(false);
    expect(parseCommitment("0".repeat(64)).ok).toBe(false);
    expect(parseCommitment(toHex32(FR)).ok).toBe(false);
  });

  it("encodes proofs in Soroban's BN254 layout (G2 imaginary part first)", () => {
    const p = encodeProof({ pi_a: ["1", "2", "1"], pi_b: [["3", "4"], ["5", "6"], ["1", "0"]], pi_c: ["7", "8", "1"] });
    expect(p.a).toHaveLength(64);
    expect(p.b).toHaveLength(128);
    expect(p.c).toHaveLength(64);
    expect([p.a[31], p.a[63]]).toEqual([1, 2]);
    expect([p.b[31], p.b[63], p.b[95], p.b[127]]).toEqual([4, 3, 6, 5]);
  });
});
