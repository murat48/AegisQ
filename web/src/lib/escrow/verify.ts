/**
 * Checks a Trustless Work-built transaction before anyone signs it.
 *
 * Trustless Work's API returns unsigned XDR. Signing it blindly would let the
 * API decide what our key authorizes, so we decode it and accept it only if it
 * is the single contract call we asked for: right source, right contract and
 * function, our role address, our amounts and recipients, source-account auth
 * for that same call only, and a bounded fee.
 */
import { Address, scValToNative, StrKey, TransactionBuilder, type Transaction, type xdr } from "@stellar/stellar-sdk";
import { config } from "@/lib/config";

export const ESCROW_FUNCTIONS = {
  deploy: "tw_new_single_release_escrow",
  status: "change_milestone_status",
  approve: "approve_milestone",
  release: "release_funds",
  dispute: "dispute_escrow",
  resolve: "resolve_dispute",
} as const;

export type EscrowTxAction = keyof typeof ESCROW_FUNCTIONS;

/** Fee ceiling for any Trustless Work transaction we sign (1 XLM; the measured deploy needed ~0.036 XLM). */
export const MAX_TW_FEE_STROOPS = 10_000_000n;

export interface EscrowRolesSnake {
  approver: string;
  service_provider: string;
  platform: string;
  release_signer: string;
  dispute_resolver: string;
  receiver: string;
}

export type Expectation =
  | {
      action: "deploy";
      source: string;
      deployer: string;
      amountUnits: bigint;
      token: string;
      roles: EscrowRolesSnake;
      milestones: number;
      platformFeeBps: number;
    }
  | { action: "status" | "approve" | "release" | "dispute"; source: string; escrow: string }
  | { action: "resolve"; source: string; escrow: string; distributions: Record<string, bigint> };

export interface CheckedTx {
  tx: Transaction;
  contract: string;
  fn: string;
  args: unknown[];
  feeStroops: bigint;
}

export class EscrowTxRejected extends Error {}

function nat(v: xdr.ScVal): unknown {
  try {
    return scValToNative(v);
  } catch {
    return undefined;
  }
}

function fail(msg: string): never {
  throw new EscrowTxRejected(`Trustless Work transaction refused before signing: ${msg}`);
}

export function checkEscrowTx(unsignedXdr: string, e: Expectation): CheckedTx {
  let parsed: ReturnType<typeof TransactionBuilder.fromXDR>;
  try {
    parsed = TransactionBuilder.fromXDR(unsignedXdr, config.networkPassphrase);
  } catch (err) {
    fail(`not a Testnet transaction (${err instanceof Error ? err.message : String(err)})`);
  }
  if ("innerTransaction" in parsed) fail("fee-bump envelopes are not accepted");
  const tx = parsed as Transaction;
  if (tx.source !== e.source) fail(`source is ${tx.source}, expected ${e.source}`);
  if (tx.signatures.length !== 0) fail("transaction already carries signatures");
  if (tx.operations.length !== 1) fail(`expected 1 operation, got ${tx.operations.length}`);
  const feeStroops = BigInt(tx.fee);
  if (feeStroops > MAX_TW_FEE_STROOPS) fail(`fee ${feeStroops} stroops exceeds the ${MAX_TW_FEE_STROOPS} ceiling`);

  const op = tx.operations[0];
  if (op.type !== "invokeHostFunction") fail(`operation is ${op.type}`);
  const func = op.func;
  if (func.type !== "hostFunctionTypeInvokeContract") fail(`host function is ${func.type}`);
  const ic = func.invokeContract;
  const contract = Address.fromScAddress(ic.contractAddress).toString();
  const fn = new TextDecoder().decode(ic.functionName.bytes);
  const expectedContract = e.action === "deploy" ? e.deployer : e.escrow;
  if (contract !== expectedContract) fail(`calls ${contract}, expected ${expectedContract}`);
  if (fn !== ESCROW_FUNCTIONS[e.action]) fail(`calls ${fn}, expected ${ESCROW_FUNCTIONS[e.action]}`);

  for (const a of op.auth ?? []) {
    if (a.credentials.type !== "sorobanCredentialsSourceAccount") fail("contains an authorization entry for another address");
    const root = a.rootInvocation.function;
    if (root.type !== "sorobanAuthorizedFunctionTypeContractFn") fail("authorizes something other than a contract call");
    const rc = root.contractFn;
    if (Address.fromScAddress(rc.contractAddress).toString() !== contract || new TextDecoder().decode(rc.functionName.bytes) !== fn) {
      fail("authorization entry does not match the call");
    }
  }

  const args = ic.args.map(nat);
  const addrArgs = args.filter((x): x is string => typeof x === "string" && (StrKey.isValidEd25519PublicKey(x) || StrKey.isValidContract(x)));

  switch (e.action) {
    case "deploy": {
      if (args[0] !== e.source) fail("deployer signer is not your address");
      const escrow = (Array.isArray(args[4]) ? args[4][0] : undefined) as
        | { amount?: bigint; platform_fee?: number; roles?: Record<string, string>; trustline?: { address?: string }; milestones?: unknown[] }
        | undefined;
      if (!escrow) fail("escrow terms not found in the call");
      if (escrow.amount !== e.amountUnits) fail(`amount is ${String(escrow.amount)} units, expected ${e.amountUnits}`);
      if (escrow.trustline?.address !== e.token) fail(`asset is ${escrow.trustline?.address}, expected ${e.token}`);
      if (Number(escrow.platform_fee) !== e.platformFeeBps) fail(`platform fee is ${String(escrow.platform_fee)}, expected ${e.platformFeeBps}`);
      if ((escrow.milestones?.length ?? -1) !== e.milestones) fail("milestone count differs");
      for (const [k, v] of Object.entries(e.roles)) {
        if (escrow.roles?.[k] !== v) fail(`role ${k} is ${escrow.roles?.[k]}, expected ${v}`);
      }
      break;
    }
    case "resolve": {
      if (args[0] !== e.source) fail("dispute resolver is not your address");
      const dist = args[2] as Record<string, bigint> | undefined;
      const want = Object.entries(e.distributions);
      if (!dist || typeof dist !== "object" || Object.keys(dist).length !== want.length) fail("distribution differs");
      for (const [a, amt] of want) if (dist[a] !== amt) fail(`distribution to ${a} is ${String(dist[a])}, expected ${amt}`);
      break;
    }
    case "release":
    case "dispute":
      if (args[0] !== e.source) fail("role address is not yours");
      break;
    default:
      if (!addrArgs.includes(e.source)) fail("role address is not yours");
  }
  return { tx, contract, fn, args, feeStroops };
}
