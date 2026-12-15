"use client";
import { Operation, Asset } from "@stellar/stellar-sdk";
import { useState } from "react";
import { FullAddress } from "@/components/common/address";
import { ErrorCallout } from "@/components/common/states";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useAegis } from "@/features/app/aegis-context";
import { rememberCavosReturn, useCavosBridge } from "@/features/app/cavos-gate";
import { useQuery } from "@/hooks/use-query";
import { config } from "@/lib/config";
import { submitClassic } from "@/lib/escrow/usdc";
import { classicAccount } from "@/lib/stellar/client";
import { createFundedTestnetKey } from "@/lib/stellar/operations";
import { localSigner } from "@/lib/stellar/signer";
import { formatBalances } from "@/lib/domain/assets";
import { UsdcTrustlineButton } from "@/components/tx/usdc-trustline-button";
import { cavosSigner } from "@/lib/wallet/cavos";

const statusText = {
  undeployed: "Not created on Testnet yet",
  ready: "Ready: this browser's Cavos vault can sign",
  "needs-device-approval": "Exists, but this browser is not approved to sign",
} as const;

/** Cavos embedded wallet: sign-in, Testnet account, and the option to use it as fee payer. */
export function CavosCard({ returnTo, className }: { /** Page to resume after an OAuth sign-in redirect. */ returnTo?: string; className?: string } = {}) {
  const cavos = useCavosBridge();
  const { useCavosFeePayer, setUseCavosFeePayer } = useAegis();
  const w = cavos.wallet;
  const bal = useQuery(w ? `classic:${w.address}` : null, () => classicAccount(w!.address), { refreshMs: 30_000 });
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function act(label: string, fn: () => Promise<void>) {
    setBusy(label);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
      bal.refresh();
    }
  }

  const funded = !!bal.data?.exists && (bal.data.xlmBalance ?? 0n) > 10_000_000n;

  return (
    <Card className={className ?? "lg:col-span-2"} data-testid="cavos-card">
      <CardHeader>
        <CardTitle>Cavos embedded wallet</CardTitle>
        <CardDescription>
          Sign in with email or Google; Cavos gives you a classic Stellar Testnet account whose key stays in the Cavos vault. It is{" "}
          <span className="font-medium text-foreground">not protected by AegisQ</span>: it can be spent with that key alone. Use it to pay fees, hold
          escrow roles or fund the protected account.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {!cavos.configured ? (
          <p className="text-muted-foreground">
            Not configured: set <code className="font-mono">NEXT_PUBLIC_CAVOS_APP_ID</code> in <code className="font-mono">web/.env.local</code> and
            restart the server.
          </p>
        ) : !cavos.isAuthenticated ? (
          <>
            <p className="text-muted-foreground">Not signed in. App {config.cavosAppId.slice(0, 6)}…, {config.cavosEnvironment} environment, Stellar Testnet.</p>
            <Button size="sm" disabled={cavos.isLoading} onClick={() => {
                if (returnTo) rememberCavosReturn(returnTo);
                cavos.openModal();
              }}>
              {cavos.isLoading ? "Connecting…" : "Sign in with Cavos"}
            </Button>
          </>
        ) : (
          <>
            <p>
              Signed in{cavos.user?.email ? ` as ${cavos.user.email}` : ""}
              {cavos.user?.provider ? ` (${cavos.user.provider})` : ""}.
            </p>
            {!w ? (
              <p className="text-muted-foreground">Connecting the Stellar wallet…</p>
            ) : (
              <>
                <FullAddress value={w.address} />
                <p data-testid="cavos-status">{statusText[w.status]}</p>
                <p>
                  Balance:{" "}
                  <span className="font-mono">
                    {bal.data ? (bal.data.exists ? formatBalances(bal.data.xlmBalance ?? 0n, bal.data.usdcBalance) : "account not on Testnet") : "…"}
                  </span>
                </p>
                <div className="flex flex-wrap gap-2">
                  {w.status === "undeployed" && (
                    <Button size="sm" variant="outline" disabled={!!busy} onClick={() => act("create", () => w.create())}>
                      {busy === "create" ? "Creating…" : "Create account (sponsored by Cavos)"}
                    </Button>
                  )}
                  {w.status === "ready" && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!!busy}
                      onClick={() =>
                        act("fund", async () => {
                          // Friendbot only creates accounts, so fund a throwaway key and pay from it.
                          const tmp = await createFundedTestnetKey();
                          await submitClassic(localSigner(tmp, "Friendbot relay"), [
                            Operation.payment({ destination: w.address, asset: Asset.native(), amount: "9990" }),
                          ]);
                        })
                      }
                    >
                      {busy === "fund" ? "Funding…" : "Get 9,990 Testnet XLM (Friendbot)"}
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => { setUseCavosFeePayer(false); cavos.logout(); }}>
                    Sign out
                  </Button>
                </div>
                {w.status === "ready" && funded && bal.data && <UsdcTrustlineButton signer={cavosSigner(w)} hasTrustline={bal.data.usdcBalance !== null} onDone={bal.refresh} />}
                <label className="flex items-start gap-2">
                  <input
                    id="cavos-fee-payer"
                    type="checkbox"
                    className="mt-0.5 size-4"
                    checked={useCavosFeePayer}
                    disabled={w.status !== "ready" || !funded}
                    onChange={(e) => setUseCavosFeePayer(e.target.checked)}
                  />
                  <span>
                    Use this Cavos account as the session fee payer
                    <span className="block text-xs text-muted-foreground">
                      It then signs transaction envelopes, pays fees and holds Trustless Work roles for new escrows. For contract calls the Cavos vault
                      shows its own approval window. Protected funds still need the account&apos;s ML-DSA signature.
                      {w.status === "ready" && !funded ? " Fund it with Testnet XLM first." : ""}
                    </span>
                  </span>
                </label>
              </>
            )}
          </>
        )}
        {cavos.authError && <ErrorCallout title="Cavos" error={cavos.authError} />}
        {error && <ErrorCallout title="Cavos" error={error} />}
      </CardContent>
    </Card>
  );
}
