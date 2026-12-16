/**
 * Approver inbox: open payment requests, on any AegisQ account, that list one
 * of the given addresses as an approver.
 *
 * No index or database. Every `request_payment` emits `("req_new", id)`, so the
 * RPC's event store (about 7 days on Testnet, the same as the longest request
 * window) is searched for that topic across all contracts. Each emitter is
 * then checked against the reviewed AegisQ wasm and read back: the active
 * policy decides who may approve, and the request itself decides whether it
 * is still open. Event data is never trusted on its own.
 */
import { scValToNative, xdr } from "@stellar/stellar-sdk";
import { codeVersionOf, wasmHashOf } from "./account";
import { getRequest, requestState, type PaymentRequest } from "./approvals";
import { view } from "./client";
import { scanEvents, weekStartLedger } from "./events";
import { hasApprovals } from "@/lib/domain/policy";

export interface InboxItem {
  account: string;
  request: PaymentRequest;
  approvers: string[];
  threshold: number;
  validApprovals: number;
  /** Given addresses that may approve this request and have not yet. */
  canApprove: string[];
  /** Given addresses that already approved it. */
  approvedBy: string[];
}

interface ActivePolicy {
  version: number;
  approvers: string[];
  threshold: number;
}

/** Pure selection: which requests concern these addresses, and what each may still do. */
export function selectInbox(
  entries: { account: string; request: PaymentRequest; policy: ActivePolicy }[],
  mine: string[],
  nowSecs: number,
): InboxItem[] {
  const out: InboxItem[] = [];
  for (const { account, request, policy } of entries) {
    const st = requestState(request, nowSecs, policy.version, policy.threshold, policy.approvers);
    if (!st.open || !request.intentVerified) continue;
    const listed = mine.filter((m) => policy.approvers.includes(m));
    if (!listed.length) continue;
    out.push({
      account,
      request,
      approvers: policy.approvers,
      threshold: policy.threshold,
      validApprovals: st.validApprovals,
      canApprove: listed.filter((m) => !request.approvals.includes(m)),
      approvedBy: listed.filter((m) => request.approvals.includes(m)),
    });
  }
  return out.sort((a, b) => b.request.createdAt - a.request.createdAt);
}

const sym = (s: string) => xdr.ScVal.scvSymbol(s).toXDR("base64");

/** (account, request id) for every `req_new` event in the last week (RPC retention). */
export async function recentRequestRefs(): Promise<{ account: string; id: number }[]> {
  const { events } = await scanEvents([{ type: "contract", topics: [[sym("req_new"), "*"]] }], { startLedger: await weekStartLedger() });
  const seen = new Map<string, { account: string; id: number }>();
  for (const e of events) {
    const account = String(e.contractId ?? "");
    let id: number;
    try {
      id = Number(scValToNative(e.topic[1]));
    } catch {
      continue;
    }
    if (!account || !Number.isSafeInteger(id) || id < 1) continue;
    seen.set(`${account}:${id}`, { account, id });
  }
  return [...seen.values()];
}

/** Open requests that `mine` (approver addresses held in this browser) can act on. */
export async function approverInbox(mine: string[]): Promise<InboxItem[]> {
  if (!mine.length) return [];
  const refs = await recentRequestRefs();
  const byAccount = new Map<string, number[]>();
  for (const r of refs) byAccount.set(r.account, [...(byAccount.get(r.account) ?? []), r.id]);

  const entries: { account: string; request: PaymentRequest; policy: ActivePolicy }[] = [];
  await Promise.all(
    [...byAccount].map(async ([account, ids]) => {
      try {
        // Only reviewed AegisQ account code with the approval manager.
        const v = codeVersionOf(await wasmHashOf(account));
        if (v === null || !hasApprovals(v)) return;
        const raw = await view<{ version: number; approvers?: string[]; approval_threshold?: number }>(account, "policy");
        const policy: ActivePolicy = { version: Number(raw.version), approvers: raw.approvers ?? [], threshold: Number(raw.approval_threshold ?? 0) };
        if (!mine.some((m) => policy.approvers.includes(m))) return;
        const reqs = await Promise.all(ids.map((id) => getRequest(account, id).catch(() => null)));
        for (const request of reqs) if (request) entries.push({ account, request, policy });
      } catch {
        // An unreadable or foreign contract is skipped, never shown.
      }
    }),
  );
  return selectInbox(entries, mine, Math.floor(Date.now() / 1000));
}
