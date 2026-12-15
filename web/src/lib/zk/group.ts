/**
 * Private approver groups (AegisQ role gate). Mirrors zk/circuits/role.circom:
 *   leaf      = Poseidon(secret)              (the member's public commitment)
 *   node      = Poseidon(left, right), depth 8, empty leaf = 0
 *   ext       = sha256("AEGISQ-ROLE-V1" || intent_hash) with the top 3 bits cleared
 *   nullifier = Poseidon(secret, ext)         (one approval per member per intent)
 * Public signals, in order: [nullifier, root, ext].
 */
import { poseidon1, poseidon2 } from "poseidon-lite";

export const TREE_DEPTH = 8;
export const MAX_MEMBERS = 1 << TREE_DEPTH;
export const EXT_DOMAIN = new TextEncoder().encode("AEGISQ-ROLE-V1");
/** BN254 scalar field order. */
export const FR = 21888242871839275222246405745257275088548364400416034343698204186575808495617n;

export const toHex32 = (n: bigint) => n.toString(16).padStart(64, "0");
export const fromHex = (h: string) => BigInt("0x" + h.replace(/^0x/, ""));
export const hexToBytes = (h: string) => Uint8Array.from(h.replace(/^0x/, "").match(/../g) ?? [], (x) => parseInt(x, 16));
export const bytesToHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

export const commitmentOf = (secret: bigint) => poseidon1([secret]);
export const nullifierOf = (secret: bigint, ext: bigint) => poseidon2([secret, ext]);

/** A uniformly random 248-bit secret (always < r). Kept only by the member. */
export function newSecret(): bigint {
  const b = crypto.getRandomValues(new Uint8Array(31));
  return fromHex(bytesToHex(b));
}

/** The circuit's `ext` input for an account intent hash (32 bytes). */
export async function extFor(intentHash: Uint8Array): Promise<bigint> {
  if (intentHash.length !== 32) throw new Error("intent hash must be 32 bytes");
  const msg = new Uint8Array(EXT_DOMAIN.length + 32);
  msg.set(EXT_DOMAIN, 0);
  msg.set(intentHash, EXT_DOMAIN.length);
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", msg as BufferSource));
  h[0] &= 0x1f;
  return fromHex(bytesToHex(h));
}

export interface MerklePath {
  elements: bigint[];
  indices: number[];
}

/** Fixed-depth Poseidon tree over member commitments in the given order. */
export function buildTree(commitments: bigint[]): { root: bigint; path: (index: number) => MerklePath } {
  if (commitments.length === 0) throw new Error("a group needs at least one member");
  if (commitments.length > MAX_MEMBERS) throw new Error(`at most ${MAX_MEMBERS} members`);
  for (const c of commitments) if (c <= 0n || c >= FR) throw new Error("commitment is not a field element");
  const zeros = [0n];
  for (let i = 0; i < TREE_DEPTH; i++) zeros.push(poseidon2([zeros[i], zeros[i]]));
  const layers: bigint[][] = [commitments.slice()];
  for (let d = 0; d < TREE_DEPTH; d++) {
    const cur = layers[d];
    const next: bigint[] = [];
    for (let i = 0; i < Math.max(1, Math.ceil(cur.length / 2)); i++) next.push(poseidon2([cur[2 * i] ?? zeros[d], cur[2 * i + 1] ?? zeros[d]]));
    layers.push(next);
  }
  return {
    root: layers[TREE_DEPTH][0],
    path(index: number) {
      if (index < 0 || index >= commitments.length) throw new Error("member index out of range");
      const elements: bigint[] = [];
      const indices: number[] = [];
      let idx = index;
      for (let d = 0; d < TREE_DEPTH; d++) {
        elements.push(layers[d][idx ^ 1] ?? zeros[d]);
        indices.push(idx & 1);
        idx >>= 1;
      }
      return { elements, indices };
    },
  };
}

/** Parses a member commitment typed or pasted as 64 hex characters. */
export function parseCommitment(raw: string): { ok: true; value: bigint } | { ok: false; error: string } {
  const h = raw.trim().toLowerCase().replace(/^0x/, "");
  if (!/^[0-9a-f]{64}$/.test(h)) return { ok: false, error: "A commitment is 64 hex characters" };
  const v = fromHex(h);
  if (v === 0n || v >= FR) return { ok: false, error: "Not a valid field element" };
  return { ok: true, value: v };
}
