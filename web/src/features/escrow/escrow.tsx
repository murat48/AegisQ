"use client";
import { CircleCheck, CircleDashed, CircleX, Landmark, Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { FullAddress, TxHashLink } from "@/components/common/address";
import { ErrorCallout, Freshness, LoadingBlock } from "@/components/common/states";
import { UnlockForm } from "@/components/shell/unlock-form";
import { EscrowStatus } from "@/components/tx/escrow-status";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAegis } from "@/features/app/aegis-context";
import { runScan } from "@/features/scanner/scan";
import { useQuery } from "@/hooks/use-query";
import { config } from "@/lib/config";
import { checkAddress } from "@/lib/domain/address";
import { formatAmount, parseAmount } from "@/lib/domain/amount";
import { contractErrors } from "@/lib/domain/policy";
import type { RiskLevel } from "@/lib/domain/risk";
import { getEscrows, runEscrowTx, twConfigured, usdcHuman } from "@/lib/escrow/client";
import { escrowPhase, releaseNet, type EscrowEvent, type LocalEscrow, type TwEscrow } from "@/lib/escrow/types";
import { createTestnetReceiver, hasUsdcTrustline, submitClassic, tokenBalance, topUpUsdc, USDC } from "@/lib/escrow/usdc";
import { Operation, Contract } from "@stellar/stellar-sdk";
import type { AccountState } from "@/lib/stellar/account";
import { i128 } from "@/lib/stellar/account";
import { addr } from "@/lib/stellar/client";
import { invokeWithMlDsa } from "@/lib/stellar/invoke";
import { localSigner, type TxSigner } from "@/lib/stellar/signer";
import { newId, useEscrows, type ProtectedAccountRef } from "@/lib/store/workspace";

