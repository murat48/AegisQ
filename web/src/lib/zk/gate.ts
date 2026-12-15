/** Role gate contract (contracts/role-gate): deployment, reads and the private approval call. */
import { Address, Contract, nativeToScVal, Operation, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { config } from "@/lib/config";
import { wasmHashOf } from "@/lib/stellar/account";
import { addr, buildTx, ChainError, contractErrorFrom, getServer, view } from "@/lib/stellar/client";
import { submitAndWait, type Step, type SubmittedTx } from "@/lib/stellar/invoke";
import type { TxSigner } from "@/lib/stellar/signer";
import { bytesToHex, fromHex, hexToBytes, toHex32 } from "./group";
import type { SorobanProof } from "./prove";

export const gateErrors: Record<number, { name: string; meaning: string }> = {
  1: { name: "NotFieldElement", meaning: "A root or nullifier is not a canonical BN254 field element." },
  2: { name: "NullifierUsed", meaning: "This member already approved this exact intent." },
  3: { name: "InvalidProof", meaning: "The membership proof does not verify for this gate, intent and nullifier." },
  4: { name: "BadThreshold", meaning: "The gate threshold must be between 1 and 256." },
  5: { name: "AlreadyApproved", meaning: "The group already approved this intent on the account." },
};

export interface GateState {
  account: string;
  root: bigint;
  threshold: number;
  wasmHash: string;
}

export async function readGate(gateId: string): Promise<GateState> {
  const [account, root, threshold] = await Promise.all([
    view<string>(gateId, "account"),
    view<Uint8Array>(gateId, "root"),
    view<number>(gateId, "threshold"),
  ]);
  const wasmHash = await wasmHashOf(gateId);
  return { account, root: fromHex(bytesToHex(new Uint8Array(root))), threshold: Number(threshold), wasmHash };
}

export async function gateCount(gateId: string, intentHashHex: string): Promise<number> {
  return Number(await view<number>(gateId, "count", xdr.ScVal.scvBytes(hexToBytes(intentHashHex))));
}

export async function nullifierUsed(gateId: string, nullifier: bigint): Promise<boolean> {
  return Boolean(await view<boolean>(gateId, "is_used", xdr.ScVal.scvBytes(hexToBytes(toHex32(nullifier)))));
}

/** Deploys a gate for `account` with the group's root and threshold, from the reviewed wasm. */
export async function deployGate(params: {
  feePayer: TxSigner;
  account: string;
  root: bigint;
  threshold: number;
  onStep?: (s: Step) => void;
}): Promise<{ gateId: string; tx: SubmittedTx }> {
  const { feePayer, account, root, threshold, onStep } = params;
  const server = getServer();
  const op = Operation.createCustomContract({
    address: new Address(feePayer.publicKey),
    wasmHash: hexToBytes(config.roleGateWasmHash),
    salt: crypto.getRandomValues(new Uint8Array(32)),
    constructorArgs: [addr(account), xdr.ScVal.scvBytes(hexToBytes(toHex32(root))), xdr.ScVal.scvU32(threshold)],
  });
  onStep?.("simulate");
  const tx = buildTx(await server.getAccount(feePayer.publicKey), op);
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new ChainError(sim.error, contractErrorFrom(sim));
  const gateId = scValToNative(sim.result!.retval) as string;
  const res = await submitAndWait(rpc.assembleTransaction(tx, sim).build(), feePayer, onStep);
  if (res.status !== "SUCCESS") throw new ChainError(`Gate deployment failed (tx ${res.hash})`);
  return { gateId, tx: res };
}

export const proofScVal = (p: SorobanProof) =>
  xdr.ScVal.scvMap([
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("a"), val: xdr.ScVal.scvBytes(p.a) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("b"), val: xdr.ScVal.scvBytes(p.b) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("c"), val: xdr.ScVal.scvBytes(p.c) }),
  ]);

export const approvePrivateOp = (gateId: string, requestId: number, intentHashHex: string, nullifier: bigint, proof: SorobanProof) =>
  new Contract(gateId).call(
    "approve_private",
    nativeToScVal(BigInt(requestId), { type: "u64" }),
    xdr.ScVal.scvBytes(hexToBytes(intentHashHex)),
    xdr.ScVal.scvBytes(hexToBytes(toHex32(nullifier))),
    proofScVal(proof),
  );
