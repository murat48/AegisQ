"use client";
import { ShieldOff } from "lucide-react";
import Link from "next/link";
import { FullAddress } from "@/components/common/address";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useAegis } from "@/features/app/aegis-context";
import { useCavosBridge } from "@/features/app/cavos-gate";
import { useQuery } from "@/hooks/use-query";
import { classicAccount } from "@/lib/stellar/client";
import { cavosSigner } from "@/lib/wallet/cavos";
import { formatBalances } from "@/lib/domain/assets";
import { UsdcTrustlineButton } from "@/components/tx/usdc-trustline-button";
import { MoveToProtected } from "@/components/tx/move-to-protected";
import { SwapXlmToUsdc } from "@/components/tx/swap-xlm-usdc";

/** The signed-in Cavos account, shown as unprotected, with a transfer into the protected account. */
export function CavosAccount() {
  const cavos = useCavosBridge();
  const { selected, accountState } = useAegis();
  const w = cavos.wallet;
  const bal = useQuery(w ? `classic:${w.address}` : null, () => classicAccount(w!.address), { refreshMs: 30_000 });
  if (!cavos.configured || !cavos.isAuthenticated || !w) return null;

  return (
    <Card data-testid="cavos-account">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ShieldOff className="size-5 text-warning" aria-hidden /> Cavos account (unprotected)
        </CardTitle>
        <CardDescription>
          Its key is in the Cavos vault, not under AegisQ policy. Moving XLM or USDC into the protected account brings it under ML-DSA and the
          on-chain rules.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <FullAddress value={w.address} />
        <p>
          Balance: <span className="font-mono">{bal.data ? (bal.data.exists ? formatBalances(bal.data.xlmBalance ?? 0n, bal.data.usdcBalance) : "not on Testnet yet") : "…"}</span>
        </p>
        {w.status === "ready" && bal.data?.exists && <UsdcTrustlineButton signer={cavosSigner(w)} hasTrustline={bal.data.usdcBalance !== null} onDone={bal.refresh} />}
        {w.status === "ready" && bal.data?.exists && (
          <SwapXlmToUsdc id="cavos-swap" signer={cavosSigner(w)} xlmBalance={bal.data.xlmBalance} hasTrustline={bal.data.usdcBalance !== null} onDone={bal.refresh} />
        )}
        {w.status !== "ready" ? (
          <p className="text-muted-foreground">
            Status: {w.status}. Create and fund it in <Link className="underline" href="/app/settings">Settings</Link>.
          </p>
        ) : selected ? (
          <MoveToProtected
            id="cavos-move"
            label="Move to the protected account"
            signer={cavosSigner(w)}
            contractId={selected.contractId}
            balances={bal.data?.exists ? { xlm: bal.data.xlmBalance, usdc: bal.data.usdcBalance } : undefined}
            allowedTokens={accountState.data?.policy.allowedTokens ?? []}
            busyText="Waiting for the Cavos vault…"
            onDone={() => {
              accountState.refresh();
              bal.refresh();
            }}
          />
        ) : null}
      </CardContent>
    </Card>
  );
}