const usdc = (units: bigint) => `${formatAmount(units, config.usdcDecimals)} USDC`;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function EscrowView({ account, state }: { account: ProtectedAccountRef; state: AccountState }) {
  const { workspace, feePayer, vault, guardianFor, seedFor, addLog, trusted } = useAegis();
  const [escrows, setEscrows] = useEscrows(workspace);
  const mine = escrows.filter((e) => e.accountId === account.contractId);
  const fp = feePayer();
  const guardian = guardianFor(account.contractId);
  const seed = seedFor(account.contractId);
  const usdcAllowed = state.policy.allowedTokens.includes(config.usdcSacId);

  const cfg = useQuery("tw:config", twConfigured);
  const bal = useQuery(`usdc:${account.contractId}`, () => tokenBalance(config.usdcSacId, account.contractId), { refreshMs: 30_000 });
  const fpTrust = useQuery(fp ? `usdc-trust:${fp.publicKey}` : null, () => hasUsdcTrustline(fp!.publicKey));

  const [topXlm, setTopXlm] = useState("50");
  const [top, setTop] = useState<{ busy: boolean; step?: string; error?: string; done?: { received: bigint; tx: string } }>({ busy: false });

  const [form, setForm] = useState({ title: "", receiver: "", amount: "", milestone: "Work delivered" });
  const [recv, setRecv] = useState<{ busy: boolean; error?: string }>({ busy: false });
  const [create, setCreate] = useState<{ busy: boolean; step?: string; error?: string; risk?: RiskLevel; riskNote?: string }>({ busy: false });
  const [ackRisk, setAckRisk] = useState(false);

  const recvCheck = checkAddress(form.receiver);
  const amt = parseAmount(form.amount, config.usdcDecimals);
  const canCreate = !!fp && !!guardian && cfg.data === true && recvCheck.ok && recvCheck.kind === "account" && amt.ok && amt.value > 0n && form.title.trim().length > 0 && form.milestone.trim().length > 0;

  function update(contractId: string, f: (e: LocalEscrow) => LocalEscrow) {
    setEscrows((prev) => prev.map((e) => (e.contractId === contractId ? f(e) : e)));
  }
  function addEvent(contractId: string, ev: Omit<EscrowEvent, "at">) {
    update(contractId, (e) => ({ ...e, events: [...e.events, { ...ev, at: new Date().toISOString() }] }));
  }

  async function createEscrow() {
    if (!canCreate || !fp || !guardian || !recvCheck.ok || !amt.ok) return;
    setCreate({ busy: true, step: "Scanning the receiver" });
    try {
      // Risk gate: high/critical receivers are never routed to escrow.
      const scan = await runScan({
        account: state,
        recipient: recvCheck.address,
        recipientKind: "account",
        amount: amt.value,
        token: config.usdcSacId,
        trusted: trusted.map((t) => t.address),
        recipientOnly: true,
      });
      if (scan.level === "HIGH" || scan.level === "CRITICAL") {
        setCreate({ busy: false, risk: scan.level, error: `Receiver risk is ${scan.level}. AegisQ does not create or fund escrows for high or critical-risk payments.` });
        return;
      }
      if ((scan.level === "MEDIUM" || scan.level === "UNKNOWN") && !ackRisk) {
        setCreate({ busy: false, risk: scan.level, riskNote: `Receiver risk is ${scan.level}. Review it in the scanner, then confirm below to continue.` });
        return;
      }
      if (!(await hasUsdcTrustline(fp.publicKey))) {
        setCreate({ busy: true, step: "Adding a USDC trustline to the role key (required by Trustless Work)" });
        await submitClassic(fp, [Operation.changeTrust({ asset: USDC() })]);
        fpTrust.refresh();
      }
      const roles = {
        approver: fp.publicKey,
        serviceProvider: fp.publicKey,
        platformAddress: fp.publicKey,
        releaseSigner: fp.publicKey,
        disputeResolver: guardian.publicKey(),
        receiver: recvCheck.address,
      };
      const res = await runEscrowTx(
        fp,
        "deploy",
        {
          signer: fp.publicKey,
          engagementId: `aegisq-${account.contractId.slice(0, 8)}-${newId().slice(0, 8)}`,
          title: form.title.trim(),
          description: `AegisQ protected payment from ${account.contractId}`,
          roles,
          amount: usdcHuman(amt.value),
          platformFee: 0,
          milestones: [{ description: form.milestone.trim() }],
          trustline: { address: config.usdcIssuer, symbol: "USDC" },
        },
        {
          action: "deploy",
          source: fp.publicKey,
          deployer: config.twDeployerId,
          amountUnits: amt.value,
          token: config.usdcSacId,
          platformFeeBps: 0,
          milestones: 1,
          roles: {
            approver: roles.approver,
            service_provider: roles.serviceProvider,
            platform: roles.platformAddress,
            release_signer: roles.releaseSigner,
            dispute_resolver: roles.disputeResolver,
            receiver: roles.receiver,
          },
        },
        (s) => setCreate({ busy: true, step: { build: "Requesting the escrow transaction", check: "Checking it before signing", sign: "Signing with the role key", submit: "Submitting through Trustless Work", confirm: "Confirming on Stellar RPC" }[s] }),
      );
      if (!res.contractId) throw new Error(`Deployed (${res.hash}) but Trustless Work returned no contract id`);
      const rec: LocalEscrow = {
        contractId: res.contractId,
        accountId: account.contractId,
        title: form.title.trim(),
        amountUnits: amt.value.toString(),
        receiver: recvCheck.address,
        createdAt: new Date().toISOString(),
        events: [{ kind: "deployed", hash: res.hash, at: new Date().toISOString() }],
      };
      setEscrows((prev) => [rec, ...prev]);
      addLog({ kind: "escrow", accountId: account.contractId, recipient: recvCheck.address, txHash: res.hash, riskLevel: scan.level, note: `created ${res.contractId.slice(0, 8)}… for ${usdc(amt.value)}` });
      setForm({ title: "", receiver: "", amount: "", milestone: "Work delivered" });
      setAckRisk(false);
      setCreate({ busy: false });
    } catch (e) {
      setCreate({ busy: false, error: errText(e) });
    }
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Landmark className="size-5 text-primary" aria-hidden /> Who controls the money
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 text-sm md:grid-cols-2">
          <div>
            <p className="font-medium">Until funding: AegisQ</p>
            <p className="mt-1 text-muted-foreground">
              Funding is an ordinary USDC transfer out of the protected account. It needs the account&apos;s ML-DSA signature and passes every on-chain
              policy rule (asset allowlist, per-transaction, daily and USD limits, registry block, freeze). High and critical-risk receivers are refused
              before any escrow is created.
            </p>
          </div>
          <div>
            <p className="font-medium">After funding: Trustless Work&apos;s escrow contract</p>
            <p className="mt-1 text-muted-foreground">
              The USDC sits in the escrow contract. Release needs the milestone approved by the approver and the release signer&apos;s signature; a dispute is
              settled by the dispute resolver. AegisQ policies, limits and ML-DSA no longer apply to these funds. Trustless Work takes 0.3% on release or
              resolution.
            </p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Prerequisites</CardTitle>
          <CardDescription>Trustless Work escrows hold Circle Testnet USDC. Every check below is read live.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <Check ok={cfg.data} loading={cfg.loading && cfg.data === undefined} label="Trustless Work API key configured on the server" detail={cfg.error ?? (cfg.data === false ? "Set TRUSTLESS_WORK_API_KEY in web/.env.local and restart the server." : "Testnet API; the key never reaches the browser.")} />
          <Check
            ok={usdcAllowed}
            label="Policy allows USDC"
            detail={
              usdcAllowed ? (
                "USDC is on the asset allowlist; limits apply to it as to XLM."
              ) : (
                <>
                  Funding would be refused on-chain (#3 TokenNotAllowed).{" "}
                  <Link className="underline" href="/app/policies">
                    Add USDC in Policies
                  </Link>
                  .
                </>
              )
            }
          />
          <Check ok={!!fp} label="Role key available" detail={fp ? <span>Approver, service provider, release signer and platform: <FullAddress value={fp.publicKey} className="inline" /></span> : "Unlock the vault or connect a wallet."} />
          <Check ok={!!guardian} label="Dispute resolver available" detail={guardian ? <span>The account&apos;s guardian key resolves disputes: <FullAddress value={guardian.publicKey()} className="inline" /></span> : "The guardian key of this account is not in this browser."} />
          <div className="rounded-lg border p-3">
            <p className="font-medium">Protected account USDC</p>
            {bal.error ? (
              <ErrorCallout error={bal.error} onRetry={bal.refresh} />
            ) : bal.data === undefined ? (
              <LoadingBlock lines={1} />
            ) : (
              <p className="mt-1 flex flex-wrap items-baseline gap-2">
                <span data-testid="account-usdc" className="font-mono text-lg">{usdc(bal.data)}</span>
                <Freshness at={bal.updatedAt} />
              </p>
            )}
            {!vault.unlocked ? (
              vault.exists ? <UnlockForm compact /> : null
            ) : fp ? (
              <form
                className="mt-3 flex flex-wrap items-end gap-2"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const x = parseAmount(topXlm, 7);
                  if (!x.ok) return setTop({ busy: false, error: x.error });
                  setTop({ busy: true });
                  try {
                    const r = await topUpUsdc(fp, account.contractId, x.value, (step) => setTop({ busy: true, step }));
                    setTop({ busy: false, done: { received: r.received, tx: r.transferTx } });
                    bal.refresh();
                    fpTrust.refresh();
                  } catch (err) {
                    setTop({ busy: false, error: errText(err) });
                  }
                }}
              >
                <div className="space-y-1">
                  <Label htmlFor="topup-xlm">Get Testnet USDC: sell XLM from the fee key</Label>
                  <Input id="topup-xlm" inputMode="decimal" className="w-32 font-mono" value={topXlm} onChange={(e) => setTopXlm(e.target.value)} />
                </div>
                <Button type="submit" variant="outline" disabled={top.busy || !parseAmount(topXlm, 7).ok}>
                  {top.busy ? top.step ?? "Working…" : "Swap and deposit"}
                </Button>
              </form>
            ) : null}
            {top.done && (
              <p className="mt-2 text-success">
                Deposited {usdc(top.done.received)} · <TxHashLink hash={top.done.tx} />
              </p>
            )}
            {top.error && <p className="mt-2 text-danger">{top.error}</p>}
            <p className="mt-2 text-xs text-muted-foreground">
              Testnet only: the fee key sells XLM on the Testnet DEX (at least 95% of the quoted rate) and transfers the USDC it received to the protected
              account.
            </p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Plus className="size-5" aria-hidden /> New protected payment
          </CardTitle>
          <CardDescription>Creates a single-release Trustless Work escrow. Nothing is funded until you sign with ML-DSA.</CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="grid gap-4 md:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              void createEscrow();
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="escrow-title">Title</Label>
              <Input id="escrow-title" value={form.title} maxLength={80} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="escrow-amount">Amount (USDC)</Label>
              <Input id="escrow-amount" inputMode="decimal" className="font-mono" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
              {form.amount && !amt.ok && <p className="text-xs text-danger">{amt.error}</p>}
              {amt.ok && <p className="text-xs text-muted-foreground">Receiver gets {usdc(releaseNet(amt.value, 0n))} on release (0.3% Trustless Work fee).</p>}
            </div>
            <div className="space-y-1.5 md:col-span-2">
              <Label htmlFor="escrow-receiver">Receiver (G… account with a USDC trustline)</Label>
              <div className="flex flex-wrap gap-2">
                <Input id="escrow-receiver" className="min-w-0 flex-1 font-mono" spellCheck={false} autoComplete="off" value={form.receiver} onChange={(e) => setForm({ ...form, receiver: e.target.value })} />
                <Button
                  type="button"
                  variant="outline"
                  disabled={recv.busy}
                  onClick={async () => {
                    setRecv({ busy: true });
                    try {
                      const r = await createTestnetReceiver();
                      setForm((f) => ({ ...f, receiver: r.address }));
                      setRecv({ busy: false });
                    } catch (e) {
                      setRecv({ busy: false, error: errText(e) });
                    }
                  }}
                >
                  {recv.busy ? "Creating…" : "Create Testnet receiver"}
                </Button>
              </div>
              {form.receiver && !recvCheck.ok && <p className="text-xs text-danger">{recvCheck.error}</p>}
              {recvCheck.ok && recvCheck.kind !== "account" && <p className="text-xs text-danger">Trustless Work roles must be G… accounts.</p>}
              {recv.error && <p className="text-xs text-danger">{recv.error}</p>}
              <p className="text-xs text-muted-foreground">The Testnet receiver is a fresh Friendbot account with a USDC trustline; its secret is discarded, so released funds are only observable.</p>
            </div>
            <div className="space-y-1.5 md:col-span-2">
              <Label htmlFor="escrow-milestone">Milestone</Label>
              <Input id="escrow-milestone" value={form.milestone} maxLength={120} onChange={(e) => setForm({ ...form, milestone: e.target.value })} />
            </div>
            {create.riskNote && (
              <label className="flex items-start gap-2 text-sm md:col-span-2">
                <input type="checkbox" className="mt-0.5 size-4" checked={ackRisk} onChange={(e) => setAckRisk(e.target.checked)} />
                <span className="text-warning">{create.riskNote}</span>
              </label>
            )}
            <div className="flex flex-wrap items-center gap-3 md:col-span-2">
              <Button type="submit" disabled={!canCreate || create.busy}>
                {create.busy ? create.step ?? "Working…" : "Check receiver and create escrow"}
              </Button>
              {create.error && <p className="text-sm text-danger" role="alert">{create.error}</p>}
            </div>
          </form>
        </CardContent>
      </Card>

      <EscrowList
        escrows={mine}
        account={account}
        state={state}
        fp={fp}
        resolver={guardian ? localSigner(guardian, "Guardian (dispute resolver)") : null}
        seed={seed}
        onEvent={addEvent}
        onRefreshBalance={bal.refresh}
        log={(note, txHash) => addLog({ kind: "escrow", accountId: account.contractId, txHash, note })}
      />
    </div>
  );
}

