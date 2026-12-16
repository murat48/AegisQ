"use client";
import { useTheme } from "next-themes";
import { useState } from "react";
import { FullAddress } from "@/components/common/address";
import { ErrorCallout, LoadingBlock } from "@/components/common/states";
import { IntegrationHealth } from "@/components/integration/integration-health";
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
import { useQuery } from "@/hooks/use-query";
import { config } from "@/lib/config";
import { formatXlm } from "@/lib/domain/amount";
import { destroyVault, encryptedBackup } from "@/lib/keys/keystore";
import { networkInfo } from "@/lib/stellar/client";
import { removeKey } from "@/lib/store/persistent";
import { useExperience } from "@/lib/store/workspace";
import { connectWallet, disconnectWallet } from "@/lib/wallet/wallets-kit";
import { WalletBalance } from "@/components/shell/wallet-balance";
import { CavosCard } from "./cavos-card";

export function Settings() {
  const { theme, setTheme } = useTheme();
  const [experience, setExperience] = useExperience();
  const { workspace, vault } = useAegis();
  const net = useQuery("network", networkInfo, { refreshMs: 60_000 });
  const [wipe, setWipe] = useState<null | "workspace" | "vault">(null);
  const [typed, setTyped] = useState("");

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>Network</CardTitle>
          <CardDescription>Stellar Testnet only. Mainnet is not supported.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          {net.error ? (
            <ErrorCallout error={net.error} onRetry={net.refresh} />
          ) : !net.data ? (
            <LoadingBlock />
          ) : (
            <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[max-content_1fr]">
              <dt className="text-muted-foreground">Passphrase</dt>
              <dd>{net.data.passphrase}</dd>
              <dt className="text-muted-foreground">Protocol</dt>
              <dd>{net.data.protocolVersion}</dd>
              <dt className="text-muted-foreground">RPC</dt>
              <dd className="break-all">
                {config.rpcUrl} · {net.data.status} · v{net.data.rpcVersion}
              </dd>
              <dt className="text-muted-foreground">Latest ledger</dt>
              <dd>{net.data.latestLedger.toLocaleString()}</dd>
              <dt className="text-muted-foreground">Event retention from</dt>
              <dd>ledger {net.data.oldestLedger.toLocaleString()}</dd>
            </dl>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Deployment</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <div>
            <p className="text-muted-foreground">Security registry</p>
            <FullAddress value={config.registryId} />
          </div>
          <div>
            <p className="text-muted-foreground">XLM token contract</p>
            <FullAddress value={config.xlmSacId} />
          </div>
          <div>
            <p className="text-muted-foreground">Protected-account code (wasm sha256)</p>
            <p className="font-mono text-xs break-all">{config.accountWasmHash}</p>
          </div>
          <p className="text-muted-foreground">
            Data freshness: account state refreshes every 30 s, ledger events every 60 s, directory lookups are valid for 15 min. Dust threshold:{" "}
            {formatXlm(config.dustThresholdStroops)}.
          </p>
        </CardContent>
      </Card>
      <SessionCard />
      <CavosCard />
      <Card className="lg:col-span-2">
        <CardHeader>
          <CardTitle>Integration status</CardTitle>
          <CardDescription>What actually works in this build. Nothing marked “not integrated” is simulated elsewhere in the app.</CardDescription>
        </CardHeader>
        <CardContent>
          <IntegrationHealth />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Appearance and guidance</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div>
            <Label htmlFor="theme">Theme</Label>
            <select id="theme" className="mt-1 h-9 w-full max-w-xs rounded-lg border border-input bg-background px-2 text-sm" value={theme ?? "dark"} onChange={(e) => setTheme(e.target.value)}>
              <option value="dark">Dark</option>
              <option value="light">Light</option>
            </select>
          </div>
          <div>
            <Label htmlFor="experience">Experience with crypto wallets</Label>
            <select
              id="experience"
              className="mt-1 h-9 w-full max-w-xs rounded-lg border border-input bg-background px-2 text-sm"
              value={experience ?? "new"}
              onChange={(e) => setExperience(e.target.value === "experienced" ? "experienced" : "new")}
            >
              <option value="new">New to blockchain: plain-language help</option>
              <option value="experienced">Experienced: all options and details</option>
            </select>
            <p className="mt-1 text-xs text-muted-foreground">Changes defaults and explanations during setup. Protection is the same either way.</p>
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Local data</CardTitle>
          <CardDescription>Everything AegisQ keeps lives in this browser. There is no server-side copy.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={!vault.exists}
            onClick={() => {
              const b = encryptedBackup();
              if (!b) return;
              const url = URL.createObjectURL(new Blob([b], { type: "application/json" }));
              const a = document.createElement("a");
              a.href = url;
              a.download = "aegisq-vault-backup.json";
              a.click();
              URL.revokeObjectURL(url);
            }}
          >
            Download encrypted vault backup
          </Button>
          <Button variant="outline" onClick={() => setWipe("workspace")}>
            Clear {workspace} workspace data
          </Button>
          <Button variant="destructive" disabled={!vault.exists} onClick={() => setWipe("vault")}>
            Delete key vault
          </Button>
        </CardContent>
      </Card>
      <AlertDialog open={wipe !== null} onOpenChange={(o) => !o && (setWipe(null), setTyped(""))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{wipe === "vault" ? "Delete the key vault?" : `Clear the ${workspace} workspace?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {wipe === "vault"
                ? "Your ML-DSA keys in this browser are deleted. Without a backup, funds in accounts that use them are locked forever. Type DELETE to confirm."
                : "Removes the account list, trusted recipients and off-chain records of this workspace from this browser. Keys and on-chain state are not touched."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {wipe === "vault" && <Input aria-label="Type DELETE to confirm" value={typed} onChange={(e) => setTyped(e.target.value)} />}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={wipe === "vault" && typed !== "DELETE"}
              onClick={() => {
                if (wipe === "vault") destroyVault();
                else ["accounts", "selected", "trusted", "log", "team", "onboarding"].forEach((k) => removeKey(`aegisq:${workspace}:${k}`));
                setWipe(null);
                setTyped("");
              }}
            >
              Confirm
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function SessionCard() {
  const { walletSession, setWalletSession, vault, useCavosFeePayer } = useAegis();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function act(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card className="lg:col-span-2">
      <CardHeader>
        <CardTitle>Session and fee payer</CardTitle>
        <CardDescription>
          The fee payer signs transaction envelopes and pays network fees. It cannot move protected funds: that always needs the account&apos;s ML-DSA
          signature from this browser&apos;s vault.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {walletSession ? (
          <>
            <p>
              External wallet: <span className="font-medium">{walletSession.walletName}</span> (Stellar Wallets Kit, Testnet)
            </p>
            <FullAddress value={walletSession.address} />
            <WalletBalance address={walletSession.address} />
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() =>
                act(async () => {
                  await disconnectWallet();
                  setWalletSession(null);
                })
              }
            >
              Disconnect wallet{vault.exists ? " (use the local fee key)" : ""}
            </Button>
          </>
        ) : (
          <>
            <p className="text-muted-foreground">{useCavosFeePayer ? "Cavos account selected as fee payer (see below)." : "Using the local Testnet fee key from the vault."}</p>
            <Button size="sm" disabled={busy} onClick={() => act(async () => setWalletSession(await connectWallet()))}>
              {busy ? "Waiting for wallet…" : "Connect external wallet"}
            </Button>
          </>
        )}
        {error && <ErrorCallout title="Wallet" error={error} />}
      </CardContent>
    </Card>
  );
}
