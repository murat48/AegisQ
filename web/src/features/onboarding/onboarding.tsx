"use client";
import { Keypair } from "@stellar/stellar-sdk";
import { Atom, Briefcase, CheckCircle2, Download, KeyRound, Layers, Lightbulb, Loader2, Sprout, User, Wallet, Wrench } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { FullAddress, TxHashLink } from "@/components/common/address";
import { ErrorCallout } from "@/components/common/states";
import { IntegrationStatusPill } from "@/components/integration/integration-health";
import { SecurityModeBadge } from "@/components/security/security-mode-badge";
import { UnlockForm } from "@/components/shell/unlock-form";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { useAegis } from "@/features/app/aegis-context";
import { useCavosBridge } from "@/features/app/cavos-gate";
import { CavosCard } from "@/features/settings/cavos-card";
import { config } from "@/lib/config";
import { checkAddress } from "@/lib/domain/address";
import { formatXlm, parseAmount } from "@/lib/domain/amount";
import { policyTemplates } from "@/lib/domain/policy";
import { DEFAULT_RECOVERY_DELAY, downloadText, formatDelay, RECOVERY_DELAYS, recoveryKeyFile } from "@/lib/domain/recovery";
import { CopyButton } from "@/components/common/copy-button";
import { createVault, encryptedBackup, MIN_PASSPHRASE, readVault, updateVault } from "@/lib/keys/keystore";
import { fingerprint, generateSeedHex, isValidSeedHex, publicKeyFromSeed } from "@/lib/keys/mldsa";
import { readAccount } from "@/lib/stellar/account";
import { classicAccount } from "@/lib/stellar/client";
import { createFundedTestnetKey, fundProtectedAccount, predictAndDeploy } from "@/lib/stellar/operations";
import type { SubmittedTx } from "@/lib/stellar/invoke";
import { connectWallet, disconnectWallet } from "@/lib/wallet/wallets-kit";
import { registerPasskey, webauthnAvailable } from "@/lib/keys/passkey";
import { WalletBalance } from "@/components/shell/wallet-balance";
import { useExperience, useOnboarding, type WorkspaceId } from "@/lib/store/workspace";
import { cn } from "@/lib/utils";

interface OnboardingProgress {
  step: number;
  template: "personal" | "business";
  /** Who pays fees and signs envelopes; kept across the Cavos sign-in redirect. */
  session?: "local" | "wallet" | "cavos";
  keyFingerprint?: string;
  ack: boolean;
  contractId?: string;
  deployTx?: string;
  verified?: boolean;
  fundTx?: string;
  mode?: "quantum" | "hybrid";
  /** Public passkey data (hex); the private key stays in the authenticator. */
  passkey?: { credentialId: string; publicKey: string; rpIdHash: string; rpId: string };
  /** "key": deploy with an offline ML-DSA recovery key; "none": no recovery path. */
  recoveryChoice?: "key" | "none";
  recoveryFingerprint?: string;
  recoveryDelay?: number;
  /** The user confirmed the recovery seed is stored offline. */
  recoverySaved?: boolean;
  /** A newcomer chose to see every setting (the full 8-step flow). */
  custom?: boolean;
}

const hexOf = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const bytesOf = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));

const INITIAL: OnboardingProgress = { step: 1, template: "personal", ack: false };
const STEPS = ["Workspace", "Session", "Security mode", "ML-DSA key", "Policy", "Recovery", "Deploy & verify", "Fund"];
/** Newcomers: the same account in four steps. Step 3 creates the keys and deploys with the recommended settings; funding is step 8. */
const QUICK_STEPS: { label: string; step: number }[] = [
  { label: "Start", step: 1 },
  { label: "Sign in", step: 2 },
  { label: "Create account", step: 3 },
  { label: "Fund", step: 8 },
];

function StepCard({ title, description, children }: { title: string; description?: ReactNode; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent className="space-y-4">{children}</CardContent>
    </Card>
  );
}

function Choice({ selected, disabled, onSelect, icon, title, children, badge }: { selected: boolean; disabled?: boolean; onSelect?: () => void; icon: ReactNode; title: string; children: ReactNode; badge?: ReactNode }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-disabled={disabled}
      disabled={disabled}
      onClick={onSelect}
      className={cn(
        "flex w-full flex-col gap-1 rounded-xl border p-4 text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
        selected ? "border-brand bg-brand/5" : "hover:bg-muted",
        disabled && "cursor-not-allowed opacity-60 hover:bg-transparent",
      )}
    >
      <span className="flex flex-wrap items-center gap-2 font-medium">
        {icon} {title} {badge}
      </span>
      <span className="text-sm text-muted-foreground">{children}</span>
    </button>
  );
}

/** Plain-language help shown only to people who said they are new to crypto wallets. */
function NewcomerTip({ show, children }: { show: boolean; children: ReactNode }) {
  if (!show) return null;
  return (
    <div className="flex gap-3 rounded-lg border border-brand/30 bg-brand/5 p-3 text-sm" data-testid="newcomer-tip">
      <Lightbulb className="mt-0.5 size-4 shrink-0 text-brand" aria-hidden />
      <div className="space-y-1">
        <p className="font-medium">In plain words</p>
        <div className="text-muted-foreground">{children}</div>
      </div>
    </div>
  );
}

const recommended = <span className="rounded-md border border-brand/40 px-1.5 py-0.5 text-[0.7rem] font-medium text-brand">Recommended for you</span>;