function Check({ ok, loading, label, detail }: { ok: boolean | undefined; loading?: boolean; label: string; detail?: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2">
      {loading || ok === undefined ? (
        <CircleDashed className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
      ) : ok ? (
        <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
      ) : (
        <CircleX className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden />
      )}
      <div className="min-w-0">
        <p className="font-medium">
          {label}
          <span className="sr-only">: {ok ? "yes" : "no"}</span>
        </p>
        {detail && <div className="text-muted-foreground">{detail}</div>}
      </div>
    </div>
  );
}

interface ListProps {
  escrows: LocalEscrow[];
  account: ProtectedAccountRef;
  state: AccountState;
  fp: TxSigner | null;
  resolver: TxSigner | null;
  seed: string | null;
  onEvent: (contractId: string, ev: Omit<EscrowEvent, "at">) => void;
  onRefreshBalance: () => void;
  log: (note: string, txHash: string) => void;
}

function EscrowList(p: ListProps) {
  const ids = p.escrows.map((e) => e.contractId);
  const tw = useQuery(ids.length ? `tw:escrows:${ids.join(",")}` : null, () => getEscrows(ids), { refreshMs: 30_000 });
  const balances = useQuery(ids.length ? `tw:balances:${ids.join(",")}` : null, async () => {
    const out: Record<string, bigint> = {};
    for (const id of ids) out[id] = await tokenBalance(config.usdcSacId, id);
    return out;
  }, { refreshMs: 30_000 });
  const refresh = () => {
    tw.refresh();
    balances.refresh();
    p.onRefreshBalance();
  };
  if (p.escrows.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Escrows</CardTitle>
          <CardDescription>No escrow has been created for this account from this browser.</CardDescription>
        </CardHeader>
      </Card>
    );
  }
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">Escrows</h2>
        <Button variant="outline" size="sm" onClick={refresh}>
          Refresh
        </Button>
      </div>
      {tw.error && <ErrorCallout title="Trustless Work API" error={tw.error} onRetry={tw.refresh} />}
      {p.escrows.map((e) => (
        <EscrowCard key={e.contractId} local={e} remote={tw.data?.find((r) => r.contractId === e.contractId)} balance={balances.data?.[e.contractId]} refresh={refresh} {...p} />
      ))}
    </div>
  );
}

