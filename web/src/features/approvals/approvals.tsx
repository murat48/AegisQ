"use client";
import { Keypair } from "@stellar/stellar-sdk";
import { CheckCircle2, CircleDashed, ClipboardCheck, ShieldAlert, XCircle } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { FullAddress, TxHashLink } from "@/components/common/address";
import { EmptyState, ErrorCallout, Freshness, LoadingBlock } from "@/components/common/states";
import { UnlockForm } from "@/components/shell/unlock-form";
import { TransactionReceipt } from "@/components/tx/transaction-receipt";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { useAegis } from "@/features/app/aegis-context";
import { useNow } from "@/hooks/use-now";
import { useQuery } from "@/hooks/use-query";
import { formatXlm } from "@/lib/domain/amount";
import { assetOf, formatToken } from "@/lib/domain/assets";
import { contractErrors } from "@/lib/domain/policy";
import { readVault, updateVault } from "@/lib/keys/keystore";
import type { AccountState } from "@/lib/stellar/account";
import {
  approveOp,
  cancelRequestOp,
  executeOp,
  getRequest,
  listRequests,
  rejectOp,
  requestState,
  type PaymentRequest,
} from "@/lib/stellar/approvals";
import { ChainError } from "@/lib/stellar/client";
import { ledgerActivity, type LedgerActivity } from "@/lib/stellar/events";
import { invokeWithMlDsa, type SubmittedTx } from "@/lib/stellar/invoke";
import { createFundedTestnetKey, submitAsSource } from "@/lib/stellar/operations";
import { localSigner, type TxSigner } from "@/lib/stellar/signer";
import type { ProtectedAccountRef } from "@/lib/store/workspace";
import { PrivateApprove, PrivateGroupPanel } from "./private-approvals";

type StepState = "done" | "blocked" | "pending" | "unavailable";

/** Timeline of what actually happened to an intent. */
export function ApprovalTimeline({ steps }: { steps: { label: string; state: StepState; at?: string; txHash?: string }[] }) {
  const dot: Record<StepState, string> = {
    done: "bg-success",
    blocked: "bg-danger",
    pending: "border-2 border-warning bg-background",
    unavailable: "border bg-background",
  };
  return (
    <ol className="space-y-2 border-l pl-4">
      {steps.map((s, i) => (
        <li key={`${s.label}-${i}`} className="relative text-sm">
          <span className={`absolute top-1.5 -left-[1.3rem] size-2.5 rounded-full ${dot[s.state]}`} aria-hidden />
          <span className={s.state === "unavailable" || s.state === "pending" ? "text-muted-foreground" : undefined}>{s.label}</span>
          {s.at && <span className="ml-2 text-xs text-muted-foreground">{new Date(s.at).toLocaleString()}</span>}
          {s.txHash && (
            <span className="ml-2">
              <TxHashLink hash={s.txHash} />
            </span>
          )}
        </li>
      ))}
    </ol>
  );
}

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

export function errorText(e: unknown): string {
  if (e instanceof ChainError && e.contractError) {
    const c = contractErrors[e.contractError];
    if (c) return `#${e.contractError} ${c.name}: ${c.meaning}`;
  }
  return e instanceof Error ? e.message : String(e);
}

function statusBadge(r: PaymentRequest, st: ReturnType<typeof requestState>) {
  if (r.status === "executed") return <Badge className="bg-success/15 text-success">Executed</Badge>;
  if (r.status === "rejected") return <Badge variant="destructive">Rejected</Badge>;
  if (r.status === "cancelled") return <Badge variant="secondary">Cancelled</Badge>;
  if (st.expired) return <Badge variant="secondary">Expired</Badge>;
  if (st.stalePolicy) return <Badge variant="secondary">Policy changed</Badge>;
  if (st.executable) return <Badge className="bg-brand/15 text-brand">Ready to execute</Badge>;
  return <Badge className="bg-warning/15 text-warning">Awaiting approvals</Badge>;
}

