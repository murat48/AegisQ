"use client";
import { CircleCheck, Circle, X } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useAegis } from "@/features/app/aegis-context";
import { config } from "@/lib/config";
import type { AccountState } from "@/lib/stellar/account";
import { usePersistent } from "@/lib/store/persistent";
import type { ProtectedAccountRef } from "@/lib/store/workspace";
import { cn } from "@/lib/utils";

interface Step {
  id: string;
  title: string;
  text: string;
  href: string;
  cta: string;
  /** Read from the ledger or this browser's log; `null` when only a visit can mark it. */
  done: boolean | null;
}

/**
 * A first-run guide: the shortest path through what AegisQ does, each step
 * ticked from live state where possible. Dismissal is per account and local.
 */
export function GettingStarted({ account, state }: { account: ProtectedAccountRef; state: AccountState }) {
  const { log, seedFor } = useAegis();
  const [hidden, setHidden] = usePersistent<string[]>("aegisq:guide-hidden", []);
  const [visited, setVisited] = usePersistent<string[]>(`aegisq:guide-visited:${account.contractId}`, []);
  if (hidden.includes(account.contractId)) return null;

  const mine = log.filter((l) => l.accountId === account.contractId);
  const hasKey = seedFor(account.contractId) !== null;
  const steps: Step[] = [
    {
      id: "fund",
      title: "Put some Testnet XLM in the account",
      text: "Your protected account starts empty. Fund it from your fee payer (Cavos, wallet or local Testnet key).",
      href: "/app/wallet",
      cta: "Open wallet",
      done: state.xlmBalance > 0n,
    },
    {
      id: "safe",
      title: "Send a normal payment",
      text: "Scan a payment to a clean address, then sign it with your post-quantum ML-DSA key. It goes through.",
      href: `/app/scanner?to=${config.fixtureSafeAddress}&amount=1`,
      cta: "Scan a safe payment",
      done: state.spentToday > 0n ? true : null,
    },
    {
      id: "scam",
      title: "Watch a scam payment get blocked",
      text: "Same flow, a known-malicious address. Your signature is valid, yet the account itself refuses it (#4 RecipientBlocked).",
      href: `/app/scanner?to=${config.fixtureMaliciousAddress}&amount=1`,
      cta: "Try the scam address",
      done: mine.some((l) => l.kind === "preflight_block" || l.kind === "onchain_rejection"),
    },
    {
      id: "policy",
      title: "Set your own limits",
      text: "Per-payment and daily limits, allowed assets, a USD cap. They are written into the contract, so nobody can talk you past them.",
      href: "/app/policies",
      cta: "Edit policy",
      done: state.policy.version > 1 || mine.some((l) => l.kind === "policy_publish"),
    },
    {
      id: "recovery",
      title: "Make sure you can get back in",
      text: "An offline recovery key, behind a timelock, can take over if this device is lost.",
      href: "/app/account-security",
      cta: "Check recovery",
      done: state.codeVersion >= 5 ? state.recovery !== null : null,
    },
  ];
  const isDone = (s: Step) => s.done === true || (s.done === null && visited.includes(s.id));
  const count = steps.filter(isDone).length;
  const markVisited = (id: string) => setVisited((v) => (v.includes(id) ? v : [...v, id]));

  return (
    <Card data-testid="getting-started">
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div>
          <CardTitle>Getting started · {count} of {steps.length}</CardTitle>
          <CardDescription>
            Five steps that show what AegisQ does. Everything runs on Stellar Testnet with free test funds.
            {!hasKey && " This account is watch-only here: unlock the vault that holds its key to sign."}
          </CardDescription>
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="Hide the getting-started guide" onClick={() => setHidden([...hidden, account.contractId])}>
          <X aria-hidden />
        </Button>
      </CardHeader>
      <CardContent>
        <ol className="space-y-3">
          {steps.map((s, i) => {
            const done = isDone(s);
            return (
              <li key={s.id} className="flex items-start gap-3">
                {done ? (
                  <CircleCheck className="mt-0.5 size-5 shrink-0 text-success" aria-hidden />
                ) : (
                  <Circle className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden />
                )}
                <div className="min-w-0 flex-1">
                  <p className={cn("text-sm font-medium", done && "text-muted-foreground")}>
                    {i + 1}. {s.title}
                    <span className="sr-only">{done ? " (done)" : " (to do)"}</span>
                  </p>
                  <p className="text-sm text-muted-foreground">{s.text}</p>
                </div>
                <Link
                  href={s.href}
                  onClick={() => markVisited(s.id)}
                  className="shrink-0 text-sm text-brand underline-offset-2 hover:underline"
                >
                  {s.cta}
                </Link>
              </li>
            );
          })}
        </ol>
        <div className="mt-5 rounded-lg border p-3 text-sm">
          <p className="font-medium">Later, when you need them</p>
          <ul className="mt-1 space-y-1 text-muted-foreground">
            <li>
              <Link href="/app/approvals" className="text-foreground underline-offset-2 hover:underline">Approvals</Link>: large payments wait for other people to approve,
              optionally anonymously with zero-knowledge proofs.
            </li>
            <li>
              <Link href="/app/escrow" className="text-foreground underline-offset-2 hover:underline">Protected payments</Link>: lock USDC in an escrow that pays out only when
              the work is delivered.
            </li>
            <li>
              <Link href="/app/security" className="text-foreground underline-offset-2 hover:underline">Security center</Link>: trusted recipients, address-poisoning checks
              and the emergency freeze.
            </li>
          </ul>
        </div>
      </CardContent>
    </Card>
  );
}
