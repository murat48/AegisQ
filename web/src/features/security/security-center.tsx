"use client";
import { Snowflake, Trash2 } from "lucide-react";
import { useState } from "react";
import { FullAddress, TxHashLink } from "@/components/common/address";
import { FixtureLabel } from "@/components/common/fixture-label";
import { EmptyState, ErrorCallout } from "@/components/common/states";
import { AddressComparison } from "@/components/security/address-comparison";
import { RiskBadge } from "@/components/security/risk-badge";
import { UnlockForm } from "@/components/shell/unlock-form";
import { TransactionReceipt } from "@/components/tx/transaction-receipt";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useAegis } from "@/features/app/aegis-context";
import { TransferHistory } from "@/features/wallet/history";
import { relativeTime, useNow } from "@/hooks/use-now";
import { config } from "@/lib/config";
import { checkAddress, findLookalikes } from "@/lib/domain/address";
import { contractErrors } from "@/lib/domain/policy";
import { flagLabels } from "@/lib/domain/risk";
import type { AccountState } from "@/lib/stellar/account";
import { invokeWithMlDsa, type SubmittedTx } from "@/lib/stellar/invoke";
import { guardianFreeze, unfreezeOp } from "@/lib/stellar/operations";
import { getAttestation, type Attestation } from "@/lib/stellar/registry";
import type { ProtectedAccountRef } from "@/lib/store/workspace";

function Alerts({ accountId }: { accountId: string }) {
  const { log } = useAegis();
  const now = useNow();
  const items = log.filter((l) => l.accountId === accountId && (l.kind === "preflight_block" || l.kind === "onchain_rejection" || l.kind === "user_report"));
  if (items.length === 0) return <EmptyState title="No scam alerts recorded in this browser" />;
  return (
    <ul className="divide-y rounded-xl border">
      {items.map((i) => (
        <li key={i.id} className="space-y-1 p-3 text-sm">
          <p className="flex flex-wrap items-center gap-2 font-medium">
            {i.kind === "user_report" ? "Your report (pending review, not shared)" : i.kind === "onchain_rejection" ? "Rejected on-chain" : "Blocked before submission"}
            {i.contractError ? <span className="text-muted-foreground">· {contractErrors[i.contractError]?.name}</span> : null}
            {i.recipient === config.fixtureMaliciousAddress && <FixtureLabel />}
          </p>
          {i.recipient && <p className="font-mono text-xs break-all text-muted-foreground">{i.recipient}</p>}
          {i.note && <p className="text-xs break-words text-muted-foreground">{i.note}</p>}
          <p className="text-xs text-muted-foreground">
            Off-chain record · {relativeTime(i.at, now)} {i.txHash && <TxHashLink hash={i.txHash} />}
          </p>
        </li>
      ))}
    </ul>
  );
}

function Poisoning() {
  const { trusted } = useAegis();
  const [addr, setAddr] = useState("");
  const c = checkAddress(addr);
  const matches = c.ok ? findLookalikes(c.address, trusted.map((t) => t.address)) : [];
  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="poison">Check an address against your trusted recipients</Label>
        <Input id="poison" className="font-mono" autoComplete="off" spellCheck={false} value={addr} onChange={(e) => setAddr(e.target.value)} />
        {addr && !c.ok && <p className="text-xs text-danger">{c.error}</p>}
      </div>
      {trusted.length === 0 && <p className="text-sm text-muted-foreground">Add trusted recipients first; comparisons are made against them.</p>}
      {c.ok && trusted.some((t) => t.address === c.address) && <p className="text-sm text-success">Exact match with a trusted recipient.</p>}
      {c.ok && matches.length === 0 && !trusted.some((t) => t.address === c.address) && trusted.length > 0 && (
        <p className="text-sm text-muted-foreground">No look-alike of a trusted recipient. This does not make it safe.</p>
      )}
      {matches.map((m) => (
        <AddressComparison key={m.trusted} trusted={m.trusted} proposed={m.proposed} trustedLabel={`Trusted: ${trusted.find((t) => t.address === m.trusted)?.label}`} />
      ))}
    </div>
  );
}

