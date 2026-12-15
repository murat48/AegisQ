"use client";
import { ShieldCheck, ShieldOff } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { FullAddress } from "@/components/common/address";
import { ErrorCallout, Freshness, LoadingBlock } from "@/components/common/states";
import { UnlockForm } from "@/components/shell/unlock-form";
import { AssetAmountInput, type AssetAmountValue } from "@/components/tx/asset-amount-input";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAegis } from "@/features/app/aegis-context";
import { useQuery } from "@/hooks/use-query";
import { config } from "@/lib/config";
import { checkAddress } from "@/lib/domain/address";
import { formatXlm, parseAmount } from "@/lib/domain/amount";
import { assetOf } from "@/lib/domain/assets";
import { useTokenBalance } from "@/hooks/use-token-balance";
import type { AccountState } from "@/lib/stellar/account";
import { classicAccount } from "@/lib/stellar/client";
import type { ProtectedAccountRef } from "@/lib/store/workspace";
import { TransferHistory } from "./history";
import { CavosAccount } from "./cavos-account";
import { formatBalances, formatToken } from "@/lib/domain/assets";
import { UsdcTrustlineButton } from "@/components/tx/usdc-trustline-button";
import { MoveToProtected } from "@/components/tx/move-to-protected";
import { SwapXlmToUsdc } from "@/components/tx/swap-xlm-usdc";

