import { Address, Contract, Keypair, nativeToScVal, Operation, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { config } from "@/lib/config";
import type { CodeVersion, OnchainPolicy } from "@/lib/domain/policy";
import { i128, policyToScVal } from "./account";
import { addr, buildTx, ChainError, contractErrorFrom, foreignErrorText, fundWithFriendbot, getServer } from "./client";
import { submitAndWait, type Step, type SubmittedTx } from "./invoke";
import { localSigner, type TxSigner } from "./signer";

/** SAC `transfer(from, to, amount)`; XLM unless another allow-listed token (e.g. USDC) is given. */
export const transferOp = (accountId: string, to: string, amount: bigint, token: string = config.xlmSacId) =>
  new Contract(token).call("transfer", addr(accountId), addr(to), i128(amount));

export const setPolicyOp = (accountId: string, p: OnchainPolicy, codeVersion: CodeVersion) =>
  new Contract(accountId).call("set_policy", policyToScVal(p, codeVersion));

export const unfreezeOp = (accountId: string) => new Contract(accountId).call("unfreeze");

export interface PasskeyArg {
  publicKey: Uint8Array;
  credentialId: Uint8Array;
  rpIdHash: Uint8Array;
}

/** `Passkey` contracttype: map with sorted symbol keys. */
export const passkeyScVal = (p: PasskeyArg) =>
  xdr.ScVal.scvMap([
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("credential_id"), val: xdr.ScVal.scvBytes(p.credentialId) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("public_key"), val: xdr.ScVal.scvBytes(p.publicKey) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("rp_id_hash"), val: xdr.ScVal.scvBytes(p.rpIdHash) }),
  ]);

export interface RecoveryArg {
  publicKey: Uint8Array;
  /** Timelock in seconds. */
  delay: number;
}

/** `RecoveryConfig` contracttype: map with sorted symbol keys. */
export const recoveryScVal = (r: RecoveryArg) =>
  xdr.ScVal.scvMap([
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("delay"), val: nativeToScVal(BigInt(r.delay), { type: "u64" }) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("key"), val: xdr.ScVal.scvBytes(r.publicKey) }),
  ]);

/** Owner (ML-DSA): set, replace or (null) remove the recovery key. */
export const setRecoveryOp = (accountId: string, r: RecoveryArg | null) =>
  new Contract(accountId).call("set_recovery", r ? recoveryScVal(r) : xdr.ScVal.scvVoid());
export const cancelRecoveryOp = (accountId: string) => new Contract(accountId).call("cancel_recovery");

/** No account auth: the recovery-key signature is the proof, so any fee payer submits it. */
export async function beginRecovery(feePayer: TxSigner, accountId: string, newKey: Uint8Array, signature: Uint8Array, onStep?: (s: Step) => void) {
  const op = new Contract(accountId).call("begin_recovery", xdr.ScVal.scvBytes(newKey), xdr.ScVal.scvBytes(signature));
  return submitAsSource(feePayer, op, onStep, accountId);
}

/** Anyone may finish once the timelock has passed. */
export async function finishRecovery(feePayer: TxSigner, accountId: string, onStep?: (s: Step) => void) {
  return submitAsSource(feePayer, new Contract(accountId).call("finish_recovery"), onStep, accountId);
}

export const setPasskeyOp = (accountId: string, p: PasskeyArg) => new Contract(accountId).call("set_passkey", passkeyScVal(p));
export const removePasskeyOp = (accountId: string) => new Contract(accountId).call("remove_passkey");

/** Prepares (simulates) and submits an op signed only by the source account (source-account auth). */
export async function submitAsSource(
  source: TxSigner,
  op: xdr.Operation,
  onStep?: (s: Step) => void,
  /** Contract whose error codes are interpreted (AegisQ account); others are reported as text. */
  errorContract?: string,
): Promise<SubmittedTx> {
  const server = getServer();
  onStep?.("simulate");
  const tx = buildTx(await server.getAccount(source.publicKey), op);
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new ChainError(
      (errorContract && foreignErrorText(sim, errorContract)) || sim.error,
      errorContract ? contractErrorFrom(sim, errorContract) : contractErrorFrom(sim),
    );
  }
  return submitAndWait(rpc.assembleTransaction(tx, sim).build(), source, onStep, errorContract);
}

/** Creates and funds a Testnet key with Friendbot. Fees only: no authority over protected funds. */
export async function createFundedTestnetKey(): Promise<Keypair> {
  const kp = Keypair.random();
  await fundWithFriendbot(kp.publicKey());
  return kp;
}

export async function predictAndDeploy(params: {
  feePayer: TxSigner;
  publicKey: Uint8Array;
  guardian: string;
  policy: OnchainPolicy;
  /** Hybrid mode: passkey registered at deployment. */
  passkey?: PasskeyArg | null;
  /** Offline ML-DSA recovery key and timelock (code v5); null for none. */
  recovery?: RecoveryArg | null;
  /** Called with the contract address before submission, for resumable onboarding. */
  onAddress: (contractId: string) => void;
  onStep?: (s: Step) => void;
}): Promise<{ contractId: string; tx: SubmittedTx }> {
  const { feePayer, publicKey, guardian, policy, passkey, recovery, onAddress, onStep } = params;
  const server = getServer();
  const salt = crypto.getRandomValues(new Uint8Array(32));
  const op = Operation.createCustomContract({
    address: new Address(feePayer.publicKey),
    wasmHash: hexBytes(config.accountWasmHash),
    salt,
    constructorArgs: [
      xdr.ScVal.scvBytes(publicKey),
      addr(config.registryId),
      addr(guardian),
      policyToScVal(policy),
      passkey ? passkeyScVal(passkey) : xdr.ScVal.scvVoid(),
      recovery ? recoveryScVal(recovery) : xdr.ScVal.scvVoid(),
    ],
  });
  onStep?.("simulate");
  const tx = buildTx(await server.getAccount(feePayer.publicKey), op);
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new ChainError(sim.error, contractErrorFrom(sim));
  const contractId = scValToNative(sim.result!.retval) as string;
  onAddress(contractId);
  const res = await submitAndWait(rpc.assembleTransaction(tx, sim).build(), feePayer, onStep);
  if (res.status !== "SUCCESS") throw new ChainError(`Deployment failed (tx ${res.hash})`);
  return { contractId, tx: res };
}

/** Moves `amount` of `token` (XLM by default, or USDC) from a classic G… account into the protected account; signed by that account. */
export async function fundProtectedAccount(feePayer: TxSigner, contractId: string, amount: bigint, onStep?: (s: Step) => void, token: string = config.xlmSacId) {
  return submitAsSource(feePayer, transferOp(feePayer.publicKey, contractId, amount, token), onStep);
}

/** Guardian freeze: the guardian is the transaction source, so source-account auth covers require_auth. */
export async function guardianFreeze(guardian: Keypair, contractId: string, onStep?: (s: Step) => void) {
  return submitAsSource(localSigner(guardian, "Guardian"), new Contract(contractId).call("freeze"), onStep, contractId);
}

function hexBytes(h: string): Uint8Array {
  return Uint8Array.from(h.match(/../g)!.map((x) => parseInt(x, 16)));
}
