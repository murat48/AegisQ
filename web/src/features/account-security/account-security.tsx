"use client";
import { CheckCircle2, CircleAlert, KeyRound } from "lucide-react";
import { useState } from "react";
import { FullAddress } from "@/components/common/address";
import { ErrorCallout, Freshness } from "@/components/common/states";
import { SecurityModeBadge } from "@/components/security/security-mode-badge";
import { UnlockForm } from "@/components/shell/unlock-form";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAegis } from "@/features/app/aegis-context";
import { useQuery } from "@/hooks/use-query";
import { readVault, updateVault } from "@/lib/keys/keystore";
import { fingerprint, isValidSeedHex, ML_DSA_VARIANT, publicKeyFromSeed, SIGNATURE_BYTES, signWithSeed, verifyLocally } from "@/lib/keys/mldsa";
import type { AccountState } from "@/lib/stellar/account";
import { networkInfo } from "@/lib/stellar/client";
import { invokeWithMlDsa } from "@/lib/stellar/invoke";
import { removePasskeyOp, setPasskeyOp } from "@/lib/stellar/operations";
import { registerPasskey, webauthnAvailable } from "@/lib/keys/passkey";
import { contractErrors } from "@/lib/domain/policy";
import { TransactionReceipt } from "@/components/tx/transaction-receipt";
import type { SubmittedTx } from "@/lib/stellar/invoke";
import type { ProtectedAccountRef } from "@/lib/store/workspace";
import { formatDelay } from "@/lib/domain/recovery";
import { RecoveryCard } from "./recovery-card";