function Trusted() {
  const { trusted, setTrusted } = useAegis();
  const [form, setForm] = useState({ address: "", label: "" });
  const c = checkAddress(form.address);
  return (
    <div className="space-y-4">
      <form
        className="grid gap-2 sm:grid-cols-[1fr_12rem_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          if (!c.ok || trusted.some((t) => t.address === c.address)) return;
          setTrusted([...trusted, { address: c.address, label: form.label.trim() || "Unnamed", addedAt: new Date().toISOString() }]);
          setForm({ address: "", label: "" });
        }}
      >
        <div className="space-y-1">
          <Label htmlFor="t-addr">Full address</Label>
          <Input id="t-addr" className="font-mono" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="t-label">Label</Label>
          <Input id="t-label" maxLength={40} value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} />
        </div>
        <Button type="submit" disabled={!c.ok}>
          Add
        </Button>
      </form>
      {form.address && !c.ok && <p className="text-xs text-danger">{c.error}</p>}
      <p className="text-xs text-muted-foreground">Kept in this browser (advisory). The contract does not use this list.</p>
      {trusted.length === 0 ? (
        <EmptyState title="No trusted recipients yet" />
      ) : (
        <ul className="divide-y rounded-xl border">
          {trusted.map((t) => (
            <li key={t.address} className="flex items-start gap-2 p-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{t.label}</p>
                <FullAddress value={t.address} />
              </div>
              <Button variant="ghost" size="icon-sm" aria-label={`Remove ${t.label}`} onClick={() => setTrusted(trusted.filter((x) => x.address !== t.address))}>
                <Trash2 aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Registry({ accountId }: { accountId: string }) {
  const { addLog } = useAegis();
  const [addr, setAddr] = useState(config.fixtureMaliciousAddress);
  const [res, setRes] = useState<{ att: Attestation | null; at: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [report, setReport] = useState("");
  const [reported, setReported] = useState(false);
  const c = checkAddress(addr);
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Attestations are published by allow-listed publishers. Trusted publisher on this deployment: the AegisQ demo publisher key. False
        positives are handled by revocation; revoked and expired records stop blocking.
      </p>
      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!c.ok) return;
          setErr(null);
          setReported(false);
          try {
            const now = Date.now();
            setRes({ att: await getAttestation(c.address, now), at: new Date(now).toISOString() });
          } catch (x) {
            setErr(x instanceof Error ? x.message : String(x));
          }
        }}
      >
        <Input aria-label="Address to look up" className="font-mono" value={addr} onChange={(e) => setAddr(e.target.value)} />
        <Button type="submit" disabled={!c.ok}>
          Look up
        </Button>
      </form>
      {err && <ErrorCallout error={err} />}
      {res && (
        <div className="rounded-xl border p-4 text-sm">
          {res.att ? (
            <div className="space-y-2">
              <p className="flex flex-wrap items-center gap-2">
                <RiskBadge level={res.att.level} /> {res.att.live ? "Live attestation" : res.att.revoked ? "Revoked" : "Expired"}
                {res.att.subject === config.fixtureMaliciousAddress && <FixtureLabel>Controlled fixture, not a real third party</FixtureLabel>}
              </p>
              <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[max-content_1fr]">
                <dt className="text-muted-foreground">Flags</dt>
                <dd>{flagLabels(res.att.flags).join(", ") || "none"}</dd>
                <dt className="text-muted-foreground">Publisher</dt>
                <dd className="font-mono text-xs break-all">{res.att.publisher}</dd>
                <dt className="text-muted-foreground">Issued / expires</dt>
                <dd>
                  {new Date(res.att.issuedAt).toLocaleString()} / {new Date(res.att.expiresAt).toLocaleString()}
                </dd>
                <dt className="text-muted-foreground">Version</dt>
                <dd>{res.att.version}</dd>
                <dt className="text-muted-foreground">Evidence hash</dt>
                <dd className="font-mono text-xs break-all">{res.att.evidenceHash}</dd>
              </dl>
            </div>
          ) : (
            <p>No attestation. Absence of a record is not proof of safety.</p>
          )}
          <p className="mt-2 text-xs text-muted-foreground">Read from registry {config.registryId.slice(0, 8)}… at {new Date(res.at).toLocaleTimeString()}</p>
        </div>
      )}
      {c.ok && (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">Report this address</summary>
          <div className="mt-2 space-y-2">
            <Textarea maxLength={500} placeholder="What happened? (kept in this browser)" value={report} onChange={(e) => setReport(e.target.value)} />
            <Button
              variant="outline"
              size="sm"
              disabled={report.trim().length < 5}
              onClick={() => {
                addLog({ kind: "user_report", accountId, recipient: c.address, note: report.trim() });
                setReport("");
                setReported(true);
              }}
            >
              Save report
            </Button>
            {reported && (
              <p className="text-xs text-muted-foreground" role="status">
                Saved as pending review in this browser. No reporting backend is deployed, so it is not shared and does not block anything.
              </p>
            )}
          </div>
        </details>
      )}
    </div>
  );
}

function Emergency({ account, state }: { account: ProtectedAccountRef; state: AccountState }) {
  const { vault, guardianFor, seedFor, feePayer, accountState, addLog } = useAegis();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tx, setTx] = useState<SubmittedTx | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const guardian = guardianFor(account.contractId);
  const seed = seedFor(account.contractId);
  const fp = feePayer();

  async function act(kind: "freeze" | "unfreeze") {
    setBusy(true);
    setErr(null);
    setTx(null);
    try {
      if (kind === "freeze") {
        if (!guardian) throw new Error("Guardian key not in this browser");
        const res = await guardianFreeze(guardian, account.contractId);
        setTx(res);
        addLog({ kind: "freeze", accountId: account.contractId, txHash: res.hash, note: "freeze" });
      } else {
        if (!seed || !fp) throw new Error("ML-DSA key or fee key not available");
        const out = await invokeWithMlDsa({ feePayer: fp, accountId: account.contractId, seedHex: seed, op: unfreezeOp(account.contractId) });
        if (out.kind === "preflight_rejected") throw new Error(out.error);
        setTx(out.tx);
        addLog({ kind: "freeze", accountId: account.contractId, txHash: out.tx.hash, note: "unfreeze" });
      }
      accountState.refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  }

  return (
    <div className="space-y-4">
      <p className="flex items-center gap-2 text-sm font-medium">
        <Snowflake className="size-4" aria-hidden /> On-chain status: {state.frozen ? "Frozen: all payments refused" : "Not frozen"}
      </p>
      <ul className="list-inside list-disc text-sm text-muted-foreground">
        <li>Freezing stops future payments immediately. It cannot reverse payments that are already final.</li>
        <li>The guardian can freeze but cannot spend or unfreeze. Unfreezing requires the account&apos;s ML-DSA signature.</li>
      </ul>
      {!vault.unlocked && vault.exists && <UnlockForm compact />}
      <div className="flex flex-wrap gap-2">
        {!state.frozen ? (
          <Button variant="destructive" disabled={!guardian || busy} onClick={() => setConfirm(true)}>
            <Snowflake aria-hidden /> Freeze account
          </Button>
        ) : (
          <Button variant="outline" disabled={!seed || !fp || busy} onClick={() => act("unfreeze")}>
            {busy ? "Signing with ML-DSA…" : "Unfreeze (ML-DSA signature)"}
          </Button>
        )}
      </div>
      {vault.unlocked && !guardian && !state.frozen && <p className="text-xs text-muted-foreground">The guardian key for this account is not in this browser.</p>}
      {err && <ErrorCallout title="Not completed" error={err} />}
      {tx && <TransactionReceipt tx={tx} />}
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Freeze this account?</AlertDialogTitle>
            <AlertDialogDescription>
              All outgoing payments will be refused on-chain until the ML-DSA key holder unfreezes it. Payments already confirmed are not
              affected.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => act("freeze")} disabled={busy}>
              {busy ? "Freezing…" : "Freeze now"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export function SecurityCenter({ account, state }: { account: ProtectedAccountRef; state: AccountState }) {
  const tabs = [
    ["alerts", "Scam alerts"],
    ["poisoning", "Address poisoning"],
    ["spam", "Spam & dust"],
    ["trusted", "Trusted recipients"],
    ["registry", "Risk registry"],
    ["emergency", "Emergency"],
  ] as const;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Security center</CardTitle>
        <CardDescription>Evidence sources and freshness are shown with each item. Records kept only in this browser are labelled off-chain.</CardDescription>
      </CardHeader>
      <CardContent>
        <Tabs defaultValue="alerts">
          <div className="-mx-1 overflow-x-auto px-1">
            <TabsList>
              {tabs.map(([v, l]) => (
                <TabsTrigger key={v} value={v}>
                  {l}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
          <TabsContent value="alerts" className="pt-4">
            <Alerts accountId={account.contractId} />
          </TabsContent>
          <TabsContent value="poisoning" className="pt-4">
            <Poisoning />
          </TabsContent>
          <TabsContent value="spam" className="pt-4">
            <p className="mb-3 text-sm text-muted-foreground">
              Incoming transfers at or below the dust threshold are hidden by default in this interface only. Nothing on the ledger is changed
              or destroyed, and nothing is auto-deleted.
            </p>
            <TransferHistory accountId={account.contractId} />
          </TabsContent>
          <TabsContent value="trusted" className="pt-4">
            <Trusted />
          </TabsContent>
          <TabsContent value="registry" className="pt-4">
            <Registry accountId={account.contractId} />
          </TabsContent>
          <TabsContent value="emergency" className="pt-4">
            <Emergency account={account} state={state} />
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  );
}
