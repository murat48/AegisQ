"use client";
import { Operation, Asset } from "@stellar/stellar-sdk";
import { useState } from "react";
import { FullAddress } from "@/components/common/address";
import { CopyButton } from "@/components/common/copy-button";
import { ErrorCallout } from "@/components/common/states";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAegis } from "@/features/app/aegis-context";
import { rememberCavosReturn, useCavosBridge } from "@/features/app/cavos-gate";
import { useQuery } from "@/hooks/use-query";
import { config } from "@/lib/config";
import { submitClassic } from "@/lib/escrow/usdc";
import { classicAccount } from "@/lib/stellar/client";
import { createFundedTestnetKey } from "@/lib/stellar/operations";
import { localSigner } from "@/lib/stellar/signer";
import { formatBalances } from "@/lib/domain/assets";
import { downloadText } from "@/lib/domain/recovery";
import { UsdcTrustlineButton } from "@/components/tx/usdc-trustline-button";
import { cavosSigner } from "@/lib/wallet/cavos";

const statusText = {
  undeployed: "Not created on Testnet yet",
  ready: "Ready: this browser's Cavos vault can sign",
  "needs-device-approval": "Exists, but this browser is not approved to sign",
} as const;

/** Remembers, per Cavos address, that a recovery code was created here (Cavos does not report it). */
const codeKey = (address: string) => `aegisq:cavos-recovery-code:${address}`;
function hasSavedCode(address: string): boolean {
  try {
    return localStorage.getItem(codeKey(address)) === "1";
  } catch {
    return false;
  }
}

