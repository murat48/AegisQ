"use client";
import { ArrowLeft, Ban, Info, ScanSearch, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useReducer, useState } from "react";
import { FixtureLabel } from "@/components/common/fixture-label";
import { ErrorCallout } from "@/components/common/states";
import { AddressComparison } from "@/components/security/address-comparison";
import { RiskEvidenceList } from "@/components/security/risk-evidence-list";
import { RiskBadge } from "@/components/security/risk-badge";
import { UnlockForm } from "@/components/shell/unlock-form";
import { AssetAmountInput, type AssetAmountValue } from "@/components/tx/asset-amount-input";
import { AuthorizationStepper } from "@/components/tx/authorization-stepper";
import { IntentSummary } from "@/components/tx/intent-summary";
import { TransactionReceipt } from "@/components/tx/transaction-receipt";
import { ReflectorQuote } from "@/components/tx/reflector-quote";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAegis } from "@/features/app/aegis-context";
import { config } from "@/lib/config";
import { checkAddress } from "@/lib/domain/address";
import { parseAmount } from "@/lib/domain/amount";
import { assetOf, formatToken, PAY_ASSETS } from "@/lib/domain/assets";
import { useTokenBalance } from "@/hooks/use-token-balance";
import type { TransferIntent } from "@/lib/domain/intent";
import { contractErrors, MAX_REQUEST_TTL_SECS, ruleCatalog } from "@/lib/domain/policy";
import { actionText } from "@/lib/domain/risk";
import { isBusy, txReducer } from "@/lib/domain/txstate";
import type { AccountState } from "@/lib/stellar/account";
import { readAccount } from "@/lib/stellar/account";
import { invokeWithMlDsa, recordOnchainRejection, type Step, type SubmittedTx } from "@/lib/stellar/invoke";
import { transferOp } from "@/lib/stellar/operations";
import { requestPaymentOp } from "@/lib/stellar/approvals";
import type { ProtectedAccountRef } from "@/lib/store/workspace";
import { runScan, type ScanResult } from "./scan";

/** Contract errors where __check_auth refuses before touching the daily-spend entry (not a USD-limit #5: its footprint would need the oracle entries). */
const RECORDABLE = new Set([1, 4, 5]);

const stepToEvent: Record<Step, "simulate" | "sign" | "preflight" | "submit"> = {
  simulate: "simulate",
  sign: "sign",
  preflight: "preflight",
  envelope: "submit",
  submit: "submit",
  pending: "submit",
};

