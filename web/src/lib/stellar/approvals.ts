/**
 * Client for the approval manager built into the protected account (code v2).
 * Requests are read from the contract; the intent hash is recomputed locally so
 * the UI never shows details that differ from what approvers sign.
 */
import { Contract, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { i128 } from "./account";
import { addr, view } from "./client";

export const INTENT_DOMAIN = new TextEncoder().encode("AEGISQ-INTENT-V1");

export type RequestStatus = "pending" | "executed" | "rejected" | "cancelled";
const STATUS: RequestStatus[] = ["pending", "executed", "rejected", "cancelled"];

export interface PaymentRequest {
  id: number;
  token: string;
  to: string;
  amount: bigint;
  policyVersion: number;
  /** Unix seconds (ledger time). */
  createdAt: number;
  expiresAt: number;
  intentHashHex: string;
  approvals: string[];
  status: RequestStatus;
  /** Recomputed locally from the fields above and matches `intentHashHex`. */
  intentVerified: boolean;
}

interface RawRequest {
  id: bigint;
  token: string;
  to: string;
  amount: bigint;
  policy_version: number;
  created_at: bigint;
  expires_at: bigint;
  intent_hash: Uint8Array;
  approvals: string[];
  status: number;
}

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

/** sha256("AEGISQ-INTENT-V1" || XDR((account, id, token, to, amount, policy_version, expires_at))), as in the contract. */
export async function computeIntentHash(p: {
  account: string;
  id: number;
  token: string;
  to: string;
  amount: bigint;
  policyVersion: number;
  expiresAt: number;
}): Promise<Uint8Array> {
  const tuple = xdr.ScVal.scvVec([
    addr(p.account),
    nativeToScVal(BigInt(p.id), { type: "u64" }),
    addr(p.token),
    addr(p.to),
    i128(p.amount),
    xdr.ScVal.scvU32(p.policyVersion),
    nativeToScVal(BigInt(p.expiresAt), { type: "u64" }),
  ]).toXDR();
  const msg = new Uint8Array(INTENT_DOMAIN.length + tuple.length);
  msg.set(INTENT_DOMAIN, 0);
  msg.set(tuple, INTENT_DOMAIN.length);
  return new Uint8Array(await crypto.subtle.digest("SHA-256", msg as BufferSource));
}

async function toRequest(account: string, r: RawRequest): Promise<PaymentRequest> {
  const base = {
    id: Number(r.id),
    token: r.token,
    to: r.to,
    amount: BigInt(r.amount),
    policyVersion: Number(r.policy_version),
    createdAt: Number(r.created_at),
    expiresAt: Number(r.expires_at),
  };
  const intentHashHex = hex(new Uint8Array(r.intent_hash));
  const local = hex(await computeIntentHash({ account, ...base }));
  return { ...base, intentHashHex, approvals: r.approvals, status: STATUS[Number(r.status)] ?? "pending", intentVerified: local === intentHashHex };
}

export async function getRequest(account: string, id: number): Promise<PaymentRequest | null> {
  const r = await view<RawRequest | null | undefined>(account, "get_request", nativeToScVal(BigInt(id), { type: "u64" }));
  return r ? toRequest(account, r) : null;
}

/** The most recent requests (newest first), up to `max`. */
export async function listRequests(account: string, max = 30): Promise<PaymentRequest[]> {
  const next = Number(await view<bigint>(account, "next_request_id"));
  const ids: number[] = [];
  for (let id = next - 1; id >= 1 && ids.length < max; id--) ids.push(id);
  const all = await Promise.all(ids.map((id) => getRequest(account, id)));
  return all.filter((r): r is PaymentRequest => r !== null);
}

const u64 = (n: number) => nativeToScVal(BigInt(n), { type: "u64" });

export const requestPaymentOp = (account: string, token: string, to: string, amount: bigint, expiresAt: number) =>
  new Contract(account).call("request_payment", addr(token), addr(to), i128(amount), u64(expiresAt));

export const approveOp = (account: string, id: number, approver: string, intentHashHex: string) =>
  new Contract(account).call(
    "approve",
    u64(id),
    addr(approver),
    xdr.ScVal.scvBytes(Uint8Array.from(intentHashHex.match(/../g)!.map((x) => parseInt(x, 16)))),
  );

export const rejectOp = (account: string, id: number, approver: string) => new Contract(account).call("reject", u64(id), addr(approver));

export const cancelRequestOp = (account: string, id: number) => new Contract(account).call("cancel_request", u64(id));

export const executeOp = (account: string, id: number) => new Contract(account).call("execute", u64(id));

/** Whether a request can still collect approvals or be executed at ledger time `nowSecs`. */
export function requestState(r: PaymentRequest, nowSecs: number, activePolicyVersion: number, threshold: number, approvers: string[]) {
  const expired = nowSecs >= r.expiresAt;
  const stalePolicy = r.policyVersion !== activePolicyVersion;
  const validApprovals = r.approvals.filter((a) => approvers.includes(a)).length;
  const open = r.status === "pending" && !expired && !stalePolicy;
  return { expired, stalePolicy, validApprovals, open, executable: open && threshold > 0 && validApprovals >= threshold };
}
