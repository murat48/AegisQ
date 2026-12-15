"use client";
import { ShieldPlus } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { ErrorCallout, EmptyState, LoadingBlock } from "@/components/common/states";
import { buttonVariants } from "@/components/ui/button";
import { config } from "@/lib/config";
import type { AccountState } from "@/lib/stellar/account";
import type { ProtectedAccountRef } from "@/lib/store/workspace";
import { useAegis } from "./aegis-context";

/** Renders children only with a selected account whose on-chain state was read. */
export function RequireAccount({ children }: { children: (account: ProtectedAccountRef, state: AccountState) => ReactNode }) {
  const { hydrated, selected, accountState, addAccount } = useAegis();
  if (!hydrated) return <LoadingBlock lines={4} />;
  if (!selected) {
    return (
      <EmptyState
        icon={<ShieldPlus className="size-7" />}
        title="No protected account in this workspace"
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <Link href="/onboarding" className={buttonVariants()}>
              Create a protected account
            </Link>
            <button
              type="button"
              className={buttonVariants({ variant: "outline" })}
              onClick={() =>
                addAccount({ contractId: config.demoAccountId, label: "Recorded demo account", mode: "quantum", watchOnly: true })
              }
            >
              Watch the recorded demo account
            </button>
          </div>
        }
      >
        Funds are only protected when they are held by an AegisQ protected account on Testnet. You can also watch the
        account used in the recorded Demo A/B runs (read-only: its ML-DSA key is not in this browser).
      </EmptyState>
    );
  }
  if (accountState.error && !accountState.data) {
    return <ErrorCallout title="Could not read the protected account from Testnet" error={accountState.error} onRetry={accountState.refresh} />;
  }
  if (!accountState.data) return <LoadingBlock lines={5} />;
  return <>{children(selected, accountState.data)}</>;
}
