"use client";
import { AlertTriangle, Ban, ClipboardCheck, ScanSearch, Send, ShieldCheck, Snowflake, Wallet } from "lucide-react";
import Link from "next/link";
import { FullAddress, TxHashLink } from "@/components/common/address";
import { Stat } from "@/components/common/stat";
import { EmptyState, Freshness } from "@/components/common/states";
import { IntegrationHealth } from "@/components/integration/integration-health";
import { SecurityModeBadge } from "@/components/security/security-mode-badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { useAegis } from "@/features/app/aegis-context";
import { relativeTime, useNow } from "@/hooks/use-now";
import { formatXlm, formatUsd } from "@/lib/domain/amount";
import { contractErrors, enforcedRuleCount } from "@/lib/domain/policy";
import type { AccountState } from "@/lib/stellar/account";
import type { ProtectedAccountRef } from "@/lib/store/workspace";
import { useQuery } from "@/hooks/use-query";
import { listRequests, requestState } from "@/lib/stellar/approvals";
import { formatToken } from "@/lib/domain/assets";
import { config } from "@/lib/config";
import { GettingStarted } from "./getting-started";

function PendingApprovals({ account, state }: { account: ProtectedAccountRef; state: AccountState }) {
  const now = useNow();
  const v2 = state.codeVersion >= 2;
  const q = useQuery(v2 ? `requests:${account.contractId}` : null, () => listRequests(account.contractId), { refreshMs: 30_000 });
  const { version, approvalThreshold, approvers } = state.policy;
  const open = (q.data ?? []).filter((r) => requestState(r, Math.floor(now / 1000), version, approvalThreshold, approvers).open).length;
  const text = !v2
    ? "Pending approvals: none possible (account code v1 has no approval manager)"
    : approvalThreshold === 0
      ? "Approvals off: no approvers configured"
      : q.error
        ? "Pending approvals: could not read"
        : !q.data
          ? "Pending approvals: reading…"
          : `Pending approvals: ${open} (${approvalThreshold} of ${approvers.length} required)`;
  return (
    <Link href="/app/approvals" className="flex items-center gap-2 text-muted-foreground hover:text-foreground">
      <ClipboardCheck className="size-4" aria-hidden /> {text}
    </Link>
  );
}

