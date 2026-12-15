"use client";
import { KeyRound, LifeBuoy } from "lucide-react";
import { useEffect, useState } from "react";
import { CopyButton } from "@/components/common/copy-button";
import { ErrorCallout } from "@/components/common/states";
import { UnlockForm } from "@/components/shell/unlock-form";
import { TransactionReceipt } from "@/components/tx/transaction-receipt";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAegis } from "@/features/app/aegis-context";
import { useQuery } from "@/hooks/use-query";
import { contractErrors } from "@/lib/domain/policy";
import { DEFAULT_RECOVERY_DELAY, downloadText, formatDelay, RECOVERY_DELAYS, recoveryKeyFile, retryWhileEarly, timeLeft } from "@/lib/domain/recovery";
import { readVault, updateVault } from "@/lib/keys/keystore";
import { fingerprint, generateSeedHex, isValidSeedHex, publicKeyFromSeed, signRecoveryWithSeed } from "@/lib/keys/mldsa";
import type { AccountState } from "@/lib/stellar/account";
import { ChainError, view } from "@/lib/stellar/client";
import { invokeWithMlDsa, type SubmittedTx } from "@/lib/stellar/invoke";
import { beginRecovery, cancelRecoveryOp, finishRecovery, setRecoveryOp } from "@/lib/stellar/operations";
import type { ProtectedAccountRef } from "@/lib/store/workspace";
import { xdr } from "@stellar/stellar-sdk";

const errorText = (e: unknown) => {
  if (e instanceof ChainError && e.contractError && contractErrors[e.contractError]) {
    const c = contractErrors[e.contractError];
    return `${c.name}: ${c.meaning}`;
  }
  return e instanceof Error ? e.message : String(e);
};