function timeline(r: PaymentRequest, st: ReturnType<typeof requestState>, threshold: number, events: LedgerActivity[], activeVersion: number) {
  const ev = events.filter((e) => e.requestId === r.id);
  const find = (prefix: string, who?: string) => ev.find((e) => e.summary.startsWith(prefix) && (!who || e.counterparty === who));
  const opened = ev.find((e) => e.summary.includes("opened"));
  const steps: { label: string; state: StepState; at?: string; txHash?: string }[] = [
    { label: "Request opened by the owner (ML-DSA)", state: "done", at: new Date(r.createdAt * 1000).toISOString(), txHash: opened?.txHash },
  ];
  for (const a of r.approvals) {
    const e = find(`Request #${r.id} approved`, a);
    steps.push({ label: `Approved by ${short(a)}`, state: "done", at: e?.at, txHash: e?.txHash });
  }
  if (r.status === "executed") {
    const e = ev.find((x) => x.summary.endsWith("executed"));
    steps.push({ label: "Executed by the owner (ML-DSA); funds moved", state: "done", at: e?.at, txHash: e?.txHash });
  } else if (r.status === "rejected") {
    const e = ev.find((x) => x.summary.includes("rejected"));
    steps.push({ label: `Rejected${e?.counterparty ? ` by ${short(e.counterparty)}` : ""}`, state: "blocked", at: e?.at, txHash: e?.txHash });
  } else if (r.status === "cancelled") {
    const e = ev.find((x) => x.summary.includes("cancelled"));
    steps.push({ label: "Cancelled by the owner", state: "blocked", at: e?.at, txHash: e?.txHash });
  } else if (st.expired) {
    steps.push({ label: "Expired before execution", state: "blocked", at: new Date(r.expiresAt * 1000).toISOString() });
  } else if (st.stalePolicy) {
    steps.push({ label: `Policy changed (v${r.policyVersion} → v${activeVersion}); approvals no longer count`, state: "blocked" });
  } else {
    const missing = Math.max(threshold - st.validApprovals, 0);
    if (missing > 0) steps.push({ label: `Waiting for ${missing} more distinct approval${missing > 1 ? "s" : ""}`, state: "pending" });
    steps.push({ label: "Execution by the owner (ML-DSA); conditions re-checked on-chain", state: missing > 0 ? "unavailable" : "pending" });
  }
  return steps;
}

