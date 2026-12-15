/**
 * Groth16 proving in the browser (snarkjs, loaded on demand) and conversion to
 * the Soroban BN254 encoding used by the role gate: G1 = be(x)||be(y),
 * G2 = be(x.c1)||be(x.c0)||be(y.c1)||be(y.c0).
 */
import { buildTree, extFor, hexToBytes, nullifierOf, toHex32 } from "./group";

export const ZK_WASM_URL = "/zk/role.wasm";
export const ZK_ZKEY_URL = "/zk/role_final.zkey";
export const ZK_VK_URL = "/zk/verification_key.json";

export interface SorobanProof {
  a: Uint8Array;
  b: Uint8Array;
  c: Uint8Array;
}

export interface PrivateApproval {
  nullifier: bigint;
  root: bigint;
  ext: bigint;
  proof: SorobanProof;
  /** snarkjs verified the proof against the published verification key before submission. */
  locallyVerified: boolean;
  ms: number;
}

type Snark = {
  groth16: {
    fullProve(input: Record<string, unknown>, wasm: string, zkey: string): Promise<{ proof: RawProof; publicSignals: string[] }>;
    verify(vk: unknown, publicSignals: string[], proof: RawProof): Promise<boolean>;
  };
};
interface RawProof {
  pi_a: string[];
  pi_b: string[][];
  pi_c: string[];
}

const h = (s: string) => toHex32(BigInt(s));
export const encodeProof = (p: RawProof): SorobanProof => ({
  a: hexToBytes(h(p.pi_a[0]) + h(p.pi_a[1])),
  b: hexToBytes(h(p.pi_b[0][1]) + h(p.pi_b[0][0]) + h(p.pi_b[1][1]) + h(p.pi_b[1][0])),
  c: hexToBytes(h(p.pi_c[0]) + h(p.pi_c[1])),
});

/**
 * Proves that `secret` is the commitment at `index` of `commitments` (the gate's
 * group, in order), bound to `intentHash`. Nothing leaves the browser but the
 * proof and its public signals.
 */
export async function provePrivateApproval(params: {
  secret: bigint;
  index: number;
  commitments: bigint[];
  intentHash: Uint8Array;
  expectedRoot: bigint;
}): Promise<PrivateApproval> {
  const { secret, index, commitments, intentHash, expectedRoot } = params;
  const tree = buildTree(commitments);
  if (tree.root !== expectedRoot) throw new Error("The member list does not match the gate's on-chain root.");
  const ext = await extFor(intentHash);
  const { elements, indices } = tree.path(index);
  const started = performance.now();
  const snarkjs = (await import("snarkjs")) as unknown as Snark;
  const input = {
    secret: secret.toString(),
    pathElements: elements.map(String),
    pathIndices: indices.map(String),
    root: tree.root.toString(),
    ext: ext.toString(),
  };
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(input, ZK_WASM_URL, ZK_ZKEY_URL);
  const [nullifier, root, extSig] = publicSignals.map(BigInt);
  if (root !== tree.root || extSig !== ext || nullifier !== nullifierOf(secret, ext)) throw new Error("Unexpected public signals from the prover.");
  const vk = await (await fetch(ZK_VK_URL)).json();
  const locallyVerified = await snarkjs.groth16.verify(vk, publicSignals, proof);
  if (!locallyVerified) throw new Error("The generated proof did not verify locally.");
  return { nullifier, root, ext, proof: encodeProof(proof), locallyVerified, ms: Math.round(performance.now() - started) };
}