/** Ticks every second while `on`, for the timelock countdown. */
function useNow(on: boolean) {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

/**
 * Recovery key (code v5): status, owner actions (replace, remove, cancel) and
 * the recovery flow for someone who lost the account key but holds the
 * offline recovery seed.
 */
export function RecoveryCard({ account, state }: { account: ProtectedAccountRef; state: AccountState }) {
  const { vault, seedFor, feePayer, addAccount, accountState, addLog } = useAegis();
  const [busy, setBusy] = useState<string | null>(null);
  const [finishWait, setFinishWait] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tx, setTx] = useState<SubmittedTx | null>(null);
  const [recoverSeed, setRecoverSeed] = useState("");
  const [newBackup, setNewBackup] = useState<{ seed: string; fp: string } | null>(null);
  const [newDelay, setNewDelay] = useState<number>(state.recovery?.delay ?? DEFAULT_RECOVERY_DELAY);
  const seed = seedFor(account.contractId);
  const fp = feePayer();
  const pending = state.pendingRecovery;
  const now = useNow(!!pending);
  const recovered = vault.unlocked ? readVault().accounts[account.contractId]?.recoveredSeed : undefined;
  const recoveredFp = useQuery(recovered ? `recfp:${account.contractId}:${recovered.slice(0, 8)}` : null, () => fingerprint(publicKeyFromSeed(recovered!)));
  const ownFp = useQuery(seed ? `fp:${account.contractId}` : null, () => fingerprint(publicKeyFromSeed(seed!)));
  const ownerCanSign = !!seed && !!fp && ownFp.data === state.pqFingerprint;

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label);
    setError(null);
    setTx(null);
    try {
      await fn();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
      accountState.refresh();
    }
  }

  async function asOwner(op: xdr.Operation, note: string) {
    if (!seed || !fp) throw new Error("Unlock the vault with this account's ML-DSA key and a fee payer.");
    const out = await invokeWithMlDsa({ feePayer: fp, accountId: account.contractId, seedHex: seed, op });
    if (out.kind === "preflight_rejected") {
      const c = out.contractError ? contractErrors[out.contractError] : undefined;
      throw new Error(c ? `${c.name}: ${c.meaning}` : out.error);
    }
    setTx(out.tx);
    if (out.kind === "confirmed") addLog({ kind: "recovery", accountId: account.contractId, txHash: out.tx.hash, note });
  }

  /** Moves the recovered seed into place once the chain holds its key. */
  async function adoptRecoveredKey() {
    const d = readVault();
    const r = d.accounts[account.contractId]?.recoveredSeed;
    if (!r) return false;
    const onchain = await view<Uint8Array>(account.contractId, "pq_key");
    if ((await fingerprint(publicKeyFromSeed(r))) !== (await fingerprint(new Uint8Array(onchain)))) return false;
    await updateVault((x) => ({
      ...x,
      accounts: { ...x.accounts, [account.contractId]: { ...x.accounts[account.contractId], mldsaSeed: r, recoveredSeed: undefined } },
    }));
    addAccount({ ...account, mode: "quantum", watchOnly: false });
    return true;
  }

  if (state.codeVersion < 5) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <LifeBuoy className="size-4" aria-hidden /> Recovery key
          </CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground">
          This account runs contract code v{state.codeVersion}, which has no recovery key: losing the ML-DSA key locks the funds. Deploy a new
          account (code v5) to get a post-quantum recovery key with a timelock.
        </CardContent>
      </Card>
    );
  }

  const unlockLeft = pending ? timeLeft(pending.unlockAt, now) : null;
  const pendingIsOurs = !!pending && recoveredFp.data === pending.newKeyFingerprint;
  const canAdopt = !pending && !!recovered && recoveredFp.data === state.pqFingerprint;

  return (
    <Card data-testid="recovery-card">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <LifeBuoy className="size-4" aria-hidden /> Recovery key
        </CardTitle>
        <CardDescription>
          An offline ML-DSA-65 key that can replace the account key after a timelock. During the wait the current key can cancel. No classical
          key can start or finish a recovery.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[max-content_1fr]">
          <dt className="text-muted-foreground">Recovery key fingerprint</dt>
          <dd className="font-mono text-xs" data-testid="recovery-fingerprint">
            {state.recovery ? state.recovery.fingerprint : <span className="font-sans text-muted-foreground">Not set</span>}
          </dd>
          {state.recovery && (
            <>
              <dt className="text-muted-foreground">Timelock</dt>
              <dd>{formatDelay(state.recovery.delay)}</dd>
            </>
          )}
          <dt className="text-muted-foreground">Recovery in progress</dt>
          <dd data-testid="recovery-status">
            {!pending ? (
              "None"
            ) : (
              <span className="text-warning">
                New key {pending.newKeyFingerprint} · {unlockLeft ? `unlocks in ${unlockLeft}` : "timelock passed, ready to finish"}
                {pendingIsOurs ? " · new key held in this browser" : ""}
              </span>
            )}
          </dd>
        </dl>

        {pending && (
          <div className="space-y-2 rounded-lg border border-warning/40 p-3">
            <p>
              {ownerCanSign
                ? "If you did not start this, cancel it now: someone holds your recovery key. Then replace the recovery key."
                : "Waiting for the timelock. The current account key can still cancel it."}
            </p>
            <div className="flex flex-wrap gap-2">
              {ownerCanSign && (
                <Button variant="destructive" disabled={busy !== null} onClick={() => run("cancel", () => asOwner(cancelRecoveryOp(account.contractId), "cancelled"))}>
                  {busy === "cancel" ? "Signing with ML-DSA…" : "Cancel recovery"}
                </Button>
              )}
              <Button
                disabled={busy !== null || !!unlockLeft || !fp}
                onClick={() =>
                  run("finish", async () => {
                    // #27: the last closed ledger is still before unlock_at; wait for the next ones.
                    const res = await retryWhileEarly(
                      () => finishRecovery(fp!, account.contractId),
                      (e) => e instanceof ChainError && e.contractError === 27,
                      { onWait: () => setFinishWait(true) },
                    ).finally(() => setFinishWait(false));
                    setTx(res);
                    if (res.status !== "SUCCESS") throw new Error(`Finish failed (tx ${res.hash})`);
                    addLog({ kind: "recovery", accountId: account.contractId, txHash: res.hash, note: "finished, new key installed" });
                    await adoptRecoveredKey();
                  })
                }
              >
                {busy === "finish" ? (finishWait ? "Waiting for the ledger clock…" : "Finishing…") : "Finish recovery"}
              </Button>
            </div>
          </div>
        )}

        {canAdopt && (
          <Button disabled={busy !== null} onClick={() => run("adopt", async () => void (await adoptRecoveredKey()))}>
            Use the recovered key in this browser
          </Button>
        )}

        {state.recovery && !pending && !ownerCanSign && (
          <div className="space-y-2 rounded-lg border p-3">
            <p className="font-medium">Recover this account</p>
            <p className="text-muted-foreground">
              Lost the account key? Enter the offline recovery seed. A new ML-DSA key is created in this browser and proposed on-chain; it takes
              over after {formatDelay(state.recovery.delay)} unless the current key cancels.
            </p>
            {!vault.unlocked ? (
              <UnlockForm compact />
            ) : (
              <form
                className="space-y-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void run("begin", async () => {
                    const rs = recoverSeed.trim().toLowerCase();
                    if (!isValidSeedHex(rs)) throw new Error("The recovery seed is 64 hex characters.");
                    if ((await fingerprint(publicKeyFromSeed(rs))) !== state.recovery!.fingerprint) {
                      throw new Error("This seed is not the account's recovery key. Nothing was sent.");
                    }
                    if (!fp) throw new Error("No fee payer: connect a wallet or create a Testnet fee key.");
                    // Store the new key before anything goes on-chain, so it cannot be lost mid-flow.
                    const newSeed = readVault().accounts[account.contractId]?.recoveredSeed ?? generateSeedHex();
                    await updateVault((x) => ({
                      ...x,
                      accounts: { ...x.accounts, [account.contractId]: { ...x.accounts[account.contractId], recoveredSeed: newSeed } },
                    }));
                    const newKey = publicKeyFromSeed(newSeed);
                    const msg = new Uint8Array(await view<Uint8Array>(account.contractId, "recovery_msg", xdr.ScVal.scvBytes(newKey)));
                    const res = await beginRecovery(fp, account.contractId, newKey, signRecoveryWithSeed(rs, msg));
                    setTx(res);
                    if (res.status !== "SUCCESS") throw new Error(`Recovery start failed (tx ${res.hash})`);
                    addLog({ kind: "recovery", accountId: account.contractId, txHash: res.hash, note: "started" });
                    setRecoverSeed("");
                  });
                }}
              >
                <Label htmlFor="recover-seed">Recovery seed (32 bytes, hex)</Label>
                <Input id="recover-seed" type="password" autoComplete="off" className="font-mono" value={recoverSeed} onChange={(e) => setRecoverSeed(e.target.value)} />
                <p className="text-xs text-muted-foreground">Used only to sign the recovery request in this browser; it is not stored.</p>
                <Button type="submit" disabled={busy !== null || recoverSeed.length === 0 || !fp}>
                  {busy === "begin" ? "Signing with the recovery key…" : "Start recovery"}
                </Button>
              </form>
            )}
          </div>
        )}

        {ownerCanSign && (
          <details className="rounded-lg border p-3">
            <summary className="cursor-pointer font-medium">{state.recovery ? "Replace or remove the recovery key" : "Add a recovery key"}</summary>
            <div className="mt-3 space-y-3">
              <div role="radiogroup" aria-label="Recovery timelock" className="flex flex-wrap gap-2">
                {RECOVERY_DELAYS.map((d) => (
                  <Button key={d.seconds} type="button" size="sm" role="radio" aria-checked={newDelay === d.seconds} variant={newDelay === d.seconds ? "default" : "outline"} onClick={() => setNewDelay(d.seconds)}>
                    {d.label}
                  </Button>
                ))}
              </div>
              <Button
                variant="outline"
                disabled={busy !== null}
                onClick={() =>
                  run("gen", async () => {
                    const s = generateSeedHex();
                    setNewBackup({ seed: s, fp: await fingerprint(publicKeyFromSeed(s)) });
                  })
                }
              >
                <KeyRound aria-hidden /> Generate a new recovery key
              </Button>
              {newBackup && (
                <div className="space-y-2">
                  <p className="text-muted-foreground">Store this seed offline before saving. It is not kept in this browser.</p>
                  <div className="flex items-start gap-2">
                    <code data-testid="new-recovery-seed" className="block flex-1 rounded-md bg-muted p-2 font-mono text-xs break-all">
                      {newBackup.seed}
                    </code>
                    <CopyButton value={newBackup.seed} label="Copy recovery seed" />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" size="sm" onClick={() => downloadText("aegisq-recovery-key.txt", recoveryKeyFile(newBackup.seed, newBackup.fp, newDelay, account.contractId))}>
                      Download
                    </Button>
                    <Button
                      size="sm"
                      disabled={busy !== null}
                      onClick={() =>
                        run("set", async () => {
                          await asOwner(setRecoveryOp(account.contractId, { publicKey: publicKeyFromSeed(newBackup.seed), delay: newDelay }), `key set (${formatDelay(newDelay)})`);
                          setNewBackup(null);
                        })
                      }
                    >
                      {busy === "set" ? "Signing with ML-DSA…" : "Save recovery key on-chain"}
                    </Button>
                  </div>
                </div>
              )}
              {state.recovery && (
                <Button variant="ghost" size="sm" disabled={busy !== null} onClick={() => run("remove", () => asOwner(setRecoveryOp(account.contractId, null), "key removed"))}>
                  Remove the recovery key
                </Button>
              )}
              <p className="text-xs text-muted-foreground">Changing or removing the key also discards any recovery in progress.</p>
            </div>
          </details>
        )}

        {error && <ErrorCallout title="Not changed" error={error} />}
        {tx && <TransactionReceipt tx={tx} />}
      </CardContent>
    </Card>
  );
}
