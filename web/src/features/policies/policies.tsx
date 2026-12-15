"use client";
import { useState } from "react";
import { ErrorCallout, Freshness } from "@/components/common/states";
import { parseApproverList, PolicyRuleEditor, toForm, type DraftForm } from "@/components/policy/policy-rule-editor";
import { checkAddress } from "@/lib/domain/address";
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
import { useAegis } from "@/features/app/aegis-context";
import { config } from "@/lib/config";
import { formatXlm, parseAmount, formatUsd } from "@/lib/domain/amount";
import { defaultUsdLimit } from "@/lib/stellar/reflector";
import { USD_DECIMALS } from "@/lib/domain/policy";
import { contractErrors, policyTemplates, previewPolicy, validatePolicyDraft, type OnchainPolicy, type PolicyError } from "@/lib/domain/policy";
import type { RiskLevel } from "@/lib/domain/risk";
import type { AccountState } from "@/lib/stellar/account";
import { invokeWithMlDsa, type SubmittedTx } from "@/lib/stellar/invoke";
import { setPolicyOp } from "@/lib/stellar/operations";
import type { ProtectedAccountRef } from "@/lib/store/workspace";

const assetNames = (tokens: string[]) =>
  tokens.map((t) => (t === config.xlmSacId ? "XLM" : t === config.usdcSacId ? "USDC" : `${t.slice(0, 6)}…`)).join(", ") || "none";

function compile(f: DraftForm, accountId: string): { policy: OnchainPolicy | null; errors: PolicyError[] } {
  const errors: PolicyError[] = [];
  const max = parseAmount(f.maxPerTx, 7);
  const daily = parseAmount(f.dailyLimit, 7);
  const version = Number(f.version);
  if (!max.ok) errors.push({ field: "maxPerTx", message: max.error });
  if (!daily.ok) errors.push({ field: "dailyLimit", message: daily.error });
  if (!Number.isInteger(version) || version < 1 || version > 4_294_967_295) errors.push({ field: "version", message: "Version must be a positive whole number" });
  const approvers = parseApproverList(f.approvers);
  const bad = approvers.find((a) => !checkAddress(a).ok);
  if (bad) errors.push({ field: "approvers", message: `Not a valid Stellar address: ${bad.slice(0, 12)}…` });
  if (approvers.includes(accountId)) errors.push({ field: "approvers", message: "The account itself cannot be an approver" });
  const threshold = Number(f.approvalThreshold || "0");
  let usdLimit: OnchainPolicy["usdLimit"] = null;
  if (f.usdLimit.trim()) {
    const usd = parseAmount(f.usdLimit, USD_DECIMALS);
    if (!usd.ok) errors.push({ field: "usdLimit", message: usd.error });
    else usdLimit = defaultUsdLimit(usd.value, Number(f.usdMaxAge));
  }
  if (!max.ok || !daily.ok || errors.length) return { policy: null, errors };
  return {
    policy: {
      version,
      maxPerTx: max.value,
      dailyLimit: daily.value,
      allowedTokens: [...(f.allowXlm ? [config.xlmSacId] : []), ...(f.allowUsdc ? [config.usdcSacId] : [])],
      approvers,
      approvalThreshold: threshold,
      usdLimit,
    },
    errors,
  };
}