function EscrowCard({
  local,
  remote,
  balance,
  refresh,
  account,
  state,
  fp,
  resolver,
  seed,
  onEvent,
  log,
}: ListProps & { local: LocalEscrow; remote: TwEscrow | undefined; balance: bigint | undefined; refresh: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const amountUnits = BigInt(local.amountUnits);
  const phase = balance === undefined ? null : escrowPhase(remote?.flags, balance, amountUnits);
  const ms = remote?.milestones?.[0];
  const roles = remote?.roles;
  const isFp = (a?: string) => !!fp && a === fp.publicKey;

  async function act(label: string, fn: () => Promise<{ hash: string }>, kind: EscrowEvent["kind"], note?: string) {
    setBusy(label);
    setError(null);
    try {
      const r = await fn();
      onEvent(local.contractId, { kind, hash: r.hash, note });
      log(`${kind} ${local.contractId.slice(0, 8)}…${note ? ` (${note})` : ""}`, r.hash);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(null);
      refresh();
    }
  }

  async function fund() {
    if (!fp || !seed || balance === undefined) return;
    const missing = amountUnits - balance;
    await act(
      "Funding",
      async () => {
        const out = await invokeWithMlDsa({
          feePayer: fp,
          accountId: account.contractId,
          seedHex: seed,
          op: new Contract(config.usdcSacId).call("transfer", addr(account.contractId), addr(local.contractId), i128(missing)),
        });
        if (out.kind === "preflight_rejected") {
          const c = out.contractError ? contractErrors[out.contractError] : null;
          throw new Error(`Refused by the protected account before submission: ${c ? `${c.name} (#${out.contractError}): ${c.meaning}` : out.error}`);
        }
        if (out.kind === "failed") throw new Error(`Rejected on ledger (${out.tx.hash})`);
        return { hash: out.tx.hash };
      },
      "funded",
      usdc(missing),
    );
  }

  const escrowTx = (signer: TxSigner, action: "status" | "approve" | "release" | "dispute", body: Record<string, unknown>) =>
    runEscrowTx(signer, action, { contractId: local.contractId, ...body }, { action, source: signer.publicKey, escrow: local.contractId });

  return (
    <Card data-testid="escrow-card">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-3">
          {local.title}
          {phase ? <EscrowStatus phase={phase} /> : <span className="text-xs text-muted-foreground">Reading…</span>}
        </CardTitle>
        <CardDescription>
          Escrow contract <FullAddress value={local.contractId} className="inline" />
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <dl className="grid gap-x-6 gap-y-1.5 sm:grid-cols-[max-content_1fr]">
          <dt className="text-muted-foreground">Asset</dt>
          <dd>
            USDC <span className="font-mono text-xs text-muted-foreground">{config.usdcSacId}</span>
          </dd>
          <dt className="text-muted-foreground">Amount</dt>
          <dd className="font-mono">{usdc(amountUnits)}</dd>
          <dt className="text-muted-foreground">Escrow balance (on-chain)</dt>
          <dd className="font-mono" data-testid="escrow-balance">{balance === undefined ? "…" : usdc(balance)}</dd>
          <dt className="text-muted-foreground">Receiver</dt>
          <dd>
            <FullAddress value={local.receiver} />
          </dd>
          {roles && (
            <>
              <dt className="text-muted-foreground">Approver · release signer</dt>
              <dd className="font-mono text-xs">{roles.approver === roles.releaseSigner ? roles.approver : `${roles.approver} · ${roles.releaseSigner}`}{isFp(roles.approver) ? " (you)" : ""}</dd>
              <dt className="text-muted-foreground">Dispute resolver</dt>
              <dd className="font-mono text-xs">{roles.disputeResolver}{resolver && roles.disputeResolver === resolver.publicKey ? " (guardian key)" : ""}</dd>
            </>
          )}
          <dt className="text-muted-foreground">Milestone</dt>
          <dd data-testid="escrow-milestone">{ms ? `${ms.description}: ${ms.status}${ms.approved ? ", approved" : ""}` : "…"}</dd>
          <dt className="text-muted-foreground">Trustless Work check</dt>
          <dd>{remote?.inconsistencies ? remote.inconsistencies.message : remote ? "No on-chain validation returned" : "…"}</dd>
        </dl>

        {phase && (
          <div className="flex flex-wrap gap-2">
            {(phase === "requested" || phase === "partially_funded") && (
              <Button disabled={!!busy || !fp || !seed || state.frozen} onClick={fund}>
                {busy === "Funding" ? "Signing with ML-DSA…" : `Fund ${usdc(amountUnits - (balance ?? 0n))} with ML-DSA`}
              </Button>
            )}
            {phase === "funded" && ms && ms.status !== "completed" && !ms.approved && isFp(roles?.serviceProvider) && (
              <Button disabled={!!busy} onClick={() => act("Marking", () => escrowTx(fp!, "status", { milestoneIndex: "0", newStatus: "completed", newEvidence: "Delivered (marked in AegisQ)", serviceProvider: fp!.publicKey }), "delivered")}>
                {busy === "Marking" ? "Submitting…" : "Mark milestone delivered"}
              </Button>
            )}
            {phase === "funded" && ms && ms.status === "completed" && !ms.approved && isFp(roles?.approver) && (
              <Button disabled={!!busy} onClick={() => act("Approving", () => escrowTx(fp!, "approve", { milestoneIndex: "0", approver: fp!.publicKey }), "approved")}>
                {busy === "Approving" ? "Submitting…" : "Approve milestone"}
              </Button>
            )}
            {phase === "funded" && ms?.approved && isFp(roles?.releaseSigner) && (
              <Button disabled={!!busy} onClick={() => act("Releasing", () => escrowTx(fp!, "release", { releaseSigner: fp!.publicKey }), "released", `${usdc(releaseNet(amountUnits, 0n))} to receiver`)}>
                {busy === "Releasing" ? "Submitting…" : `Release ${usdc(releaseNet(amountUnits, 0n))} to receiver`}
              </Button>
            )}
            {phase === "funded" && isFp(roles?.approver) && (
              <Button variant="outline" disabled={!!busy} onClick={() => act("Disputing", () => escrowTx(fp!, "dispute", { signer: fp!.publicKey }), "disputed")}>
                {busy === "Disputing" ? "Submitting…" : "Open dispute"}
              </Button>
            )}
            {phase === "disputed" && resolver && roles?.disputeResolver === resolver.publicKey && balance !== undefined && balance > 0n && (
              <Button
                disabled={!!busy}
                onClick={() =>
                  act(
                    "Refunding",
                    () =>
                      runEscrowTx(
                        resolver,
                        "resolve",
                        { contractId: local.contractId, disputeResolver: resolver.publicKey, distributions: [{ address: account.contractId, amount: usdcHuman(balance) }] },
                        { action: "resolve", source: resolver.publicKey, escrow: local.contractId, distributions: { [account.contractId]: balance } },
                      ),
                    "resolved",
                    `refund ${usdc(releaseNet(balance, 0n))} to the protected account`,
                  )
                }
              >
                {busy === "Refunding" ? "Submitting…" : "Resolve: refund to protected account"}
              </Button>
            )}
          </div>
        )}
        {phase === "funded" && fp && roles && !isFp(roles.approver) && <p className="text-xs text-muted-foreground">Your role key is not the approver of this escrow; actions are hidden.</p>}
        {state.frozen && (phase === "requested" || phase === "partially_funded") && <p className="text-xs text-danger">The account is frozen; funding is refused on-chain.</p>}
        {!seed && (phase === "requested" || phase === "partially_funded") && <p className="text-xs text-muted-foreground">Unlock the vault holding this account&apos;s ML-DSA key to fund.</p>}
        {error && <p className="text-danger" role="alert">{error}</p>}

        <div>
          <p className="font-medium">Evidence</p>
          <ul className="mt-1 space-y-1">
            {local.events.map((ev) => (
              <li key={ev.hash + ev.kind} className="flex flex-wrap items-center gap-2">
                <span className="w-20 capitalize">{ev.kind}</span>
                <TxHashLink hash={ev.hash} />
                {ev.note && <span className="text-muted-foreground">{ev.note}</span>}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted-foreground">
            Off-chain record of this browser; every hash links to the ledger. Network fees are paid in XLM by the key that signs each step.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}