export function Dashboard({ account, state }: { account: ProtectedAccountRef; state: AccountState }) {
  const { log, seedFor, accountState } = useAegis();
  const now = useNow();
  const blocked = log.filter((l) => (l.kind === "preflight_block" || l.kind === "onchain_rejection") && l.accountId === account.contractId);
  const onchainRejections = blocked.filter((b) => b.kind === "onchain_rejection").length;
  const usedPct = state.policy.dailyLimit > 0n ? Number((state.spentToday * 1000n) / state.policy.dailyLimit) / 10 : 0;
  const hasKey = seedFor(account.contractId) !== null;

  return (
    <div className="space-y-6">
      {state.frozen && (
        <Alert variant="destructive">
          <Snowflake aria-hidden />
          <AlertTitle>Account is frozen (on-chain)</AlertTitle>
          <AlertDescription>The guardian froze this account. Every payment is refused until the ML-DSA key unfreezes it.</AlertDescription>
        </Alert>
      )}
      <GettingStarted account={account} state={state} />
      <div className="flex flex-wrap gap-2">
        <Link href="/app/scanner" className={buttonVariants({ size: "lg" })}>
          <ScanSearch aria-hidden /> Scan transaction
        </Link>
        <Link href="/app/wallet#send" className={buttonVariants({ size: "lg", variant: "outline" })}>
          <Send aria-hidden /> Send protected payment
        </Link>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat
          label="Protected balance"
          icon={<Wallet className="size-3.5" aria-hidden />}
          value={
            <span className="flex flex-col">
              <span>{formatXlm(state.xlmBalance)}</span>
              <span className="text-sm font-normal text-muted-foreground" data-testid="usdc-balance">
                {formatToken(state.usdcBalance, config.usdcSacId)}
              </span>
            </span>
          }
          hint={<Freshness at={accountState.updatedAt ?? state.fetchedAt} />}
        />
        <Stat
          label="Authorization mode"
          icon={<ShieldCheck className="size-3.5" aria-hidden />}
          value={<SecurityModeBadge mode={state.securityMode} verified={state.verifiedCode && state.pqKeyBytes === 1952} />}
          hint={hasKey ? "Signing key is in this browser" : "Watch-only: signing key not in this browser"}
        />
        <Stat
          label="Enforced rules"
          icon={<ShieldCheck className="size-3.5" aria-hidden />}
          value={enforcedRuleCount()}
          hint={`Contract code + policy v${state.policy.version}`}
        />
        <Stat
          label="Blocked attempts"
          icon={<Ban className="size-3.5" aria-hidden />}
          value={blocked.length}
          hint={`Recorded in this browser · ${onchainRejections} rejected on-chain`}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <div className="min-w-0 space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Recent security alerts</CardTitle>
              <CardDescription>Blocks seen by this browser. Preflight blocks never reached the ledger; on-chain rejections did.</CardDescription>
            </CardHeader>
            <CardContent>
              {blocked.length === 0 ? (
                <EmptyState icon={<ShieldCheck className="size-6" />} title="No blocked attempts yet">
                  Try the scanner with the attested malicious fixture to see the on-chain block.
                </EmptyState>
              ) : (
                <ul className="divide-y">
                  {blocked.slice(0, 6).map((b) => (
                    <li key={b.id} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <p className="flex items-center gap-2 text-sm font-medium">
                          <AlertTriangle className="size-4 text-danger" aria-hidden />
                          {b.kind === "onchain_rejection" ? "Rejected on-chain" : "Blocked before submission"}
                          {b.contractError ? ` · ${contractErrors[b.contractError]?.name ?? `#${b.contractError}`}` : ""}
                        </p>
                        {b.recipient && <p className="truncate font-mono text-xs text-muted-foreground">to {b.recipient}</p>}
                      </div>
                      <div className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
                        {b.txHash && <TxHashLink hash={b.txHash} />}
                        <span>{relativeTime(b.at, now)}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Balances and limits</CardTitle>
              <CardDescription>Read from the account and the XLM and USDC contracts on Testnet.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-baseline justify-between">
                <span>XLM (native)</span>
                <span className="font-mono">{formatXlm(state.xlmBalance)}</span>
              </div>
              <div className="flex items-baseline justify-between">
                <span>
                  USDC (Circle Testnet){!state.policy.allowedTokens.includes(config.usdcSacId) && <span className="ml-1 text-xs text-warning">not allowed by policy</span>}
                </span>
                <span className="font-mono">{formatToken(state.usdcBalance, config.usdcSacId)}</span>
              </div>
              <div className="space-y-1.5">
                <div className="flex justify-between text-sm">
                  <span>Spent today (UTC)</span>
                  <span className="font-mono">
                    {formatXlm(state.spentToday)} / {formatXlm(state.policy.dailyLimit)}
                  </span>
                </div>
                <Progress value={Math.min(usedPct, 100)} aria-label="Daily limit used" />
              </div>
              <p className="text-sm text-muted-foreground">Per-payment threshold: {formatXlm(state.policy.maxPerTx)} ·{" "}
                {state.policy.usdLimit
                  ? `USD limit ${formatUsd(state.policy.usdLimit.maxPerTxUsd)} (Reflector, enforced on-chain)`
                  : state.codeVersion >= 4
                    ? "no USD limit set"
                    : `no USD limit (contract code v${state.codeVersion})`}</p>
            </CardContent>
          </Card>
        </div>
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Account</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <FullAddress value={account.contractId} />
              <p className="text-muted-foreground">Key fingerprint</p>
              <p className="font-mono text-xs">{state.pqFingerprint}</p>
              <PendingApprovals account={account} state={state} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Integration health</CardTitle>
            </CardHeader>
            <CardContent>
              <IntegrationHealth compact />
              <Link href="/app/settings" className="mt-2 inline-block text-sm text-brand underline-offset-2 hover:underline">
                All integrations
              </Link>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