export function AccountSecurity({ account, state }: { account: ProtectedAccountRef; state: AccountState }) {
  const { vault, seedFor, guardianFor, feePayer, addAccount, accountState } = useAegis();
  const net = useQuery("network", networkInfo);
  const seed = seedFor(account.contractId);
  const localFp = useQuery(seed ? `fp:${account.contractId}` : null, () => fingerprint(publicKeyFromSeed(seed!)));
  const matches = localFp.data !== undefined && localFp.data === state.pqFingerprint;
  const [importSeed, setImportSeed] = useState("");
  const [importErr, setImportErr] = useState<string | null>(null);
  const [selfTest, setSelfTest] = useState<{ ok: boolean; ms: number; bytes: number } | null>(null);
  const guardian = guardianFor(account.contractId);
  const fp = feePayer();

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            Authorization mode <SecurityModeBadge mode={state.securityMode} verified={state.verifiedCode && state.pqKeyBytes === 1952} />
          </CardTitle>
          <CardDescription>
            Verified from the ledger: the contract code hash matches the reviewed build and it holds a {state.pqKeyBytes}-byte ML-DSA-65 public key.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[max-content_1fr]">
            <dt className="text-muted-foreground">Required signature</dt>
            <dd>{ML_DSA_VARIANT} (FIPS 204, context &quot;AegisQ/v1/soroban-auth&quot;) for every payment and every administrative change</dd>
            <dt className="text-muted-foreground">On-chain key fingerprint</dt>
            <dd className="font-mono text-xs">{state.pqFingerprint}</dd>
            <dt className="text-muted-foreground">Key in this browser</dt>
            <dd>
              {!seed ? (
                <span className="text-muted-foreground">Not present (watch-only)</span>
              ) : localFp.data === undefined ? (
                "Checking…"
              ) : matches ? (
                <span className="inline-flex items-center gap-1 text-success">
                  <CheckCircle2 className="size-4" aria-hidden /> Matches the on-chain key
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-danger">
                  <CircleAlert className="size-4" aria-hidden /> Does not match: this browser cannot sign for the account
                </span>
              )}
            </dd>
            <dt className="text-muted-foreground">Contract code</dt>
            <dd className="font-mono text-xs break-all">{state.wasmHash}</dd>
            <dt className="text-muted-foreground">Protocol support</dt>
            <dd>
              {net.data ? `Testnet protocol ${net.data.protocolVersion} (ML-DSA host functions require ≥ 30): ${net.data.protocolVersion >= 30 ? "available" : "unavailable"}` : "Checking…"}
            </dd>
          </dl>
          <div className="mt-3">
            <Freshness at={accountState.updatedAt ?? state.fetchedAt} />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Signers and what each can do</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Signer</TableHead>
                <TableHead>Algorithm</TableHead>
                <TableHead>Can</TableHead>
                <TableHead>Cannot</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow>
                <TableCell className="font-medium">Account key</TableCell>
                <TableCell>ML-DSA-65 (post-quantum)</TableCell>
                <TableCell className="whitespace-normal">Pay within policy, change policy (higher version only), unfreeze, rotate key</TableCell>
                <TableCell className="whitespace-normal">Pay attested malicious recipients or exceed limits</TableCell>
              </TableRow>
              <TableRow>
                <TableCell className="font-medium">Recovery key</TableCell>
                <TableCell>{state.recovery ? "ML-DSA-65 (post-quantum, offline)" : "—"}</TableCell>
                {state.recovery ? (
                  <>
                    <TableCell className="whitespace-normal">Propose a new account key, effective after {formatDelay(state.recovery.delay)} unless cancelled</TableCell>
                    <TableCell className="whitespace-normal">Spend, change policy, or skip the timelock</TableCell>
                  </>
                ) : (
                  <TableCell colSpan={2} className="whitespace-normal text-muted-foreground">
                    {state.codeVersion >= 5 ? "Not configured." : `Not available in contract code v${state.codeVersion}.`}
                  </TableCell>
                )}
              </TableRow>
              <TableRow>
                <TableCell className="font-medium">Guardian</TableCell>
                <TableCell>Ed25519 (classical)</TableCell>
                <TableCell>Freeze</TableCell>
                <TableCell className="whitespace-normal">Spend, unfreeze, change policy or keys</TableCell>
              </TableRow>
              <TableRow>
                <TableCell className="font-medium">Fee key</TableCell>
                <TableCell>Ed25519 (classical)</TableCell>
                <TableCell className="whitespace-normal">Sign the transaction envelope and pay network fees</TableCell>
                <TableCell className="whitespace-normal">Authorize anything on the protected account</TableCell>
              </TableRow>
              <TableRow>
                <TableCell className="font-medium">Passkey</TableCell>
                <TableCell>{state.passkey ? "WebAuthn P-256 (classical)" : "—"}</TableCell>
                {state.passkey ? (
                  <>
                    <TableCell className="whitespace-normal">Second factor: required together with ML-DSA for every authorization</TableCell>
                    <TableCell className="whitespace-normal">Authorize anything on its own</TableCell>
                  </>
                ) : (
                  <TableCell colSpan={2} className="whitespace-normal text-muted-foreground">
                    Not configured (Quantum mode: ML-DSA only).
                  </TableCell>
                )}
              </TableRow>
            </TableBody>
          </Table>
          <div className="mt-4 space-y-2 text-sm">
            {guardian && (
              <div>
                <p className="text-muted-foreground">Guardian address (key in this browser)</p>
                <FullAddress value={guardian.publicKey()} />
              </div>
            )}
            {fp && (
              <div>
                <p className="text-muted-foreground">{fp.kind === "wallet" ? `Fee payer (${fp.label})` : "Fee key address"}</p>
                <FullAddress value={fp.publicKey} />
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      <PasskeyCard account={account} state={state} />

      <RecoveryCard account={account} state={state} />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <KeyRound className="size-4" aria-hidden /> Local key
            </CardTitle>
            <CardDescription>Private key material is never displayed, logged or sent anywhere.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {!vault.exists ? (
              <p className="text-sm text-muted-foreground">No vault in this browser. Create one during onboarding.</p>
            ) : !vault.unlocked ? (
              <UnlockForm />
            ) : seed ? (
              <>
                <Button
                  variant="outline"
                  onClick={() => {
                    const msg = new TextEncoder().encode("AegisQ local signing self-test");
                    const t0 = performance.now();
                    const sig = signWithSeed(seed, msg);
                    const ms = performance.now() - t0;
                    setSelfTest({ ok: verifyLocally(publicKeyFromSeed(seed), msg, sig), ms, bytes: sig.length });
                  }}
                >
                  Run local signing self-test
                </Button>
                {selfTest && (
                  <p className="text-sm" role="status">
                    {selfTest.ok ? "Signature verified locally" : "Local verification failed"} · {selfTest.bytes} bytes (expected {SIGNATURE_BYTES}) · {selfTest.ms.toFixed(1)} ms
                  </p>
                )}
              </>
            ) : (
              <form
                className="space-y-2"
                onSubmit={async (e) => {
                  e.preventDefault();
                  setImportErr(null);
                  const s = importSeed.trim().toLowerCase();
                  if (!isValidSeedHex(s)) return setImportErr("Seed must be 64 hex characters");
                  const f = await fingerprint(publicKeyFromSeed(s));
                  if (f !== state.pqFingerprint) return setImportErr("This seed does not produce the account's on-chain key. Nothing was stored.");
                  await updateVault((d) => ({ ...d, accounts: { ...d.accounts, [account.contractId]: { ...d.accounts[account.contractId], mldsaSeed: s } } }));
                  setImportSeed("");
                  addAccount({ ...account, watchOnly: false });
                }}
              >
                <Label htmlFor="imp">Import this account&apos;s ML-DSA seed (32 bytes, hex)</Label>
                <Input id="imp" type="password" autoComplete="off" className="font-mono" value={importSeed} onChange={(e) => setImportSeed(e.target.value)} />
                <p className="text-xs text-muted-foreground">Checked against the on-chain key before it is stored (encrypted) in the vault.</p>
                {importErr && <p className="text-sm text-danger">{importErr}</p>}
                <Button type="submit" disabled={importSeed.length === 0}>
                  Verify and import
                </Button>
              </form>
            )}
            {vault.unlocked && !readVault().feePayerSecret && (
              <ErrorCallout title="No fee key" error="Payments need a Testnet fee key; create one in onboarding step 2." />
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Recovery and limits</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="list-inside list-disc space-y-1.5 text-sm text-muted-foreground">
              {state.passkey && <li>Hybrid mode: losing either the passkey or the ML-DSA key locks the account. Both are required for every authorization, including removing the passkey.</li>}
              {state.recovery ? (
                <li>Recovery: the offline recovery key can replace the ML-DSA key after a {formatDelay(state.recovery.delay)} timelock; the current key can cancel meanwhile.</li>
              ) : (
                <li>No recovery key: losing the ML-DSA key locks the funds. Keep the encrypted vault backup and passphrase safe{state.codeVersion >= 5 ? ", or add a recovery key above" : ""}.</li>
              )}
              <li>Downgrade protection: there is no classical signer, no upgrade entry point, and policy versions can only increase.</li>
              <li>ML-DSA protects this account&apos;s authorization. Transaction envelopes, the fee key, the guardian and external services remain classical.</li>
              <li>A future ZK proof would be a classical (pairing-based) system and can never replace the ML-DSA signature.</li>
              <li>This is not a claim of end-to-end quantum resistance, and the contracts are not audited.</li>
            </ul>
            {guardian === null && vault.unlocked && (
              <p className="mt-3 text-xs text-muted-foreground">The guardian key for this account is not in this browser.</p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

function PasskeyCard({ account, state }: { account: ProtectedAccountRef; state: AccountState }) {
  const { seedFor, feePayer, addAccount, accountState, addLog } = useAegis();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tx, setTx] = useState<SubmittedTx | null>(null);
  const seed = seedFor(account.contractId);
  const fp = feePayer();
  const canSign = !!seed && !!fp;

  async function run(kind: "add" | "remove") {
    if (!seed || !fp) return;
    setBusy(true);
    setError(null);
    setTx(null);
    try {
      let op;
      if (kind === "add") {
        const pk = await registerPasskey(`AegisQ ${account.label || account.contractId.slice(0, 6)}`);
        op = setPasskeyOp(account.contractId, pk);
      } else {
        op = removePasskeyOp(account.contractId);
      }
      const out = await invokeWithMlDsa({ feePayer: fp, accountId: account.contractId, seedHex: seed, op });
      if (out.kind === "preflight_rejected") {
        const c = out.contractError ? contractErrors[out.contractError] : undefined;
        setError(c ? `${c.name}: ${c.meaning}` : out.error);
        return;
      }
      setTx(out.tx);
      if (out.kind === "confirmed") {
        addLog({ kind: kind === "add" ? "passkey_added" : "passkey_removed", accountId: account.contractId, txHash: out.tx.hash });
        addAccount({ ...account, mode: kind === "add" ? "hybrid" : "quantum" });
      }
      accountState.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Passkey (Hybrid mode)</CardTitle>
        <CardDescription>
          Hybrid mode adds a WebAuthn passkey as a second factor. The account then requires the passkey AND the ML-DSA signature for every
          authorization. The passkey never replaces ML-DSA.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {state.codeVersion < 3 ? (
          <p className="text-muted-foreground">This account runs contract code v{state.codeVersion}, which has no passkey support. Deploy a new account to use Hybrid mode.</p>
        ) : state.passkey ? (
          <>
            <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[max-content_1fr]">
              <dt className="text-muted-foreground">Public key (P-256)</dt>
              <dd className="font-mono text-xs break-all">{toHex(state.passkey.publicKey)}</dd>
              <dt className="text-muted-foreground">Credential id</dt>
              <dd className="font-mono text-xs break-all">{toHex(state.passkey.credentialId)}</dd>
              <dt className="text-muted-foreground">Relying party hash</dt>
              <dd className="font-mono text-xs break-all">{toHex(state.passkey.rpIdHash)}</dd>
            </dl>
            <Button variant="outline" disabled={!canSign || busy} onClick={() => run("remove")}>
              {busy ? "Waiting for passkey and ML-DSA…" : "Remove passkey (back to Quantum)"}
            </Button>
          </>
        ) : (
          <>
            <p className="text-muted-foreground">No passkey on this account.</p>
            <Button disabled={!canSign || busy || !webauthnAvailable()} onClick={() => run("add")}>
              {busy ? "Waiting for passkey…" : "Add passkey (switch to Hybrid)"}
            </Button>
            {!webauthnAvailable() && <p className="text-xs text-muted-foreground">WebAuthn is not available in this browser or context (needs HTTPS or localhost).</p>}
          </>
        )}
        {!canSign && state.codeVersion >= 3 && <p className="text-xs text-muted-foreground">Unlock the vault with this account&apos;s ML-DSA key and a fee payer to change the passkey.</p>}
        {error && <ErrorCallout title="Not changed" error={error} />}
        {tx && <TransactionReceipt tx={tx} />}
      </CardContent>
    </Card>
  );
}