export function Scanner({ account, state }: { account: ProtectedAccountRef; state: AccountState }) {
  const params = useSearchParams();
  const { trusted, setTrusted, addLog, seedFor, feePayer, vault, accountState } = useAegis();
  const [form, setForm] = useState<{ recipient: string; amount: AssetAmountValue }>({
    recipient: params.get("to") ?? "",
    // ?asset= takes an asset code (XLM, USDC) or its SAC id; anything else falls back to XLM.
    amount: { token: PAY_ASSETS.find((x) => x.code === params.get("asset") || x.token === params.get("asset"))?.token ?? config.xlmSacId, raw: params.get("amount") ?? "" },
  });
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [scan, setScan] = useState<ScanResult | null>(null);
  const [intent, setIntent] = useState<TransferIntent | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [confirmAddr, setConfirmAddr] = useState("");
  const [ackNew, setAckNew] = useState(false);
  const [tx, dispatch] = useReducer(txReducer, { phase: "idle" });
  const [receipt, setReceipt] = useState<SubmittedTx | null>(null);
  const [payloadHex, setPayloadHex] = useState<string | undefined>();
  const [demoReceipt, setDemoReceipt] = useState<SubmittedTx | null>(null);
  const [requestTtl, setRequestTtl] = useState(86_400);
  const [requestBusy, setRequestBusy] = useState(false);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [requestReceipt, setRequestReceipt] = useState<SubmittedTx | null>(null);
  const approvalsAvailable = state.codeVersion >= 2 && state.policy.approvalThreshold > 0;
  const [demoBusy, setDemoBusy] = useState(false);

  const addrCheck = checkAddress(form.recipient);
  const asset = assetOf(form.amount.token) ?? PAY_ASSETS[0];
  const amount = parseAmount(form.amount.raw, asset.decimals);
  const available = useTokenBalance(state, asset.token);
  const isFixture = form.recipient.trim() === config.fixtureMaliciousAddress;
  const seed = seedFor(account.contractId);
  const canSign = vault.unlocked && seed !== null && feePayer() !== null;

  async function doScan() {
    if (!addrCheck.ok || !amount.ok) return;
    setScanning(true);
    setScanError(null);
    try {
      const fresh = await readAccount(account.contractId);
      const res = await runScan({
        account: fresh,
        recipient: addrCheck.address,
        recipientKind: addrCheck.kind,
        amount: amount.value,
        token: asset.token,
        trusted: trusted.map((t) => t.address),
      });
      setScan(res);
      setIntent({
        network: config.networkName,
        account: account.contractId,
        token: asset.token,
        recipient: addrCheck.address,
        amount: amount.value,
        policyVersion: fresh.policy.version,
      });
      addLog({ kind: "scan", accountId: account.contractId, recipient: addrCheck.address, amount: amount.value, riskLevel: res.level });
      if (res.hardBlock !== null) {
        addLog({ kind: "preflight_block", accountId: account.contractId, recipient: addrCheck.address, amount: amount.value, contractError: res.hardBlock, note: "scanner preview" });
      }
      setStep(2);
    } catch (e) {
      setScanError(e instanceof Error ? e.message : String(e));
    } finally {
      setScanning(false);
    }
  }

  function backToEdit() {
    if (isBusy(tx)) return;
    setStep(1);
    setScan(null);
    setIntent(null);
    setConfirmAddr("");
    setAckNew(false);
    setReceipt(null);
    setDemoReceipt(null);
    setRequestReceipt(null);
    setRequestError(null);
    setPayloadHex(undefined);
    dispatch({ type: "reset" });
  }

  async function authorize() {
    if (!intent || !scan || !seed) return;
    const fp = feePayer();
    if (!fp) return;
    dispatch({ type: "start" });
    try {
      // Re-read on-chain state right before signing; a policy change invalidates the scan.
      const fresh = await readAccount(account.contractId);
      if (fresh.policy.version !== intent.policyVersion) {
        dispatch({ type: "failed", error: `Policy changed from v${intent.policyVersion} to v${fresh.policy.version} after the scan. Scan again.` });
        return;
      }
      const outcome = await invokeWithMlDsa({
        feePayer: fp,
        accountId: account.contractId,
        seedHex: seed,
        op: transferOp(account.contractId, intent.recipient, intent.amount, intent.token),
        onStep: (s) => dispatch({ type: stepToEvent[s] }),
      });
      if (outcome.kind === "preflight_rejected") {
        setPayloadHex(outcome.payloadHex);
        dispatch({ type: "rejected", error: outcome.error, contractError: outcome.contractError });
        addLog({ kind: "preflight_block", accountId: account.contractId, recipient: intent.recipient, amount: intent.amount, contractError: outcome.contractError, note: "enforcing simulation" });
      } else {
        setReceipt(outcome.tx);
        dispatch({ type: "submitted", hash: outcome.tx.hash });
        if (outcome.kind === "confirmed") {
          setPayloadHex(outcome.payloadHex);
          dispatch({ type: "confirmed" });
        } else {
          dispatch({ type: "failed", error: "Rejected on ledger", contractError: outcome.tx.contractError });
          addLog({ kind: "onchain_rejection", accountId: account.contractId, recipient: intent.recipient, amount: intent.amount, contractError: outcome.tx.contractError, txHash: outcome.tx.hash });
        }
      }
      accountState.refresh();
    } catch (e) {
      dispatch({ type: "failed", error: e instanceof Error ? e.message : String(e) });
    }
  }

  async function requestApproval() {
    if (!intent || !seed) return;
    const fp = feePayer();
    if (!fp) return;
    setRequestBusy(true);
    setRequestError(null);
    try {
      const fresh = await readAccount(account.contractId);
      if (fresh.policy.version !== intent.policyVersion) throw new Error(`Policy changed from v${intent.policyVersion} to v${fresh.policy.version}. Scan again.`);
      const expiresAt = Math.floor(Date.now() / 1000) + requestTtl;
      const out = await invokeWithMlDsa({
        feePayer: fp,
        accountId: account.contractId,
        seedHex: seed,
        op: requestPaymentOp(account.contractId, intent.token, intent.recipient, intent.amount, expiresAt),
      });
      if (out.kind === "preflight_rejected") {
        const c = out.contractError ? contractErrors[out.contractError] : null;
        throw new Error(c ? `#${out.contractError} ${c.name}: ${c.meaning}` : out.error);
      }
      setRequestReceipt(out.tx);
    } catch (e) {
      setRequestError(e instanceof Error ? e.message : String(e));
    } finally {
      setRequestBusy(false);
    }
  }

  async function demonstrateRejection() {
    if (!intent || !seed) return;
    const fp = feePayer();
    if (!fp) return;
    setDemoBusy(true);
    try {
      const res = await recordOnchainRejection({
        feePayer: fp,
        accountId: account.contractId,
        seedHex: seed,
        op: transferOp(account.contractId, intent.recipient, intent.amount, intent.token),
        recipient: intent.recipient,
      });
      setDemoReceipt(res);
      addLog({ kind: "onchain_rejection", accountId: account.contractId, recipient: intent.recipient, amount: intent.amount, contractError: res.contractError, txHash: res.hash, note: "Testnet enforcement demonstration" });
      accountState.refresh();
    } catch (e) {
      setDemoReceipt(null);
      dispatch({ type: "failed", error: e instanceof Error ? e.message : String(e) });
    } finally {
      setDemoBusy(false);
    }
  }

  const lookalike = scan?.lookalikes[0];
  const addrConfirmed = !lookalike || confirmAddr.trim() === intent?.recipient;
  const newOk = !scan?.firstTime || ackNew;
  /** Why the sign button is disabled, in the order the user can fix it. */
  const signBlocker = !vault.exists
    ? "No key vault in this browser. Set one up first."
    : !vault.unlocked
      ? "Unlock your key vault above to sign."
      : seed === null
        ? "This account's ML-DSA key is not in this browser. Import it on Account security."
        : feePayer() === null
          ? "No fee payer: create a Testnet fee key or connect a wallet in Settings."
          : !addrConfirmed
            ? "Type the full destination address again to confirm."
            : !newOk
              ? "Tick the box confirming this new recipient."
              : null;

  return (
    <div className="space-y-6">
      <ol className="flex flex-wrap gap-2 text-sm" aria-label="Scanner steps">
        {["Enter transaction", "Review risks", "Authorize"].map((label, i) => (
          <li
            key={label}
            aria-current={step === i + 1 ? "step" : undefined}
            className={step === i + 1 ? "rounded-md bg-muted px-3 py-1 font-medium" : "px-3 py-1 text-muted-foreground"}
          >
            {i + 1}. {label}
          </li>
        ))}
      </ol>

      {step === 1 && (
        <Card>
          <CardHeader>
            <CardTitle>Payment details</CardTitle>
            <CardDescription>Enter the full destination address. Nothing is signed until step 3.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="recipient">Destination address (G… or C…)</Label>
              <Input
                id="recipient"
                className="font-mono"
                autoComplete="off"
                spellCheck={false}
                value={form.recipient}
                aria-invalid={form.recipient.length > 0 && !addrCheck.ok ? true : undefined}
                aria-describedby="recipient-help"
                onChange={(e) => setForm({ ...form, recipient: e.target.value })}
              />
              <p id="recipient-help" className="text-xs text-muted-foreground">
                {form.recipient.length > 0 && !addrCheck.ok ? <span className="text-danger">{addrCheck.error}</span> : "Testnet only. Muxed (M…) addresses are refused."}
                {isFixture && (
                  <span className="ml-2">
                    <FixtureLabel>Controlled malicious fixture</FixtureLabel>
                  </span>
                )}
              </p>
            </div>
            <AssetAmountInput value={form.amount} onChange={(amount) => setForm({ ...form, amount })} available={available} allowedTokens={state.policy.allowedTokens} />
            <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
              <span>Demo destinations:</span>
              <button type="button" className="underline underline-offset-2" onClick={() => setForm({ ...form, recipient: config.fixtureSafeAddress })}>
                ordinary Testnet account
              </button>
              <button type="button" className="underline underline-offset-2" onClick={() => setForm({ ...form, recipient: config.fixtureMaliciousAddress })}>
                attested malicious fixture
              </button>
            </div>
            {scanError && <ErrorCallout title="Scan failed" error={scanError} onRetry={doScan} />}
            <Button onClick={doScan} disabled={!addrCheck.ok || !amount.ok || scanning}>
              <ScanSearch aria-hidden /> {scanning ? "Scanning…" : "Scan transaction"}
            </Button>
          </CardContent>
        </Card>
      )}

      {step >= 2 && scan && intent && (
        <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
          <div className="min-w-0 space-y-6">
            <Card>
              <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
                <div>
                  <CardTitle className="flex flex-wrap items-center gap-2">
                    Scan result <RiskBadge level={scan.level} />
                    {intent.recipient === config.fixtureMaliciousAddress && <FixtureLabel>Controlled malicious fixture</FixtureLabel>}
                  </CardTitle>
                  <CardDescription className="mt-1">{actionText[scan.action]}</CardDescription>
                </div>
                <Button variant="outline" size="sm" onClick={backToEdit} disabled={isBusy(tx)}>
                  <ArrowLeft aria-hidden /> Edit and rescan
                </Button>
              </CardHeader>
              <CardContent className="space-y-4">
                {scan.hardBlock !== null && (
                  <Alert variant="destructive">
                    <Ban aria-hidden />
                    <AlertTitle>
                      Blocked by on-chain policy: {contractErrors[scan.hardBlock].name} (#{scan.hardBlock})
                    </AlertTitle>
                    <AlertDescription>
                      {contractErrors[scan.hardBlock].meaning} This preview is advisory; the account contract enforces the rule when a
                      signature is presented. There is no override{approvalsAvailable && scan.hardBlock === 5 ? ", but the payment can be submitted to the approval manager" : ""}.
                    </AlertDescription>
                  </Alert>
                )}
                <RiskEvidenceList findings={scan.findings} />
                {lookalike && (
                  <div className="space-y-2">
                    <h3 className="text-sm font-medium">Address comparison</h3>
                    <AddressComparison
                      trusted={lookalike.trusted}
                      proposed={lookalike.proposed}
                      trustedLabel={`Trusted: ${trusted.find((t) => t.address === lookalike.trusted)?.label ?? "recipient"}`}
                    />
                  </div>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Policy rules for this payment</CardTitle>
                <CardDescription>
                  Preview of account policy v{intent.policyVersion}. It mirrors the contract, but only the contract decides.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <ul className="space-y-2 text-sm">
                  {ruleCatalog
                    .filter((r) => r.support !== "unavailable" || r.id === "new_recipient_approval" || r.id === "usd_threshold")
                    .map((r) => {
                      const triggered = scan.preview.rule === r.id || (r.id === "new_recipient_approval" && scan.firstTime);
                      const notConfigured = r.id === "usd_threshold" && !state.policy.usdLimit;
                      return (
                        <li key={r.id} className="flex flex-col gap-0.5 rounded-lg border p-3">
                          <span className="flex flex-wrap items-center gap-2 font-medium">
                            {triggered ? <Ban className="size-4 text-danger" aria-hidden /> : <ShieldCheck className="size-4 text-success" aria-hidden />}
                            {r.label}
                            <span className="text-xs font-normal text-muted-foreground">
                              {notConfigured
                                ? "Not configured on this account"
                                : `${triggered ? "Triggered" : "Passes"} · ${r.support === "unavailable" ? "Not enforceable yet (advisory)" : "Enforced on-chain"}`}
                            </span>
                          </span>
                          <code className="font-mono text-xs text-muted-foreground">{r.expression}</code>
                          {r.id === "daily_limit" && (
                            <span className="text-xs text-muted-foreground">
                              Spent today {formatToken(scan.spentToday, intent.token)} of {formatToken(state.policy.dailyLimit, intent.token)} (counted per asset)
                            </span>
                          )}
                        </li>
                      );
                    })}
                </ul>
              </CardContent>
            </Card>
            <ReflectorQuote amount={intent.amount} token={intent.token} price={scan.feedPrice} feedError={scan.feedError} quote={scan.usdQuote} policy={state.policy} />
          </div>

          <div className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle>Transaction intent</CardTitle>
                <CardDescription>Everything you sign refers to exactly this intent.</CardDescription>
              </CardHeader>
              <CardContent>
                <IntentSummary intent={intent} payloadHex={payloadHex} />
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Authorize</CardTitle>
                <CardDescription>ML-DSA-65 signature from this browser, then the account contract decides.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {account.watchOnly && !seed && (
                  <p className="text-sm text-muted-foreground">
                    <Info className="mr-1 inline size-4" aria-hidden />
                    Watch-only: this account&apos;s ML-DSA key is not in this browser. Import it on{" "}
                    <Link className="underline" href="/app/account-security">
                      Account security
                    </Link>{" "}
                    to sign.
                  </p>
                )}
                {vault.exists && !vault.unlocked && <UnlockForm compact />}
                {!vault.exists && (
                  <p className="text-sm text-muted-foreground">
                    No key vault in this browser.{" "}
                    <Link className="underline" href="/onboarding">
                      Set one up
                    </Link>
                    .
                  </p>
                )}

                {scan.hardBlock === null ? (
                  <>
                    {lookalike && (
                      <div className="space-y-1.5">
                        <Label htmlFor="confirm-addr">Type the full destination address again to confirm</Label>
                        <Input id="confirm-addr" className="font-mono" autoComplete="off" spellCheck={false} value={confirmAddr} onChange={(e) => setConfirmAddr(e.target.value)} />
                        {confirmAddr.length > 0 && !addrConfirmed && <p className="text-xs text-danger">Does not match the destination.</p>}
                      </div>
                    )}
                    {scan.firstTime && (
                      <label className="flex items-start gap-2 text-sm">
                        <Checkbox checked={ackNew} onCheckedChange={(v) => setAckNew(v === true)} />
                        <span>I confirmed this new recipient through a channel I trust.</span>
                      </label>
                    )}
                    <Button
                      className="w-full"
                      onClick={() => {
                        setStep(3);
                        void authorize();
                      }}
                      disabled={!canSign || !addrConfirmed || !newOk || isBusy(tx) || tx.phase === "confirmed"}
                    >
                      Sign with ML-DSA and send {formatToken(intent.amount, intent.token)}
                    </Button>
                    {signBlocker && tx.phase !== "confirmed" && !isBusy(tx) && (
                      <p className="text-xs text-muted-foreground">
                        <Info className="mr-1 inline size-3.5" aria-hidden />
                        {signBlocker}
                      </p>
                    )}
                  </>
                ) : (
                  <div className="space-y-3 text-sm">
                    <p className="font-medium">{approvalsAvailable && scan.hardBlock === 5 ? "Direct payment is refused." : "Payment cannot be authorized."}</p>
                    {approvalsAvailable && scan.hardBlock === 5 && (
                      <div className="space-y-2 rounded-lg border p-3">
                        <p className="text-muted-foreground">
                          Submit this exact intent for approval: {state.policy.approvalThreshold} of {state.policy.approvers.length} approvers must approve
                          it, then you execute it with ML-DSA. Nothing moves until then.
                        </p>
                        <div className="flex flex-wrap items-end gap-2">
                          <div className="space-y-1">
                            <Label htmlFor="req-ttl">Approval window</Label>
                            <select
                              id="req-ttl"
                              className="h-8 rounded-lg border border-input bg-background px-2 text-sm"
                              value={requestTtl}
                              onChange={(e) => setRequestTtl(Number(e.target.value))}
                            >
                              <option value={3_600}>1 hour</option>
                              <option value={86_400}>24 hours</option>
                              <option value={MAX_REQUEST_TTL_SECS - 600}>7 days</option>
                            </select>
                          </div>
                          <Button size="sm" onClick={requestApproval} disabled={!canSign || requestBusy || requestReceipt?.status === "SUCCESS"}>
                            {requestBusy ? "Submitting…" : "Request approval (sign with ML-DSA)"}
                          </Button>
                        </div>
                        {requestError && <ErrorCallout title="Request not created" error={requestError} />}
                        {requestReceipt && <TransactionReceipt tx={requestReceipt} title={requestReceipt.status === "SUCCESS" ? "Approval request created" : undefined} />}
                        {requestReceipt?.status === "SUCCESS" && (
                          <Link href="/app/approvals" className={buttonVariants({ variant: "outline", size: "sm" })}>
                            Open approval center
                          </Link>
                        )}
                      </div>
                    )}
                    {RECORDABLE.has(scan.hardBlock) && scan.preview.rule !== "usd_threshold" && (
                      <div className="space-y-2 rounded-lg border border-dashed p-3">
                        <p className="text-muted-foreground">
                          Testnet demonstration: submit this exact intent with a valid ML-DSA signature so the ledger records the
                          account&apos;s refusal. It cannot move funds. Costs a small Testnet fee.
                        </p>
                        <Button variant="destructive" size="sm" onClick={demonstrateRejection} disabled={!canSign || demoBusy}>
                          {demoBusy ? "Submitting…" : "Record on-chain rejection"}
                        </Button>
                      </div>
                    )}
                  </div>
                )}

                {tx.phase !== "idle" && <AuthorizationStepper phase={tx.phase} />}
                {tx.phase === "preflight_rejected" && (
                  <Alert variant="destructive">
                    <Ban aria-hidden />
                    <AlertTitle>Rejected before submission (nothing was sent)</AlertTitle>
                    <AlertDescription>
                      {tx.contractError ? `#${tx.contractError} ${contractErrors[tx.contractError]?.name}: ${contractErrors[tx.contractError]?.meaning}` : tx.error}
                    </AlertDescription>
                  </Alert>
                )}
                {tx.phase === "failed" && !receipt && <ErrorCallout title="Not completed" error={tx.error ?? "Unknown error"} />}
                {receipt && <TransactionReceipt tx={receipt} />}
                {demoReceipt && <TransactionReceipt tx={demoReceipt} title="Recorded on-chain rejection" />}
                {tx.phase === "confirmed" && intent && !trusted.some((t) => t.address === intent.recipient) && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setTrusted([...trusted, { address: intent.recipient, label: `Recipient ${intent.recipient.slice(0, 4)}…${intent.recipient.slice(-4)}`, addedAt: new Date().toISOString() }])}
                  >
                    Add to trusted recipients
                  </Button>
                )}
                {tx.phase === "confirmed" && (
                  <Link href="/app/wallet" className={buttonVariants({ variant: "ghost", size: "sm" })}>
                    View balance
                  </Link>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