export function WalletView({ account, state }: { account: ProtectedAccountRef; state: AccountState }) {
  const router = useRouter();
  const { feePayer, vault, accountState } = useAegis();
  const [send, setSend] = useState<{ to: string; amount: AssetAmountValue }>({ to: "", amount: { token: config.xlmSacId, raw: "" } });
  const fp = feePayer();
  const fpQuery = useQuery(fp ? `classic:${fp.publicKey}` : null, () => classicAccount(fp!.publicKey), { refreshMs: 60_000 });
  const toCheck = checkAddress(send.to);
  const amt = parseAmount(send.amount.raw, assetOf(send.amount.token)?.decimals ?? 7);
  const sendBalance = useTokenBalance(state, send.amount.token);

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck className="size-5 text-success" aria-hidden /> Protected account
          </CardTitle>
          <CardDescription>Funds here can only move with an ML-DSA signature and within the on-chain policy.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <FullAddress value={account.contractId} />
          <div className="flex flex-wrap items-baseline gap-3">
            <span className="text-3xl font-semibold tracking-tight">{formatXlm(state.xlmBalance)}</span>
            <span className="font-mono text-xs text-muted-foreground">{state.xlmBalance.toString()} stroops</span>
            <Freshness at={accountState.updatedAt ?? state.fetchedAt} />
          </div>
          <p className="text-lg font-medium" data-testid="usdc-balance">
            {formatToken(state.usdcBalance, config.usdcSacId)}
            {!state.policy.allowedTokens.includes(config.usdcSacId) && <span className="ml-2 text-xs font-normal text-warning">not allowed by policy: cannot be sent until allowed</span>}
          </p>
          <p className="text-sm text-muted-foreground">
            {state.frozen ? "Frozen: outgoing payments are refused." : "Active."} Asset allowlist:{" "}
            {state.policy.allowedTokens.map((t) => (t === config.xlmSacId ? "XLM" : t === config.usdcSacId ? "USDC" : `${t.slice(0, 6)}…`)).join(", ") || "none"}.
          </p>
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card id="send">
          <CardHeader>
            <CardTitle>Send</CardTitle>
            <CardDescription>Every payment goes through the scanner before you can sign it.</CardDescription>
          </CardHeader>
          <CardContent>
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                router.push(
                  `/app/scanner?to=${encodeURIComponent(send.to.trim())}&amount=${encodeURIComponent(send.amount.raw.trim())}&asset=${assetOf(send.amount.token)?.code ?? "XLM"}`,
                );
              }}
            >
              <div className="space-y-1.5">
                <Label htmlFor="send-to">Full destination address</Label>
                <Input id="send-to" className="font-mono" autoComplete="off" spellCheck={false} value={send.to} onChange={(e) => setSend({ ...send, to: e.target.value })} />
                {send.to && !toCheck.ok && <p className="text-xs text-danger">{toCheck.error}</p>}
              </div>
              <AssetAmountInput value={send.amount} onChange={(amount) => setSend({ ...send, amount })} available={sendBalance} allowedTokens={state.policy.allowedTokens} />
              <p className="text-xs text-muted-foreground">Network fee is paid by your Testnet fee key (about 0.003 XLM, measured on Demo A).</p>
              <Button type="submit" disabled={!toCheck.ok || !amt.ok}>
                Continue to scan
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Receive and fund</CardTitle>
            <CardDescription>Send XLM to the contract address above using the XLM contract&apos;s transfer.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <p className="text-muted-foreground">
              Classic payment operations cannot target C… contract addresses. The sender&apos;s wallet must support Soroban token
              transfers to contract addresses. Only assets on the policy allow-list (XLM, and USDC if enabled on Policies) can be spent from it; other assets sent here cannot be moved out.
            </p>
            {!vault.unlocked ? (
              vault.exists ? <UnlockForm compact /> : null
            ) : fp ? (
              <MoveToProtected
                id="fund-amt"
                label={fp.kind === "wallet" ? `Move from ${fp.label}` : "Move from your fee key"}
                signer={fp}
                contractId={account.contractId}
                balances={fpQuery.data?.exists ? { xlm: fpQuery.data.xlmBalance, usdc: fpQuery.data.usdcBalance } : undefined}
                allowedTokens={state.policy.allowedTokens}
                onDone={() => {
                  accountState.refresh();
                  fpQuery.refresh();
                }}
              />
            ) : null}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldOff className="size-5 text-warning" aria-hidden /> Unprotected accounts
          </CardTitle>
          <CardDescription>Not covered by AegisQ policies. They can be spent with a classical key alone.</CardDescription>
        </CardHeader>
        <CardContent>
          {!fp ? (
            <p className="text-sm text-muted-foreground">{vault.unlocked ? "No fee payer: create a Testnet fee key or connect a wallet in Settings." : "Unlock the vault or connect a wallet in Settings."}</p>
          ) : (
            <div className="space-y-2 text-sm">
              <p className="font-medium">{fp.kind === "wallet" ? `Fee payer: ${fp.label}` : "Testnet fee key (Ed25519)"}</p>
              <FullAddress value={fp.publicKey} />
              {fpQuery.error ? (
                <ErrorCallout error={fpQuery.error} onRetry={fpQuery.refresh} />
              ) : !fpQuery.data ? (
                <LoadingBlock lines={1} />
              ) : (
                <>
                  <p>
                    Balance: <span className="font-mono">{fpQuery.data.exists ? formatBalances(fpQuery.data.xlmBalance ?? 0n, fpQuery.data.usdcBalance) : "not funded"}</span>
                  </p>
                  {/* A Cavos fee payer gets the button on its own card below. */}
                  {fpQuery.data.exists && !fp.label.startsWith("Cavos") && <UsdcTrustlineButton signer={fp} hasTrustline={fpQuery.data.usdcBalance !== null} onDone={fpQuery.refresh} />}
                  {fpQuery.data.exists && !fp.label.startsWith("Cavos") && (
                    <SwapXlmToUsdc id="fp-swap" signer={fp} xlmBalance={fpQuery.data.xlmBalance} hasTrustline={fpQuery.data.usdcBalance !== null} onDone={fpQuery.refresh} />
                  )}
                </>
              )}
              <p className="text-xs text-muted-foreground">
                {fp.label.startsWith("Cavos") ? "Cavos embedded wallet (key in the Cavos vault)." : fp.kind === "wallet" ? "External wallet connected through Stellar Wallets Kit." : "No external wallet connected; connect one in Settings."}
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      <CavosAccount />

      <Card>
        <CardHeader>
          <CardTitle>History</CardTitle>
          <CardDescription>XLM transfers of the protected account, read from ledger events.</CardDescription>
        </CardHeader>
        <CardContent>
          <TransferHistory accountId={account.contractId} />
        </CardContent>
      </Card>
    </div>
  );
}