/** Cavos embedded wallet: sign-in, Testnet account, and the option to use it as fee payer. */
export function CavosCard({ returnTo, className }: { /** Page to resume after an OAuth sign-in redirect. */ returnTo?: string; className?: string } = {}) {
  const cavos = useCavosBridge();
  const { useCavosFeePayer, setUseCavosFeePayer } = useAegis();
  const w = cavos.wallet;
  const bal = useQuery(w ? `classic:${w.address}` : null, () => classicAccount(w!.address), { refreshMs: 30_000 });
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [newCode, setNewCode] = useState<string | null>(null);
  const [codeInput, setCodeInput] = useState("");
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [, rerender] = useState(0);
  const codeSaved = w ? hasSavedCode(w.address) : false;
  const canRecover = cavos.recoveryProtected || codeSaved;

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
                  <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => setConfirmSignOut(true)}>
                    Sign out
                  </Button>
                </div>
                {confirmSignOut && (
                  <div className="space-y-2 rounded-lg border border-danger/40 p-3" data-testid="cavos-signout-confirm">
                    <p>
                      Signing out removes this browser&apos;s Cavos signing key. After you sign in again, this browser must be authorized
                      {cavos.deviceAuthorization !== "passkey" ? " (signing in does it)" : " with a passkey or a recovery code"} before the account can pay
                      fees.
                    </p>
                    {!canRecover && w.status === "ready" && (
                      <p className="font-medium text-danger">
                        This account has no passkey or recovery code yet. Add one below first, or you lose access to this Cavos account.
                      </p>
                    )}
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        variant="destructive"
                        onClick={() => {
                          setConfirmSignOut(false);
                          setUseCavosFeePayer(false);
                          cavos.logout();
                        }}
                      >
                        Sign out anyway
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => setConfirmSignOut(false)}>
                        Cancel
                      </Button>
                    </div>
                  </div>
                )}
                {w.status === "needs-device-approval" && (
                  <div className="space-y-3 rounded-lg border p-3" data-testid="cavos-authorize">
                    <p className="font-medium">Authorize this browser</p>
                    <p className="text-muted-foreground">
                      The Cavos account exists, but this browser does not hold its signing key (after a sign-out, or on a new device). Until it is
                      authorized it cannot pay fees.
                    </p>
                    {cavos.deviceAuthorization === "enclave-needs-login" ? (
                      <Button size="sm" disabled={!!busy} onClick={() => cavos.openModal()}>
                        Sign in again to authorize
                      </Button>
                    ) : cavos.deviceAuthorization === "enclave" || cavos.hasPasskey ? (
                      <Button
                        size="sm"
                        disabled={!!busy || cavos.authorizingDevice}
                        onClick={() => act("authorize", () => (cavos.hasPasskey ? cavos.approveWithPasskey() : cavos.authorizeDevice()))}
                      >
                        {busy === "authorize" || cavos.authorizingDevice
                          ? "Authorizing…"
                          : cavos.hasPasskey
                            ? "Authorize with your passkey"
                            : "Authorize this browser"}
                      </Button>
                    ) : (
                      <p className="text-muted-foreground">No passkey is registered for this account. Use your recovery code:</p>
                    )}
                    <form
                      className="space-y-1.5"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const code = codeInput.trim();
                        if (code) void act("recover", async () => {
                          await cavos.recoverWithCode(code);
                          setCodeInput("");
                        });
                      }}
                    >
                      <Label htmlFor="cavos-code">Recovery code</Label>
                      <div className="flex gap-2">
                        <Input id="cavos-code" type="password" autoComplete="off" className="font-mono" value={codeInput} onChange={(e) => setCodeInput(e.target.value)} />
                        <Button size="sm" type="submit" variant="outline" disabled={!!busy || codeInput.trim().length === 0}>
                          {busy === "recover" ? "Recovering…" : "Use code"}
                        </Button>
                      </div>
                    </form>
                    <p className="text-xs text-muted-foreground">
                      No passkey or recovery code? This Cavos account cannot sign in this browser. Pay fees with a connected wallet or the local
                      Testnet fee key instead (Settings), or sign in to Cavos with another email. Protected funds are not affected: they only need
                      the ML-DSA key.
                    </p>
                  </div>
                )}
                {w.status === "ready" && (
                  <div className="space-y-2 rounded-lg border p-3" data-testid="cavos-recovery">
                    <p className="font-medium">Access from other browsers</p>
                    <p className="text-muted-foreground">
                      {canRecover
                        ? `Set up: ${[cavos.hasPasskey && "passkey", cavos.deviceAuthorization !== "passkey" && cavos.recoveryProtected && "sign-in recovery", codeSaved && "recovery code"].filter(Boolean).join(", ") || "recovery"}. After a sign-out or on a new device, use it to authorize the browser.`
                        : "Not set up. Without a passkey or recovery code, signing out or switching device locks you out of this Cavos account."}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {cavos.passkeySupported && !cavos.hasPasskey && (
                        <Button size="sm" variant="outline" disabled={!!busy} onClick={() => act("passkey", () => cavos.enrollPasskey())}>
                          {busy === "passkey" ? "Adding…" : "Add a passkey"}
                        </Button>
                      )}
                      {!codeSaved && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={!!busy}
                          onClick={() =>
                            act("code", async () => {
                              const code = await cavos.setupRecoveryCode();
                              setNewCode(code);
                              try {
                                localStorage.setItem(codeKey(w.address), "1");
                              } catch {
                                /* storage unavailable: the prompt shows again next time */
                              }
                              rerender((x) => x + 1);
                            })
                          }
                        >
                          {busy === "code" ? "Creating…" : "Create a recovery code"}
                        </Button>
                      )}
                    </div>
                    {newCode && (
                      <div className="space-y-2 rounded-md bg-muted p-2">
                        <p className="text-xs">Shown once. Store it offline: anyone with it can authorize a browser on this Cavos account.</p>
                        <p className="break-all font-mono">{newCode}</p>
                        <div className="flex flex-wrap gap-2">
                          <CopyButton value={newCode} label="Copy recovery code" />
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => downloadText("aegisq-cavos-recovery-code.txt", `Cavos recovery code for ${w.address}\n${newCode}\n`)}
                          >
                            Download
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setNewCode(null)}>
                            I saved it
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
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