export function Policies({ account, state }: { account: ProtectedAccountRef; state: AccountState }) {
  const { vault, seedFor, feePayer, accountState, addLog } = useAegis();
  const [form, setForm] = useState<DraftForm>(() => toForm(state.policy));
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ tx?: SubmittedTx; error?: string } | null>(null);
  const [sim, setSim] = useState({ amount: "50", risk: "LOW" as RiskLevel });

  const compiled = compile(form, account.contractId);
  const errors = compiled.policy ? [...compiled.errors, ...validatePolicyDraft(compiled.policy, state.policy)] : compiled.errors;
  const draft = errors.length === 0 ? compiled.policy : null;
  const seed = seedFor(account.contractId);
  const fp = feePayer();
  const simAmt = parseAmount(sim.amount, 7);
  const simOutcome =
    compiled.policy && simAmt.ok
      ? previewPolicy({
          policy: compiled.policy,
          frozen: state.frozen,
          token: config.xlmSacId,
          amount: simAmt.value,
          spentToday: state.spentToday,
          liveRegistryLevel: sim.risk === "UNKNOWN" ? null : (sim.risk as "LOW" | "MEDIUM" | "HIGH" | "CRITICAL"),
        })
      : null;

  async function publish() {
    if (!draft || !seed || !fp) return;
    setBusy(true);
    setResult(null);
    try {
      const out = await invokeWithMlDsa({ feePayer: fp, accountId: account.contractId, seedHex: seed, op: setPolicyOp(account.contractId, draft, state.codeVersion) });
      if (out.kind === "preflight_rejected") {
        setResult({ error: out.contractError ? `${contractErrors[out.contractError]?.name}: ${contractErrors[out.contractError]?.meaning}` : out.error });
      } else {
        setResult({ tx: out.tx });
        if (out.kind === "confirmed") addLog({ kind: "policy_publish", accountId: account.contractId, txHash: out.tx.hash, note: `v${draft.version}` });
        accountState.refresh();
      }
    } catch (e) {
      setResult({ error: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  }

  const row = (label: string, active: string, next?: string) => (
    <div className="grid grid-cols-[1fr_auto_auto] gap-3 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-mono">{active}</span>
      <span className={next && next !== active ? "font-mono text-warning" : "font-mono text-muted-foreground"}>{next ?? "—"}</span>
    </div>
  );

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
      <div className="min-w-0 space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>Draft policy</CardTitle>
            <CardDescription>
              Rules combine with fixed precedence: any blocking rule wins; authorization requirements accumulate and never cancel each other.
              Custom AND/OR groups are not enforceable by the account contract, so they are not offered.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap gap-2">
              {policyTemplates.map((t) => (
                <Button key={t.id} variant="outline" size="sm" onClick={() => setForm({ ...toForm({ ...state.policy, maxPerTx: t.maxPerTx, dailyLimit: t.dailyLimit }) })}>
                  Load {t.name} template
                </Button>
              ))}
              <Button variant="ghost" size="sm" onClick={() => setForm(toForm(state.policy))}>
                Reset to active
              </Button>
            </div>
            <PolicyRuleEditor form={form} onChange={setForm} errors={errors} codeVersion={state.codeVersion} />
            <div className="max-w-xs space-y-1">
              <Label htmlFor="ver">New version</Label>
              <Input id="ver" inputMode="numeric" value={form.version} onChange={(e) => setForm({ ...form, version: e.target.value })} />
              {errors.find((e) => e.field === "version") && <p className="text-xs text-danger">{errors.find((e) => e.field === "version")!.message}</p>}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Policy simulator (advisory)</CardTitle>
            <CardDescription>Evaluates the draft the same way the contract would. It is a preview, not an enforcement.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="sim-amt">Payment (XLM)</Label>
                <Input id="sim-amt" inputMode="decimal" className="font-mono" value={sim.amount} onChange={(e) => setSim({ ...sim, amount: e.target.value })} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="sim-risk">Recipient registry attestation</Label>
                <select id="sim-risk" className="h-9 w-full rounded-lg border border-input bg-background px-2 text-sm" value={sim.risk} onChange={(e) => setSim({ ...sim, risk: e.target.value as RiskLevel })}>
                  <option value="UNKNOWN">None</option>
                  <option value="LOW">Low</option>
                  <option value="MEDIUM">Medium</option>
                  <option value="HIGH">High</option>
                  <option value="CRITICAL">Critical</option>
                </select>
              </div>
            </div>
            <p className="text-sm" role="status">
              {simOutcome === null
                ? "Fix the draft or the amount to simulate."
                : simOutcome.code === null
                  ? `Allowed. Remaining today after this payment: ${formatXlm(simOutcome.remainingToday - (simAmt.ok ? simAmt.value : 0n))}.`
                  : `Refused: ${contractErrors[simOutcome.code].name}. ${contractErrors[simOutcome.code].meaning}`}
            </p>
            <p className="text-xs text-muted-foreground">
              Uses today&apos;s on-chain spend ({formatXlm(state.spentToday)}). <RiskBadge level={sim.risk} />
            </p>
          </CardContent>
        </Card>
      </div>

      <div className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>Active vs draft</CardTitle>
            <CardDescription>
              <Freshness at={accountState.updatedAt ?? state.fetchedAt} />
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <div className="grid grid-cols-[1fr_auto_auto] gap-3 text-xs text-muted-foreground">
              <span />
              <span>Active (on-chain)</span>
              <span>Draft</span>
            </div>
            {row("Version", `v${state.policy.version}`, compiled.policy ? `v${compiled.policy.version}` : undefined)}
            {row("Per payment", formatXlm(state.policy.maxPerTx), compiled.policy ? formatXlm(compiled.policy.maxPerTx) : undefined)}
            {row("Daily", formatXlm(state.policy.dailyLimit), compiled.policy ? formatXlm(compiled.policy.dailyLimit) : undefined)}
            {row(
              "USD limit (Reflector)",
              state.policy.usdLimit ? `${formatUsd(state.policy.usdLimit.maxPerTxUsd)} · max age ${state.policy.usdLimit.maxPriceAge} s` : "off",
              compiled.policy ? (compiled.policy.usdLimit ? `${formatUsd(compiled.policy.usdLimit.maxPerTxUsd)} · max age ${compiled.policy.usdLimit.maxPriceAge} s` : "off") : undefined,
            )}
            {row("Assets", assetNames(state.policy.allowedTokens), compiled.policy ? assetNames(compiled.policy.allowedTokens) : undefined)}
            {state.codeVersion >= 2 &&
              row(
                "Approvals",
                `${state.policy.approvalThreshold} of ${state.policy.approvers.length}`,
                compiled.policy ? `${compiled.policy.approvalThreshold} of ${compiled.policy.approvers.length}` : undefined,
              )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Publish</CardTitle>
            <CardDescription>
              Calls set_policy on the account. Requires the ML-DSA key; the guardian and fee key cannot change policy. Cost: one
              ML-DSA-authorized call, about 0.003 XLM on Testnet (measured for a transfer).
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {!vault.unlocked && vault.exists && <UnlockForm compact />}
            {vault.unlocked && !seed && <p className="text-sm text-muted-foreground">This browser does not hold the account key (watch-only).</p>}
            <Button className="w-full" disabled={!draft || !seed || !fp || busy} onClick={() => setConfirm(true)}>
              {busy ? "Publishing…" : "Review and publish"}
            </Button>
            {result?.error && <ErrorCallout title="Policy not published" error={result.error} />}
            {result?.tx && <TransactionReceipt tx={result.tx} title={result.tx.status === "SUCCESS" ? "Policy published on-chain" : undefined} />}
          </CardContent>
        </Card>
      </div>

      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Publish policy v{draft?.version}?</AlertDialogTitle>
            <AlertDialogDescription>
              Per payment {draft ? formatXlm(draft.maxPerTx) : ""}, daily {draft ? formatXlm(draft.dailyLimit) : ""}
              {draft && state.codeVersion >= 2 ? `, ${draft.approvalThreshold} of ${draft.approvers.length} approvals above the threshold` : ""}. You will sign
              with ML-DSA in this browser. The registry block cannot be disabled. Pending approval requests opened under v{state.policy.version} stop counting.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={publish} disabled={busy}>
              Sign and publish
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