export function Onboarding() {
  const { workspace, setWorkspace, vault, addAccount, hydrated, walletSession, setWalletSession, feePayer, setUseCavosFeePayer } = useAegis();
  const cavos = useCavosBridge();
  const router = useRouter();
  const [p, setP] = useOnboarding<OnboardingProgress>(workspace, INITIAL);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pass, setPass] = useState({ a: "", b: "" });
  const [importSeed, setImportSeed] = useState("");
  const [fundRaw, setFundRaw] = useState("100");
  const [fundReceipt, setFundReceipt] = useState<SubmittedTx | null>(null);
  const [existingId, setExistingId] = useState("");
  const [experience, setExperience] = useExperience();
  const isNew = experience === "new";
  const [moreSessions, setMoreSessions] = useState(false);
  // Quick flow: the recovery file must be downloaded before it can be confirmed as saved.
  const [recoveryDownloaded, setRecoveryDownloaded] = useState(false);

  const update = (patch: Partial<OnboardingProgress>) => setP((prev) => ({ ...prev, ...patch }));
  const go = (step: number) => update({ step });
  /** A locked vault must not trap the user on a step: unlock, or go back. */
  const lockedStep = (back: number) => (
    <div className="max-w-md space-y-3">
      <UnlockForm />
      <Button variant="outline" onClick={() => go(back)}>
        Back
      </Button>
    </div>
  );
  // Newcomers and personal accounts default to Cavos (social sign-in, no wallet to install) when it is configured.
  const sessionKind =
    p.session ?? (walletSession ? "wallet" : (isNew || workspace === "personal") && cavos.configured ? "cavos" : "local");
  // Newcomers see the wallet option only on request (or when one is already chosen).
  const showWallet = !isNew || moreSessions || sessionKind === "wallet";
  const setSessionKind = (session: "local" | "wallet" | "cavos") => {
    // The Cavos fee payer takes precedence in feePayer(); only keep it on when Cavos is the choice.
    if (session !== "cavos") setUseCavosFeePayer(false);
    update({ session });
  };
  const cavosReady = cavos.isAuthenticated && cavos.wallet?.status === "ready";
  /**
   * Start the next account from a clean slate. Keeps only preferences
   * (template, mode, recovery choice and delay); everything tied to the
   * previous account (address, keys' fingerprints, passkey, receipts) goes.
   */
  const startNew = () =>
    setP((prev) => ({ ...INITIAL, template: prev.template, session: prev.session, mode: prev.mode, recoveryChoice: prev.recoveryChoice, recoveryDelay: prev.recoveryDelay }));

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  // Progress left over from a finished account (older builds reset only the
  // step): without this, step 7 shows the old account as verified and never
  // offers a new deployment.
  useEffect(() => {
    if (hydrated && p.verified && p.step <= 2) startNew();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated, p.verified, p.step]);

  if (!hydrated) return null;
  const tpl = policyTemplates.find((t) => t.id === p.template)!;
  const v = vault.unlocked ? readVault() : null;
  const mode = p.mode ?? "quantum";
  const passkeysOk = webauthnAvailable();
  const recoveryChoice = p.recoveryChoice ?? "key";
  const recoveryDelay = p.recoveryDelay ?? DEFAULT_RECOVERY_DELAY;
  const recoverySeed = v?.pendingRecoverySeed;
  const recoveryReady = recoveryChoice === "none" || (!!p.recoveryFingerprint && !!recoverySeed && !!p.recoverySaved);
  // Newcomers get four steps (steps 4-7 run as one screen at step 3), unless they asked to customize.
  const quick = isNew && !p.custom && (p.step <= 3 || p.step === 8);
  const labels = quick ? QUICK_STEPS.map((q) => q.label) : STEPS;
  const position = quick ? Math.max(1, QUICK_STEPS.findIndex((q) => q.step >= p.step) + 1) : p.step;

  const addExisting = (
    <details className="text-sm">
      <summary className="cursor-pointer text-muted-foreground">Add an existing protected account by contract ID</summary>
      <div className="mt-2 flex max-w-xl flex-col gap-2 sm:flex-row">
        <Input className="font-mono" placeholder="C…" value={existingId} onChange={(e) => setExistingId(e.target.value)} />
        <Button
          variant="outline"
          disabled={busy !== null || !checkAddress(existingId).ok}
          onClick={() =>
            run("existing", async () => {
              const st = await readAccount(existingId.trim());
              const d = readVault();
              const local = d.accounts[st.contractId]?.mldsaSeed;
              const matches = local ? (await fingerprint(publicKeyFromSeed(local))) === st.pqFingerprint : false;
              addAccount({ contractId: st.contractId, label: `Account ${st.contractId.slice(0, 4)}…${st.contractId.slice(-4)}`, mode: st.securityMode, watchOnly: !matches });
              router.push(matches ? "/app" : "/app/account-security");
            })
          }
        >
          Verify and add
        </Button>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">Accounts whose key is not in this browser are added as watch-only. Lost the key? Add the account, then use its recovery key on the Account security page.</p>
    </details>
  );

  return (
    <div className="space-y-6">
      <div>
        <div className="mb-2 flex justify-between text-xs text-muted-foreground">
          <span>
            Step {position} of {labels.length}: {labels[position - 1]}
          </span>
          <span className="capitalize">{workspace} workspace · progress saved in this browser</span>
        </div>
        <Progress value={(position / labels.length) * 100} aria-label="Onboarding progress" />
        <ol className="mt-3 hidden flex-wrap gap-x-4 gap-y-1 text-xs md:flex">
          {labels.map((s, i) => (
            <li key={s} className={i + 1 === position ? "font-medium text-foreground" : i + 1 < position ? "text-success" : "text-muted-foreground"}>
              {i + 1 < position && <CheckCircle2 className="mr-1 inline size-3" aria-hidden />}
              {s}
            </li>
          ))}
        </ol>
      </div>

      {error && <ErrorCallout title="That step did not complete" error={error} />}

      {isNew && p.custom && !p.contractId && p.step >= 3 && p.step <= 7 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-dashed px-3 py-2 text-sm" data-testid="custom-banner">
          <span className="text-muted-foreground">You are seeing every setting.</span>
          <Button variant="link" className="h-auto p-0" onClick={backToQuick}>
            Back to the quick setup
          </Button>
        </div>
      )}

      {p.step === 1 && (
        <StepCard title="Before we start" description="Two quick questions. You can change both later in Settings.">
          <div className="space-y-2">
            <p className="text-sm font-medium">How familiar are you with crypto wallets?</p>
            <div role="radiogroup" aria-label="Experience" className="grid gap-3 sm:grid-cols-2">
              <Choice selected={experience === "new"} onSelect={() => setExperience("new")} icon={<Sprout className="size-4" aria-hidden />} title="I'm new to blockchain">
                Sign in with Google or email, sensible defaults, and every step explained in plain words.
              </Choice>
              <Choice
                selected={experience === "experienced"}
                onSelect={() => setExperience("experienced")}
                icon={<Wrench className="size-4" aria-hidden />}
                title="I've used crypto wallets before"
              >
                Connect Freighter, xBull or another Stellar wallet, and see every option and technical detail.
              </Choice>
            </div>
            <p className="text-xs text-muted-foreground">This changes defaults and explanations only. Every account gets the same protection.</p>
          </div>
          <p className="text-sm font-medium">What is the account for?</p>
          <div role="radiogroup" aria-label="Workspace" className="grid gap-3 sm:grid-cols-2">
            {(
              [
                ["personal", User, "Personal", "Protect your own payments."],
                ["business", Briefcase, "Business", "Team payments: approvers, anonymous ZK approver groups and USDC escrow."],
              ] as const
            ).map(([id, Icon, title, text]) => (
              <Choice key={id} selected={workspace === id} onSelect={() => setWorkspace(id as WorkspaceId)} icon={<Icon className="size-4" aria-hidden />} title={title}>
                {text}
              </Choice>
            ))}
          </div>
          <p className="text-sm text-muted-foreground">
            {isNew
              ? "Not sure? Choose Personal. Business adds team approvals and protected payments for suppliers."
              : "Each workspace keeps its own accounts, trusted recipients and history in this browser. Family, DAO and AI Agent are templates only for now; they reuse the same policy engine."}
          </p>
          <Button onClick={() => go(2)} disabled={!experience}>
            Continue
          </Button>
          {!experience && <p className="text-xs text-muted-foreground">Answer the first question to continue.</p>}
        </StepCard>
      )}

      {p.step === 2 && (
        <StepCard
          title="Start a session"
          description="Signing in identifies you and pays network fees. It does not authorize spending: only the account's ML-DSA key can do that."
        >
          <NewcomerTip show={isNew}>
            AegisQ creates a protected account for you on Stellar&apos;s test network (Testnet). Testnet coins are free and worth nothing, so nothing
            here can cost real money. Signing in only gives you a small wallet that pays network fees. Then you choose a passphrase: it locks the
            account&apos;s secret key inside this browser. Write it down; nobody can reset it.
          </NewcomerTip>
          <div role="radiogroup" aria-label="Session type" className={cn("grid gap-3", showWallet ? "md:grid-cols-3" : "md:grid-cols-2")}>
            <Choice
              selected={sessionKind === "cavos"}
              disabled={!cavos.configured}
              onSelect={() => setSessionKind("cavos")}
              icon={<User className="size-4" aria-hidden />}
              title="Cavos"
              badge={cavos.configured ? (isNew ? recommended : undefined) : <IntegrationStatusPill status="not_integrated" />}
            >
              {cavos.configured
                ? "Sign in with Google or email and Cavos creates a Stellar wallet for you. It pays fees and can hold escrow roles."
                : "Not configured on this server (NEXT_PUBLIC_CAVOS_APP_ID)."}
            </Choice>
            {showWallet && (
              <Choice selected={sessionKind === "wallet"} onSelect={() => setSessionKind("wallet")} icon={<Wallet className="size-4" aria-hidden />} title="External wallet">
                Stellar Wallets Kit: Varial (Freighter), xBull, Lobstr, Albedo and others. Your wallet pays fees.
              </Choice>
            )}
            <Choice selected={sessionKind === "local"} onSelect={() => setSessionKind("local")} icon={<KeyRound className="size-4" aria-hidden />} title="Local Testnet session">
              {isNew
                ? "No sign-in at all: a free test wallet is created in this browser and only pays fees."
                : "A Friendbot-funded Testnet key in this browser that only pays fees."}
            </Choice>
          </div>
          {!showWallet && (
            <button type="button" className="text-sm text-muted-foreground underline underline-offset-4" onClick={() => setMoreSessions(true)}>
              I already have a Stellar wallet (Freighter, xBull, Lobstr…)
            </button>
          )}
          <p className="text-sm text-muted-foreground">
            Either way, an encrypted key vault in this browser holds the ML-DSA key. The session key or wallet signs transaction envelopes and pays
            fees; it cannot move protected funds.
          </p>

          {sessionKind === "cavos" && (
            <div className="max-w-2xl space-y-2">
              <CavosCard returnTo="/onboarding" className="shadow-none" />
              <p className="text-xs text-muted-foreground">
                Google sign-in leaves this page and comes back here. Then create the Cavos account, get Testnet XLM, and continue.
              </p>
            </div>
          )}

          {sessionKind === "wallet" && (
            <div className="max-w-xl space-y-3 rounded-lg border p-4">
              {walletSession ? (
                <>
                  <p className="text-sm text-muted-foreground">
                    Connected: {walletSession.walletName} (Testnet)
                  </p>
                  <FullAddress value={walletSession.address} />
                  <WalletBalance address={walletSession.address} />
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy !== null}
                    onClick={() =>
                      run("wallet-off", async () => {
                        await disconnectWallet();
                        setWalletSession(null);
                      })
                    }
                  >
                    Disconnect wallet
                  </Button>
                </>
              ) : (
                <Button
                  disabled={busy !== null}
                  onClick={() =>
                    run("wallet", async () => {
                      setWalletSession(await connectWallet());
                    })
                  }
                >
                  <Wallet aria-hidden /> {busy === "wallet" ? "Waiting for wallet…" : "Connect wallet"}
                </Button>
              )}
            </div>
          )}

          {!vault.exists ? (
            <form
              className="max-w-md space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                void run("vault", async () => {
                  if (pass.a !== pass.b) throw new Error("Passphrases do not match");
                  await createVault(pass.a);
                  if (sessionKind === "local") {
                    const kp = await createFundedTestnetKey();
                    await updateVault((d) => ({ ...d, feePayerSecret: kp.secret() }));
                  }
                  setPass({ a: "", b: "" });
                });
              }}
            >
              <div className="space-y-1.5">
                <Label htmlFor="pa">Vault passphrase (min. {MIN_PASSPHRASE} characters)</Label>
                <Input id="pa" type="password" autoComplete="new-password" value={pass.a} onChange={(e) => setPass({ ...pass, a: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pb">Repeat passphrase</Label>
                <Input id="pb" type="password" autoComplete="new-password" value={pass.b} onChange={(e) => setPass({ ...pass, b: e.target.value })} />
              </div>
              <p className="text-xs text-muted-foreground">There is no reset. If you forget it, keys in this browser cannot be recovered.</p>
              <div className="flex gap-2">
                <Button type="button" variant="outline" onClick={() => go(1)}>
                  Back
                </Button>
                <Button type="submit" disabled={busy !== null || pass.a.length < MIN_PASSPHRASE}>
                  {busy === "vault" ? (sessionKind === "local" ? "Creating vault and funding Testnet fee key…" : "Creating vault…") : "Create vault"}
                </Button>
              </div>
            </form>
          ) : !vault.unlocked ? (
            lockedStep(1)
          ) : (
            <div className="space-y-3">
              <p className="flex items-center gap-2 text-sm text-success">
                <CheckCircle2 className="size-4" aria-hidden /> Vault unlocked
              </p>
              {sessionKind === "local" &&
                (v?.feePayerSecret ? (
                  <div className="text-sm">
                    <p className="text-muted-foreground">Fee payer (Testnet, unprotected, fees only):</p>
                    <FullAddress value={Keypair.fromSecret(v.feePayerSecret).publicKey()} />
                  </div>
                ) : (
                  <Button
                    variant="outline"
                    onClick={() =>
                      run("fee", async () => {
                        const kp = await createFundedTestnetKey();
                        await updateVault((d) => ({ ...d, feePayerSecret: kp.secret() }));
                      })
                    }
                    disabled={busy !== null}
                  >
                    {busy === "fee" ? "Funding…" : "Create Testnet fee key"}
                  </Button>
                ))}
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => go(1)}>
                  Back
                </Button>
                <Button
                  disabled={busy !== null || (sessionKind === "wallet" ? !walletSession : sessionKind === "cavos" ? !cavosReady : !v?.feePayerSecret)}
                  onClick={() =>
                    sessionKind !== "cavos"
                      ? go(3)
                      : run("cavos-continue", async () => {
                          const w = cavos.wallet;
                          if (!w || w.status !== "ready") throw new Error("The Cavos account is not ready to sign yet.");
                          const bal = await classicAccount(w.address);
                          if (!bal.exists || (bal.xlmBalance ?? 0n) < 20_000_000n) {
                            throw new Error("The Cavos account needs Testnet XLM for fees: use “Get 9,990 Testnet XLM” above.");
                          }
                          setUseCavosFeePayer(true);
                          go(3);
                        })
                  }
                >
                  Continue
                </Button>
              </div>
              {addExisting}
            </div>
          )}
        </StepCard>
      )}

      {p.step === 3 && quick && quickCreate()}

      {p.step === 3 && !quick && (
        <StepCard title="Security mode" description="This decides which signatures the account will require for every payment and every administrative change.">
          <NewcomerTip show={isNew}>
            Choose <strong>Quantum</strong> if you are unsure. Your account then only accepts a new kind of signature (ML-DSA) that quantum computers
            are not expected to break. Hybrid also asks for your fingerprint or face (a passkey) for every payment.
          </NewcomerTip>
          <div role="radiogroup" aria-label="Security mode" className="grid gap-3 md:grid-cols-3">
            <Choice selected={false} disabled icon={<KeyRound className="size-4" aria-hidden />} title="Standard" badge={<span className="rounded-md border px-1.5 py-0.5 text-[0.7rem] font-medium text-muted-foreground">Off by design</span>}>
              Passkey only. Not offered: a passkey alone is a classical signature, so the account would lose its quantum protection. Want a passkey?
              Choose Hybrid.
            </Choice>
            <Choice selected={mode === "quantum"} onSelect={() => update({ mode: "quantum" })} icon={<Atom className="size-4 text-quantum" aria-hidden />} title="Quantum" badge={isNew ? recommended : undefined}>
              ML-DSA-65 signature required, verified natively on-chain (Protocol 30). There is no classical signer that can spend or change policy.
            </Choice>
            <Choice
              selected={mode === "hybrid"}
              disabled={!passkeysOk}
              onSelect={() => update({ mode: "hybrid" })}
              icon={<Layers className="size-4" aria-hidden />}
              title="Hybrid"
            >
              Passkey AND ML-DSA over the same intent, both verified on-chain. {passkeysOk ? "Losing either factor locks the account." : "Passkeys are not available in this browser."}
            </Choice>
          </div>
          <Alert>
            <AlertTitle>What is and is not protected</AlertTitle>
            <AlertDescription>
              Only funds held by the protected account are covered. Your fee key, Cavos or external wallet balances are not protected by
              AegisQ policies. ML-DSA protects the account&apos;s authorization path; the transaction envelope is still signed with a
              classical Ed25519 fee key, which cannot move protected funds.
            </AlertDescription>
          </Alert>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => go(2)}>
              Back
            </Button>
            <Button onClick={() => go(4)}>Continue with {mode === "hybrid" ? "Hybrid" : "Quantum"}</Button>
          </div>
        </StepCard>
      )}

      {p.step === 4 && (
        <StepCard title="Create your ML-DSA-65 key" description="Generated and stored encrypted in this browser. The private key is never displayed or sent anywhere.">
          {!vault.unlocked ? (
            lockedStep(3)
          ) : (
            <>
              <NewcomerTip show={isNew}>
                This creates your account&apos;s secret key. It is stored encrypted in this browser and never shown. The &quot;fingerprint&quot; is a
                short label of the public half; it is safe to share and helps you recognise your key later.
              </NewcomerTip>
              {p.keyFingerprint && v?.pendingSeed ? (
                <div className="rounded-lg border p-3 text-sm">
                  <p className="text-muted-foreground">Public-key fingerprint (SHA-256, first 16 bytes)</p>
                  <p className="font-mono">{p.keyFingerprint}</p>
                </div>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <Button
                  onClick={() =>
                    run("keygen", async () => {
                      const seed = generateSeedHex();
                      const guardian = await createFundedTestnetKey();
                      await updateVault((d) => ({ ...d, pendingSeed: seed, pendingGuardianSecret: guardian.secret() }));
                      update({ keyFingerprint: await fingerprint(publicKeyFromSeed(seed)) });
                    })
                  }
                  disabled={busy !== null}
                >
                  {busy === "keygen" ? <Loader2 className="animate-spin" aria-hidden /> : <KeyRound aria-hidden />}
                  {p.keyFingerprint ? "Generate a different key" : "Generate key"}
                </Button>
              </div>
              <details className="text-sm">
                <summary className="cursor-pointer text-muted-foreground">Import an existing 32-byte seed instead</summary>
                <div className="mt-2 flex max-w-xl gap-2">
                  <Input type="password" placeholder="64 hex characters" autoComplete="off" value={importSeed} onChange={(e) => setImportSeed(e.target.value)} className="font-mono" />
                  <Button
                    variant="outline"
                    disabled={!isValidSeedHex(importSeed) || busy !== null}
                    onClick={() =>
                      run("import", async () => {
                        const seed = importSeed.trim().toLowerCase();
                        const guardian = await createFundedTestnetKey();
                        await updateVault((d) => ({ ...d, pendingSeed: seed, pendingGuardianSecret: guardian.secret() }));
                        update({ keyFingerprint: await fingerprint(publicKeyFromSeed(seed)) });
                        setImportSeed("");
                      })
                    }
                  >
                    Import
                  </Button>
                </div>
              </details>
              <p className="text-xs text-muted-foreground">
                A separate guardian key is also created. It can freeze the account in an emergency but can never spend or unfreeze.
              </p>
              {mode === "hybrid" && (
                <div className="space-y-2 rounded-lg border p-3 text-sm">
                  <p className="font-medium">Passkey (second factor)</p>
                  {p.passkey ? (
                    <p className="text-success">
                      <CheckCircle2 className="mr-1 inline size-4" aria-hidden />
                      Passkey created for {p.passkey.rpId} · public key {p.passkey.publicKey.slice(2, 18)}…
                    </p>
                  ) : (
                    <p className="text-muted-foreground">Created on your device (Touch ID, Windows Hello, security key). Only its public key goes on-chain.</p>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy !== null}
                    onClick={() =>
                      run("passkey", async () => {
                        const pk = await registerPasskey(`AegisQ ${workspace} account`);
                        update({ passkey: { credentialId: hexOf(pk.credentialId), publicKey: hexOf(pk.publicKey), rpIdHash: hexOf(pk.rpIdHash), rpId: pk.rpId } });
                      })
                    }
                  >
                    {busy === "passkey" ? "Waiting for passkey…" : p.passkey ? "Create a different passkey" : "Create passkey"}
                  </Button>
                </div>
              )}
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => go(3)}>
                  Back
                </Button>
                <Button onClick={() => go(5)} disabled={!p.keyFingerprint || !v?.pendingSeed || (mode === "hybrid" && !p.passkey)}>
                  Continue
                </Button>
              </div>
            </>
          )}
        </StepCard>
      )}

      {p.step === 5 && (
        <StepCard title="Policy template" description="Written into the contract at deployment. Later changes need an ML-DSA signature and a higher version.">
          <NewcomerTip show={isNew}>
            These rules are written into the account itself. If someone tricks you, or steals the fee wallet, any payment that breaks them is refused by
            the network, not just by this app.
          </NewcomerTip>
          <div role="radiogroup" aria-label="Policy template" className="grid gap-3 sm:grid-cols-2">
            {policyTemplates.map((t) => (
              <Choice key={t.id} selected={p.template === t.id} onSelect={() => update({ template: t.id })} icon={t.id === "personal" ? <User className="size-4" aria-hidden /> : <Briefcase className="size-4" aria-hidden />} title={t.name}>
                {t.description}
              </Choice>
            ))}
          </div>
          <ul className="list-inside list-disc text-sm text-muted-foreground">
            <li>Always on: recipients with a live HIGH/CRITICAL registry attestation are refused.</li>
            <li>Above {formatXlm(tpl.maxPerTx)} per payment: refused until you add approvers on the Policies page; then it needs their approvals.</li>
            <li>More than {formatXlm(tpl.dailyLimit)} per UTC day: rejected.</li>
            <li>Only XLM; approve, other tokens and arbitrary contract calls are refused.</li>
          </ul>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => go(4)}>
              Back
            </Button>
            <Button onClick={() => go(6)}>Continue</Button>
          </div>
        </StepCard>
      )}

      {p.step === 6 && (
        <StepCard
          title="Recovery key (post-quantum backup)"
          description="A second ML-DSA-65 key that you keep offline. It can replace the account key, but only after a timelock during which your current key can cancel."
        >
          {!vault.unlocked ? (
            lockedStep(5)
          ) : (
            <>
              <NewcomerTip show={isNew}>
                Think of a spare house key kept in a safe. Download the file and keep it outside this browser (a USB stick or a password manager). If
                this browser is lost, the spare key can take over the account after a waiting period, and your normal key can stop it during that wait.
              </NewcomerTip>
              <div role="radiogroup" aria-label="Recovery" className="grid gap-3 sm:grid-cols-2">
                <Choice selected={recoveryChoice === "key"} onSelect={() => update({ recoveryChoice: "key" })} icon={<KeyRound className="size-4" aria-hidden />} title="Create a recovery key" badge={isNew ? recommended : undefined}>
                  Recommended. Losing this browser no longer loses the funds. No classical key is involved.
                </Choice>
                <Choice selected={recoveryChoice === "none"} onSelect={() => update({ recoveryChoice: "none" })} icon={<Atom className="size-4" aria-hidden />} title="No recovery key">
                  Losing the ML-DSA key (vault, backup or passphrase) locks the funds permanently. You can add one later.
                </Choice>
              </div>

              {recoveryChoice === "key" && (
                <div className="space-y-3 rounded-lg border p-4 text-sm">
                  <div className="space-y-1.5">
                    <p className="font-medium">Timelock</p>
                    <div role="radiogroup" aria-label="Recovery timelock" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                      {RECOVERY_DELAYS.map((d) => (
                        <Choice key={d.seconds} selected={recoveryDelay === d.seconds} onSelect={() => update({ recoveryDelay: d.seconds })} icon={null} title={d.label}>
                          {d.note}
                        </Choice>
                      ))}
                    </div>
                  </div>
                  <Button
                    variant={p.recoveryFingerprint && recoverySeed ? "outline" : "default"}
                    disabled={busy !== null}
                    onClick={() =>
                      run("recovery-key", async () => {
                        const seed = generateSeedHex();
                        await updateVault((d) => ({ ...d, pendingRecoverySeed: seed }));
                        update({ recoveryFingerprint: await fingerprint(publicKeyFromSeed(seed)), recoverySaved: false });
                      })
                    }
                  >
                    <KeyRound aria-hidden /> {p.recoveryFingerprint && recoverySeed ? "Generate a different recovery key" : "Generate recovery key"}
                  </Button>
                  {p.recoveryFingerprint && recoverySeed && (
                    <div className="space-y-2">
                      <Alert>
                        <AlertTitle>Write this down or download it now</AlertTitle>
                        <AlertDescription>
                          It is shown only during onboarding and removed from this browser after deployment. Keep it offline (paper, hardware, a
                          separate device). Anyone holding it can start a recovery; your current key can cancel during the {formatDelay(recoveryDelay)} timelock.
                        </AlertDescription>
                      </Alert>
                      <p className="text-muted-foreground">Recovery seed (32 bytes, hex)</p>
                      <div className="flex items-start gap-2">
                        <code data-testid="recovery-seed" className="block flex-1 rounded-md bg-muted p-2 font-mono text-xs break-all">
                          {recoverySeed}
                        </code>
                        <CopyButton value={recoverySeed} label="Copy recovery seed" />
                      </div>
                      <p className="text-muted-foreground">
                        Public-key fingerprint: <span className="font-mono">{p.recoveryFingerprint}</span>
                      </p>
                      <Button variant="outline" size="sm" onClick={() => downloadText("aegisq-recovery-key.txt", recoveryKeyFile(recoverySeed, p.recoveryFingerprint!, recoveryDelay))}>
                        <Download aria-hidden /> Download recovery key
                      </Button>
                      <label className="flex items-start gap-2">
                        <Checkbox checked={!!p.recoverySaved} onCheckedChange={(c) => update({ recoverySaved: c === true })} />
                        <span>I stored the recovery key offline, outside this browser.</span>
                      </label>
                    </div>
                  )}
                </div>
              )}

              <ul className="list-inside list-disc space-y-1 text-sm text-muted-foreground">
                <li>The guardian can freeze the account but cannot spend, unfreeze or replace the key.</li>
                <li>Key rotation requires a signature from the current ML-DSA key; recovery requires the recovery key and the timelock.</li>
                <li>A finished recovery removes the passkey (back to Quantum mode), so a lost device cannot keep the account locked.</li>
                <li>Freezing cannot reverse payments that are already final.</li>
              </ul>
              <Button
                variant="outline"
                onClick={() => {
                  const b = encryptedBackup();
                  if (b) downloadText("aegisq-vault-backup.json", b);
                }}
              >
                <Download aria-hidden /> Download encrypted vault backup
              </Button>
              <label className="flex items-start gap-2 text-sm">
                <Checkbox checked={p.ack} onCheckedChange={(c) => update({ ack: c === true })} />
                <span>
                  {recoveryChoice === "key"
                    ? "I understand that without both my ML-DSA key and my recovery key the funds are locked, and that this is a Testnet prototype without an audit."
                    : "I understand there is no recovery without my ML-DSA key, and that this is a Testnet prototype without an audit."}
                </span>
              </label>
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => go(5)}>
                  Back
                </Button>
                <Button onClick={() => go(7)} disabled={!p.ack || !recoveryReady}>
                  Continue
                </Button>
              </div>
            </>
          )}
        </StepCard>
      )}

      {p.step === 7 && (
        <StepCard title="Deploy and verify" description="Deploys the reviewed protected-account code with your public key, then reads it back from the ledger.">
          {!vault.unlocked ? (
            lockedStep(6)
          ) : (
            <>
              <NewcomerTip show={isNew}>
                One click puts your account on Testnet, then AegisQ reads it back to check it was set up exactly as chosen. Its address starts with
                &quot;C&quot; (a &quot;contract ID&quot;): that is where your protected coins will live.
              </NewcomerTip>
              <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[max-content_1fr]">
                <dt className="text-muted-foreground">Contract code (wasm sha256)</dt>
                <dd className="font-mono text-xs break-all">{config.accountWasmHash}</dd>
                <dt className="text-muted-foreground">Security registry</dt>
                <dd className="font-mono text-xs break-all">{config.registryId}</dd>
                <dt className="text-muted-foreground">Key fingerprint</dt>
                <dd className="font-mono text-xs">{p.keyFingerprint}</dd>
                <dt className="text-muted-foreground">Security mode</dt>
                <dd>{mode === "hybrid" ? "Hybrid (passkey AND ML-DSA)" : "Quantum (ML-DSA)"}</dd>
                <dt className="text-muted-foreground">Policy</dt>
                <dd>
                  {tpl.name}, v1
                </dd>
                <dt className="text-muted-foreground">Recovery key</dt>
                <dd>{recoveryChoice === "key" && p.recoveryFingerprint ? <><span className="font-mono text-xs">{p.recoveryFingerprint}</span> · timelock {formatDelay(recoveryDelay)}</> : "None"}</dd>
              </dl>
              {p.contractId && (
                <div className="space-y-1 text-sm">
                  <p className="text-muted-foreground">Account address</p>
                  <FullAddress value={p.contractId} />
                  {p.deployTx && (
                    <p>
                      Deployment: <TxHashLink hash={p.deployTx} />
                    </p>
                  )}
                </div>
              )}
              {p.verified ? (
                <div className="space-y-3">
                  <p className="flex flex-wrap items-center gap-2 text-sm text-success">
                    <CheckCircle2 className="size-4" aria-hidden /> Verified on-chain: code hash and ML-DSA key match{mode === "hybrid" ? ", passkey registered" : ""}
                    {recoveryChoice === "key" ? ", recovery key set" : ""}.
                    <SecurityModeBadge mode={mode} verified />
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button onClick={() => go(8)}>Continue to funding</Button>
                    <Button variant="ghost" onClick={startNew}>
                      Create another account
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {!p.contractId || !p.deployTx ? (
                    <Button
                      disabled={busy !== null || !v?.pendingSeed || !feePayer()}
                      onClick={() => run("deploy", deployAccount)}
                    >
                      {busy === "deploy" ? <Loader2 className="animate-spin" aria-hidden /> : null}
                      {busy === "deploy" ? "Deploying on Testnet…" : p.contractId ? "Retry deployment" : "Deploy protected account"}
                    </Button>
                  ) : null}
                  {p.contractId && (
                    <Button variant="outline" disabled={busy !== null} onClick={() => run("verify", () => finalize(p.contractId!, p.deployTx))}>
                      {busy === "verify" ? "Reading from ledger…" : "Check deployment status"}
                    </Button>
                  )}
                </div>
              )}
              {addExisting}
            </>
          )}
        </StepCard>
      )}

      {p.step === 8 && p.contractId && (
        <StepCard title="Fund the protected account" description="Moves Testnet XLM from your fee payer (Cavos, wallet or local fee key) into the protected account. From then on, policies apply.">
          <NewcomerTip show={isNew}>
            Move some free test XLM from your sign-in wallet into the protected account. Only coins inside the protected account follow your rules.
            Next, the dashboard&apos;s &quot;Getting started&quot; list walks you through a safe payment and a blocked scam.
          </NewcomerTip>
          <div className="max-w-sm space-y-1.5">
            <Label htmlFor="fund">Amount (XLM)</Label>
            <Input id="fund" inputMode="decimal" className="font-mono" value={fundRaw} onChange={(e) => setFundRaw(e.target.value)} />
          </div>
          {!vault.unlocked && <UnlockForm compact />}
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={busy !== null || !vault.unlocked || !parseAmount(fundRaw, 7).ok}
              onClick={() =>
                run("fund", async () => {
                  const amt = parseAmount(fundRaw, 7);
                  if (!amt.ok) throw new Error(amt.error);
                  const fp = feePayer();
                  if (!fp) throw new Error("No fee payer available.");
                  const bal = await classicAccount(fp.publicKey);
                  if (bal.xlmBalance !== null && bal.xlmBalance < amt.value + 10_000_000n) {
                    throw new Error(`${fp.label} holds ${formatXlm(bal.xlmBalance)}; keep at least 1 XLM for fees.`);
                  }
                  const res = await fundProtectedAccount(fp, p.contractId!, amt.value);
                  setFundReceipt(res);
                  if (res.status === "SUCCESS") update({ fundTx: res.hash });
                  else throw new Error(`Funding failed (tx ${res.hash})`);
                })
              }
            >
              {busy === "fund" ? "Funding…" : "Fund account"}
            </Button>
            <Link href="/app" className={buttonVariants({ variant: p.fundTx ? "default" : "outline" })} onClick={startNew}>
              {p.fundTx ? "Open dashboard" : "Skip for now"}
            </Link>
            <Button variant="ghost" disabled={busy !== null} onClick={() => { setFundReceipt(null); startNew(); }}>
              Create another account
            </Button>
          </div>
          {(fundReceipt || p.fundTx) && (
            <p className="text-sm">
              Funding transaction: <TxHashLink hash={fundReceipt?.hash ?? p.fundTx!} />{" "}
              {fundReceipt?.status === "SUCCESS" && <span className="text-success">confirmed</span>}
            </p>
          )}
        </StepCard>
      )}
    </div>
  );


  /** Deploys from the reviewed wasm with the chosen settings, then verifies it on-chain (finalize). */
  async function deployAccount() {
    const d = readVault();
    const fp = feePayer();
    if (!d.pendingSeed || !d.pendingGuardianSecret) throw new Error("Missing key material; go back to step 4.");
    if (!fp) throw new Error("No fee payer: connect your wallet or create a Testnet fee key in step 2.");
    if (recoveryChoice === "key" && !d.pendingRecoverySeed) throw new Error("Missing recovery key; go back to step 6.");
    const { contractId, tx } = await predictAndDeploy({
      feePayer: fp,
      publicKey: publicKeyFromSeed(d.pendingSeed),
      guardian: Keypair.fromSecret(d.pendingGuardianSecret).publicKey(),
      policy: { version: 1, allowedTokens: [config.xlmSacId], maxPerTx: tpl.maxPerTx, dailyLimit: tpl.dailyLimit, approvers: [], approvalThreshold: 0, usdLimit: null },
      passkey:
        mode === "hybrid" && p.passkey
          ? { credentialId: bytesOf(p.passkey.credentialId), publicKey: bytesOf(p.passkey.publicKey), rpIdHash: bytesOf(p.passkey.rpIdHash) }
          : null,
      recovery: recoveryChoice === "key" && d.pendingRecoverySeed ? { publicKey: publicKeyFromSeed(d.pendingRecoverySeed), delay: recoveryDelay } : null,
      onAddress: (id) => update({ contractId: id }),
    });
    update({ contractId, deployTx: tx.hash });
    await finalize(contractId, tx.hash);
  }

  /**
   * Leave the full flow for the quick one. Keys made in the full flow may use other
   * settings (Hybrid, no recovery key, another timelock), so they are made again.
   */
  function backToQuick() {
    update({
      custom: false,
      step: 3,
      mode: "quantum",
      recoveryChoice: "key",
      recoveryDelay: DEFAULT_RECOVERY_DELAY,
      keyFingerprint: undefined,
      recoveryFingerprint: undefined,
      recoverySaved: false,
      ack: false,
      passkey: undefined,
    });
  }

  /** Newcomers: keys, recovery key and deployment on one screen, with the recommended settings. */
  function quickCreate() {
    // After verification finalize() moves the keys out of "pending" into the account.
    const keysReady = p.verified || (!!p.keyFingerprint && !!v?.pendingSeed && !!p.recoveryFingerprint && !!recoverySeed);
    return (
      <StepCard title="Create your protected account" description="One screen instead of five: your keys, a recovery key and the account itself, with the recommended settings.">
        {!vault.unlocked ? (
          lockedStep(2)
        ) : (
          <>
            <NewcomerTip show>
              We create a secret key for your account (stored encrypted in this browser, never shown) and a separate recovery key that you
              download and keep offline. Then the account is put on Testnet and checked. You can change limits and add approvers later.
            </NewcomerTip>
            <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[max-content_1fr]" data-testid="quick-settings">
              <dt className="text-muted-foreground">Security</dt>
              <dd>Quantum (ML-DSA-65 signature on every payment)</dd>
              <dt className="text-muted-foreground">Limits</dt>
              <dd>
                {tpl.name}: up to {formatXlm(tpl.maxPerTx)} per payment, {formatXlm(tpl.dailyLimit)} per day, XLM only
              </dd>
              <dt className="text-muted-foreground">Recovery</dt>
              <dd>Recovery key, usable after a {formatDelay(DEFAULT_RECOVERY_DELAY)} waiting period you can cancel</dd>
            </dl>
            <details className="text-sm" data-testid="quick-explain">
              <summary className="cursor-pointer text-muted-foreground">What do these settings mean?</summary>
              <ul className="mt-2 list-disc space-y-1.5 pl-5 text-muted-foreground">
                <li>
                  <span className="text-foreground">Quantum:</span> every payment from the account must carry an ML-DSA-65 signature, a
                  post-quantum algorithm (NIST FIPS 204). The account contract checks it on-chain. The alternative, Hybrid, adds a passkey
                  (fingerprint or face) on top; you can switch to it later under Account security.
                </li>
                <li>
                  <span className="text-foreground">Limits:</span> payments above the per-payment or daily amount are refused by the
                  contract itself, even with a valid signature. Change them, allow other tokens or add approvers later under Policies.
                </li>
                <li>
                  <span className="text-foreground">Recovery key:</span> a second key, kept offline. If you lose this browser&apos;s key, it
                  can take over the account after the waiting period; while it waits, your current key can cancel it.
                </li>
              </ul>
            </details>
            {!keysReady ? (
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={() => go(2)}>
                  Back
                </Button>
                <Button
                  disabled={busy !== null}
                  onClick={() =>
                    run("quick-keys", async () => {
                      const seed = generateSeedHex();
                      const recovery = generateSeedHex();
                      const guardian = await createFundedTestnetKey();
                      await updateVault((d) => ({ ...d, pendingSeed: seed, pendingGuardianSecret: guardian.secret(), pendingRecoverySeed: recovery }));
                      setRecoveryDownloaded(false);
                      update({
                        mode: "quantum",
                        recoveryChoice: "key",
                        recoveryDelay: DEFAULT_RECOVERY_DELAY,
                        keyFingerprint: await fingerprint(publicKeyFromSeed(seed)),
                        recoveryFingerprint: await fingerprint(publicKeyFromSeed(recovery)),
                        recoverySaved: false,
                        ack: false,
                      });
                    })
                  }
                >
                  {busy === "quick-keys" ? <Loader2 className="animate-spin" aria-hidden /> : <KeyRound aria-hidden />}
                  {busy === "quick-keys" ? "Creating keys…" : "Create my keys"}
                </Button>
                <Button variant="link" onClick={() => update({ custom: true })}>
                  Customize settings
                </Button>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="flex items-center gap-2 text-sm text-success">
                  <CheckCircle2 className="size-4" aria-hidden /> Keys created. Key fingerprint <span className="font-mono text-xs">{p.keyFingerprint}</span>
                </p>
                {!p.verified && (
                  <>
                    <div className="space-y-2 rounded-lg border p-3 text-sm">
                      <p>Download your recovery key and keep it somewhere safe, away from this computer (a USB stick or a printout).</p>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          downloadText("aegisq-recovery-key.txt", recoveryKeyFile(recoverySeed!, p.recoveryFingerprint!, recoveryDelay));
                          setRecoveryDownloaded(true);
                        }}
                      >
                        Download recovery key
                      </Button>
                      <label className="flex items-start gap-2">
                        <Checkbox
                          disabled={!recoveryDownloaded && !p.recoverySaved}
                          checked={!!p.recoverySaved && !!p.ack}
                          onCheckedChange={(c) => update({ recoverySaved: c === true, ack: c === true })}
                        />
                        <span>
                          I saved the recovery key offline, and I understand this is a Testnet account whose payments follow the limits above.
                        </span>
                      </label>
                    </div>
                  </>
                )}
                {p.contractId && (
                  <div className="space-y-1 text-sm">
                    <p className="text-muted-foreground">Account address</p>
                    <FullAddress value={p.contractId} />
                    {p.deployTx && (
                      <p>
                        Deployment: <TxHashLink hash={p.deployTx} />
                      </p>
                    )}
                  </div>
                )}
                {p.verified ? (
                  <div className="space-y-3">
                    <p className="flex flex-wrap items-center gap-2 text-sm text-success">
                      <CheckCircle2 className="size-4" aria-hidden /> Verified on-chain: code hash and ML-DSA key match, recovery key set.
                      <SecurityModeBadge mode="quantum" verified />
                    </p>
                    <Button onClick={() => go(8)}>Continue to funding</Button>
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {!p.contractId || !p.deployTx ? (
                      <Button disabled={busy !== null || !p.recoverySaved || !p.ack || !feePayer()} onClick={() => run("deploy", deployAccount)}>
                        {busy === "deploy" ? <Loader2 className="animate-spin" aria-hidden /> : null}
                        {busy === "deploy" ? "Deploying on Testnet…" : p.contractId ? "Retry deployment" : "Deploy protected account"}
                      </Button>
                    ) : null}
                    {p.contractId && (
                      <Button variant="outline" disabled={busy !== null} onClick={() => run("verify", () => finalize(p.contractId!, p.deployTx))}>
                        {busy === "verify" ? "Reading from ledger…" : "Check deployment status"}
                      </Button>
                    )}
                    {!p.contractId && (
                      <Button variant="link" disabled={busy !== null} onClick={() => update({ custom: true })}>
                        Customize settings
                      </Button>
                    )}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </StepCard>
    );
  }

  /** Reads the account back and only then marks it verified and moves the key. */
  async function finalize(contractId: string, deployTx?: string) {
    const st = await readAccount(contractId);
    const d = readVault();
    const seed = d.pendingSeed ?? d.accounts[contractId]?.mldsaSeed;
    if (!seed) throw new Error("Key for this account is not in the vault.");
    const local = await fingerprint(publicKeyFromSeed(seed));
    if (local !== st.pqFingerprint) throw new Error("On-chain ML-DSA key does not match the key in this browser. Not marking as protected.");
    if (mode === "hybrid") {
      if (!st.passkey || !p.passkey || hexOf(st.passkey.publicKey) !== p.passkey.publicKey) {
        throw new Error("The account on-chain does not hold the passkey created here. Not marking it as Hybrid.");
      }
    } else if (st.passkey) {
      throw new Error("The account on-chain has a passkey that was not expected.");
    }
    if (recoveryChoice === "key") {
      if (!st.recovery || st.recovery.fingerprint !== p.recoveryFingerprint || st.recovery.delay !== recoveryDelay) {
        throw new Error("The account on-chain does not hold the recovery key and timelock chosen here.");
      }
    } else if (st.recovery) {
      throw new Error("The account on-chain has a recovery key that was not expected.");
    }
    await updateVault((x) => ({
      ...x,
      accounts: { ...x.accounts, [contractId]: { mldsaSeed: seed, guardianSecret: x.pendingGuardianSecret ?? x.accounts[contractId]?.guardianSecret } },
      pendingSeed: undefined,
      pendingGuardianSecret: undefined,
      // Recovery seed lives offline from now on.
      pendingRecoverySeed: undefined,
    }));
    addAccount({ contractId, label: `${tpl.name} ${mode} · ${contractId.slice(0, 4)}…${contractId.slice(-4)}`, mode, watchOnly: false, deployTx });
    update({ verified: true, contractId, deployTx });
  }
}