export function Approvals({ account, state }: { account: ProtectedAccountRef; state: AccountState }) {
  const { vault, seedFor, feePayer, accountState, addLog } = useAegis();
  const now = useNow();
  const v2 = state.codeVersion >= 2;
  const reqs = useQuery(v2 ? `requests:${account.contractId}` : null, () => listRequests(account.contractId), { refreshMs: 15_000 });
  const events = useQuery(v2 ? `request-events:${account.contractId}` : null, () => ledgerActivity(account.contractId, { transfers: false }), { refreshMs: 60_000 });
  const [actAs, setActAs] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [results, setResults] = useState<Record<number, { tx?: SubmittedTx; error?: string }>>({});
  const [keyError, setKeyError] = useState<string | null>(null);
  const seed = seedFor(account.contractId);
  const { approvers, approvalThreshold: threshold, version } = state.policy;

  const vaultSnapshot = vault.unlocked ? readVault() : null;
  const identities = useMemo<TxSigner[]>(() => {
    const list: TxSigner[] = [];
    const fp = feePayer();
    if (fp) list.push(fp);
    for (const k of vaultSnapshot?.approverKeys ?? []) list.push(localSigner(Keypair.fromSecret(k.secret), k.label));
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feePayer, vault.unlocked, vaultSnapshot?.approverKeys?.length]);
  const acting = identities.find((i) => i.publicKey === actAs) ?? identities.find((i) => approvers.includes(i.publicKey)) ?? identities[0];

  async function act(id: number, label: string, fn: () => Promise<SubmittedTx | void>) {
    setBusy(`${label}:${id}`);
    setResults((r) => ({ ...r, [id]: {} }));
    try {
      const tx = await fn();
      setResults((r) => ({ ...r, [id]: { tx: tx ?? undefined } }));
    } catch (e) {
      setResults((r) => ({ ...r, [id]: { error: errorText(e) } }));
    } finally {
      setBusy(null);
      reqs.refresh();
      events.refresh();
      accountState.refresh();
    }
  }

  /** Re-reads the request from the ledger and refuses if anything changed since it was displayed. */
  async function fresh(r: PaymentRequest): Promise<PaymentRequest> {
    const f = await getRequest(account.contractId, r.id);
    if (!f) throw new Error("Request not found on-chain.");
    if (!f.intentVerified || f.intentHashHex !== r.intentHashHex) throw new Error("The request on-chain differs from what is displayed. Reload before signing.");
    return f;
  }

  const approve = (r: PaymentRequest) =>
    act(r.id, "approve", async () => {
      if (!acting) throw new Error("No approver identity in this browser.");
      const f = await fresh(r);
      return submitAsSource(acting, approveOp(account.contractId, f.id, acting.publicKey, f.intentHashHex), undefined, account.contractId);
    });
  const reject = (r: PaymentRequest) =>
    act(r.id, "reject", async () => {
      if (!acting) throw new Error("No approver identity in this browser.");
      await fresh(r);
      return submitAsSource(acting, rejectOp(account.contractId, r.id, acting.publicKey), undefined, account.contractId);
    });
  const ownerCall = (r: PaymentRequest, label: "execute" | "cancel") =>
    act(r.id, label, async () => {
      const fp = feePayer();
      if (!seed || !fp) throw new Error("The ML-DSA key or fee payer is not available in this browser.");
      await fresh(r);
      const op = label === "execute" ? executeOp(account.contractId, r.id) : cancelRequestOp(account.contractId, r.id);
      const out = await invokeWithMlDsa({ feePayer: fp, accountId: account.contractId, seedHex: seed, op });
      if (out.kind === "preflight_rejected") {
        if (label === "execute") addLog({ kind: "preflight_block", accountId: account.contractId, recipient: r.to, amount: r.amount, contractError: out.contractError, note: `execute request #${r.id}` });
        throw new ChainError(out.error, out.contractError);
      }
      return out.tx;
    });

  async function createApproverKey() {
    setKeyError(null);
    setBusy("approver-key");
    try {
      const kp = await createFundedTestnetKey();
      await updateVault((d) => ({
        ...d,
        approverKeys: [...(d.approverKeys ?? []), { label: `Testnet approver ${(d.approverKeys?.length ?? 0) + 1}`, secret: kp.secret() }],
      }));
      setActAs(kp.publicKey());
    } catch (e) {
      setKeyError(errorText(e));
    } finally {
      setBusy(null);
    }
  }

  if (!v2) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <CircleDashed className="size-4" aria-hidden /> No approval manager in this account&apos;s code
          </CardTitle>
          <CardDescription>
            This account runs the earlier contract build (v1). Payments above {formatXlm(state.policy.maxPerTx)} are refused with ApprovalRequired (#5) and
            there is nothing to approve. Accounts deployed from onboarding now use code v2, which has the approval manager.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const nowSecs = Math.floor(now / 1000);
  const list = reqs.data ?? [];
  const pending = list.filter((r) => requestState(r, nowSecs, version, threshold, approvers).open);

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
      <div className="min-w-0 space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>Requests</CardTitle>
            <CardDescription>
              Read from the account contract. {pending.length} open. <Freshness at={reqs.updatedAt} />
            </CardDescription>
          </CardHeader>
          <CardContent>
            {reqs.error ? (
              <ErrorCallout error={reqs.error} onRetry={reqs.refresh} />
            ) : !reqs.data ? (
              <LoadingBlock />
            ) : list.length === 0 ? (
              <EmptyState icon={<ClipboardCheck className="size-6" />} title="No approval requests">
                Payments above {formatXlm(state.policy.maxPerTx)} can be submitted for approval from{" "}
                <Link className="underline" href="/app/scanner">
                  Scan &amp; send
                </Link>
                .
              </EmptyState>
            ) : (
              <ul className="space-y-4">
                {list.map((r) => {
                  const st = requestState(r, nowSecs, version, threshold, approvers);
                  const res = results[r.id];
                  const canApprove = st.open && acting && approvers.includes(acting.publicKey) && !r.approvals.includes(acting.publicKey);
                  return (
                    <li key={r.id} className="space-y-3 rounded-xl border p-4" data-request-id={r.id}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-medium">
                          Request #{r.id} · {formatToken(r.amount, r.token)}
                        </p>
                        {statusBadge(r, st)}
                      </div>
                      <dl className="grid gap-y-1 text-sm [&>dt:not(:first-child)]:mt-2">
                        <dt className="text-xs text-muted-foreground">Recipient</dt>
                        <dd>
                          <FullAddress value={r.to} />
                        </dd>
                        <dt className="text-xs text-muted-foreground">Asset</dt>
                        <dd>{assetOf(r.token)?.label ?? <FullAddress value={r.token} />}</dd>
                        <dt className="text-xs text-muted-foreground">Policy version · expires</dt>
                        <dd>
                          v{r.policyVersion} · {new Date(r.expiresAt * 1000).toLocaleString()}
                        </dd>
                        <dt className="text-xs text-muted-foreground">Intent hash (what approvers sign)</dt>
                        <dd className="font-mono text-xs break-all">
                          {r.intentHashHex}{" "}
                          {r.intentVerified ? (
                            <span className="text-success">verified locally</span>
                          ) : (
                            <span className="text-danger">does not match the displayed details</span>
                          )}
                        </dd>
                        <dt className="text-xs text-muted-foreground">Approvals</dt>
                        <dd>
                          {st.validApprovals} of {threshold} required
                        </dd>
                      </dl>
                      <ApprovalTimeline steps={timeline(r, st, threshold, events.data?.items ?? [], version)} />
                      {st.open && (
                        <div className="flex flex-wrap gap-2">
                          <Button size="sm" disabled={!canApprove || busy !== null || !r.intentVerified} onClick={() => approve(r)}>
                            <CheckCircle2 aria-hidden /> {busy === `approve:${r.id}` ? "Approving…" : `Approve as ${acting ? short(acting.publicKey) : "…"}`}
                          </Button>
                          <Button size="sm" variant="outline" disabled={!acting || !approvers.includes(acting.publicKey) || busy !== null} onClick={() => reject(r)}>
                            <XCircle aria-hidden /> {busy === `reject:${r.id}` ? "Rejecting…" : "Reject"}
                          </Button>
                          <Button size="sm" variant="secondary" disabled={!st.executable || !seed || busy !== null} onClick={() => ownerCall(r, "execute")}>
                            {busy === `execute:${r.id}` ? "Executing…" : "Execute with ML-DSA"}
                          </Button>
                          <Button size="sm" variant="ghost" disabled={!seed || busy !== null} onClick={() => ownerCall(r, "cancel")}>
                            {busy === `cancel:${r.id}` ? "Cancelling…" : "Cancel request"}
                          </Button>
                        </div>
                      )}
                      {st.open && (
                        <div className="text-xs text-muted-foreground" data-testid="execute-hint">
                          {!st.executable ? (
                            <p>Execute unlocks at {threshold} distinct approval{threshold === 1 ? "" : "s"} from the policy&apos;s approvers ({st.validApprovals} so far).</p>
                          ) : !vault.unlocked ? (
                            <div className="space-y-2">
                              <p>Approved. Unlock the vault to execute with this account&apos;s ML-DSA key.</p>
                              <UnlockForm compact />
                            </div>
                          ) : !seed ? (
                            <p className="text-warning">
                              Approved, but this browser does not hold this account&apos;s ML-DSA key (it was added by contract ID, or created in another browser
                              or on another site address). Open the Approval center where the account was created to execute.
                            </p>
                          ) : null}
                        </div>
                      )}
                      {st.open && r.intentVerified && (
                        <PrivateApprove
                          account={account}
                          request={r}
                          onDone={() => {
                            reqs.refresh();
                            events.refresh();
                          }}
                        />
                      )}
                      {st.open && acting && r.approvals.includes(acting.publicKey) && (
                        <p className="text-xs text-muted-foreground">{acting.label} already approved this request; a second approval from it would not count.</p>
                      )}
                      {res?.error && <ErrorCallout title="Not completed" error={res.error} />}
                      {res?.tx && <TransactionReceipt tx={res.tx} />}
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>Approval policy</CardTitle>
            <CardDescription>
              Policy v{version}, enforced by the account contract. Approval is not execution: the owner still signs the execution with ML-DSA, and the
              contract re-checks freeze, registry, expiry and the daily limit at that moment.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <p>
              Above {formatXlm(state.policy.maxPerTx)}: {threshold === 0 ? "refused (no approvers configured)" : `${threshold} of ${approvers.length} distinct approvals`}
            </p>
            {approvers.length > 0 && (
              <ul className="space-y-1">
                {approvers.map((a) => (
                  <li key={a}>
                    <FullAddress value={a} />
                  </li>
                ))}
              </ul>
            )}
            <Link href="/app/policies" className="text-sm underline">
              Change approvers on Policies
            </Link>
          </CardContent>
        </Card>
        <PrivateGroupPanel account={account} state={state} />
        <Card>
          <CardHeader>
            <CardTitle>Act as approver</CardTitle>
            <CardDescription>Approvals are signed by the approver&apos;s own Stellar key or wallet, never by the account&apos;s ML-DSA key.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {!vault.unlocked && vault.exists && <UnlockForm compact />}
            {identities.length === 0 ? (
              <p className="text-muted-foreground">No signing identity in this browser. Unlock the vault or connect a wallet in Settings.</p>
            ) : (
              <div className="space-y-1">
                <Label htmlFor="act-as">Identity</Label>
                <select
                  id="act-as"
                  className="h-9 w-full rounded-lg border border-input bg-background px-2 text-sm"
                  value={acting?.publicKey ?? ""}
                  onChange={(e) => setActAs(e.target.value)}
                >
                  {identities.map((i) => (
                    <option key={i.publicKey} value={i.publicKey}>
                      {i.label} · {short(i.publicKey)}
                      {approvers.includes(i.publicKey) ? " (approver)" : ""}
                    </option>
                  ))}
                </select>
                {acting && <FullAddress value={acting.publicKey} />}
                {acting && !approvers.includes(acting.publicKey) && (
                  <p className="flex items-center gap-1 text-xs text-warning">
                    <ShieldAlert className="size-3.5" aria-hidden /> Not an approver in policy v{version}.
                  </p>
                )}
              </div>
            )}
            {vault.unlocked && (
              <div className="space-y-1 rounded-lg border border-dashed p-3">
                <p className="text-xs text-muted-foreground">
                  Testnet demo: create a Friendbot-funded approver key in this browser. In real use each approver signs from their own wallet or device.
                </p>
                <Button size="sm" variant="outline" disabled={busy !== null} onClick={createApproverKey}>
                  {busy === "approver-key" ? "Creating…" : "Create Testnet approver key"}
                </Button>
                {keyError && <p className="text-xs text-danger">{keyError}</p>}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
