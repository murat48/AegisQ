import { ArrowRight, Atom, Briefcase, FlaskConical, ScanSearch, Scale, ShieldCheck, Send, User } from "lucide-react";
import Link from "next/link";
import { Wordmark } from "@/components/brand/logo";
import { IntegrationStatusPill } from "@/components/integration/integration-health";
import { buttonVariants } from "@/components/ui/button";
import { integrations } from "@/lib/integrations";

const flow = [
  { icon: ScanSearch, title: "Scan", text: "Registry attestation, reputation, address similarity and an unsigned simulation of the exact payment." },
  { icon: Scale, title: "Evaluate", text: "Your versioned policy: asset allowlist, per-payment threshold, daily limit, blocked recipients." },
  { icon: Atom, title: "Authorize", text: "An ML-DSA-65 signature, made in your browser, over the exact Soroban authorization payload." },
  { icon: Send, title: "Execute", text: "The protected account verifies the signature natively and re-checks every rule on-chain before funds move." },
];

const tryIt = [
  {
    title: "Create your account",
    text: "Sign in with Google or email through Cavos and pick a vault password. AegisQ makes a post-quantum key in your browser and deploys your own protected account on Testnet.",
  },
  {
    title: "Send, then try a scam",
    text: "Send 1 XLM to a clean address: it goes through. Send to the test scam address: the account refuses it, even though you signed.",
  },
  {
    title: "Make it yours",
    text: "Set limits, add a recovery key, invite approvers. The dashboard's getting-started list walks you through it.",
  },
];

export default function Landing() {
  return (
    <div className="min-h-screen">
      <header className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
        <Wordmark />
        <nav aria-label="Landing" className="flex items-center gap-2">
          <a href="#how" className={buttonVariants({ variant: "ghost", size: "sm" })}>
            How it works
          </a>
          <Link href="/app" className={buttonVariants({ size: "sm" })}>
            Launch app
          </Link>
        </nav>
      </header>

      <main id="main">
        <section className="mx-auto max-w-6xl px-4 pt-12 pb-16 sm:px-6 sm:pt-20">
          <p className="inline-flex items-center gap-1.5 rounded-md border border-warning/50 bg-warning/10 px-2 py-1 text-xs font-medium text-warning">
            <FlaskConical className="size-3.5" aria-hidden /> Stellar Testnet prototype · not audited · no real funds
          </p>
          <h1 className="mt-5 max-w-3xl text-4xl font-semibold tracking-tight sm:text-5xl">Protect Before You Sign.</h1>
          <p className="mt-5 max-w-2xl text-lg text-muted-foreground">
            AegisQ is a transaction firewall for Stellar. Funds sit in a protected smart account that enforces your payment policy and refuses
            known-malicious recipients on-chain, and that only accepts post-quantum ML-DSA authorization.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/app" className={buttonVariants({ size: "lg" })}>
              Launch app <ArrowRight aria-hidden />
            </Link>
            <a href="#how" className={buttonVariants({ size: "lg", variant: "outline" })}>
              How it works
            </a>
          </div>
          <div className="mt-10 rounded-xl border bg-card p-5 sm:p-6">
            <p className="text-sm font-medium">The point of the demo</p>
            <p className="mt-1 text-muted-foreground">
              A cryptographically valid post-quantum signature is not enough. On Testnet, a correctly signed transfer to an attested malicious
              address is refused by the account itself, with contract error <code className="font-mono text-foreground">#4 RecipientBlocked</code>.
            </p>
          </div>
        </section>

        <section id="try" className="mx-auto max-w-6xl px-4 pb-16 sm:px-6">
          <h2 className="text-2xl font-semibold tracking-tight">Try it in about five minutes</h2>
          <p className="mt-1 text-sm text-muted-foreground">Nothing to install and no wallet needed. Testnet funds are free.</p>
          <ol className="mt-6 grid gap-4 md:grid-cols-3">
            {tryIt.map((t, i) => (
              <li key={t.title} className="rounded-xl border p-5">
                <p className="font-mono text-sm text-muted-foreground">{i + 1}</p>
                <p className="mt-1 font-medium">{t.title}</p>
                <p className="mt-1 text-sm text-muted-foreground">{t.text}</p>
              </li>
            ))}
          </ol>
          <Link href="/app" className={`${buttonVariants({ size: "lg" })} mt-6`}>
            Start <ArrowRight aria-hidden />
          </Link>
        </section>

        <section id="how" className="border-y bg-card/40">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
            <h2 className="text-2xl font-semibold tracking-tight">How it works</h2>
            <ol className="mt-8 grid gap-4 md:grid-cols-4">
              {flow.map((f, i) => (
                <li key={f.title} className="rounded-xl border bg-card p-5">
                  <div className="flex items-center gap-2 text-sm text-muted-foreground">
                    <span className="font-mono">{i + 1}</span>
                    <f.icon className="size-4 text-brand" aria-hidden />
                  </div>
                  <p className="mt-2 font-medium">{f.title}</p>
                  <p className="mt-1 text-sm text-muted-foreground">{f.text}</p>
                </li>
              ))}
            </ol>
            <p className="mt-6 max-w-3xl text-sm text-muted-foreground">
              The interface explains and warns; the account contract enforces. Warnings that are only advisory are labelled as such everywhere
              in the app.
            </p>
          </div>
        </section>

        <section className="mx-auto grid max-w-6xl gap-6 px-4 py-16 sm:px-6 md:grid-cols-2">
          <div className="rounded-xl border p-6">
            <User className="size-5 text-brand" aria-hidden />
            <h3 className="mt-3 font-medium">Personal</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Spending limits you cannot be talked out of, address-poisoning checks against your trusted recipients, and an emergency freeze that
              a separate guardian key can trigger.
            </p>
          </div>
          <div className="rounded-xl border p-6">
            <Briefcase className="size-5 text-brand" aria-hidden />
            <h3 className="mt-3 font-medium">Business</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Large payments wait for approvers, who can stay anonymous behind a zero-knowledge proof. Supplier payments can go through a USDC
              escrow that pays out only when the work is approved.
            </p>
          </div>
        </section>

        <section className="border-y bg-card/40">
          <div className="mx-auto grid max-w-6xl gap-8 px-4 py-16 sm:px-6 md:grid-cols-[1fr_1.2fr]">
            <div>
              <Atom className="size-5 text-quantum" aria-hidden />
              <h2 className="mt-3 text-2xl font-semibold tracking-tight">Quantum-ready authorization</h2>
            </div>
            <div className="space-y-3 text-sm text-muted-foreground">
              <p>
                Stellar Protocol 30 added native ML-DSA verification (CAP-0087). An AegisQ account stores only an ML-DSA-65 public key and verifies
                every authorization with it, so there is no classical key that can spend or change policy.
              </p>
              <p>
                What this does not mean: transaction envelopes and fees are still signed with Ed25519, external services remain classical, and the
                app is not &quot;quantum-safe&quot; end to end. ML-DSA protects the account&apos;s authorization path.
              </p>
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <h2 className="text-2xl font-semibold tracking-tight">Integrations, as they stand</h2>
          <p className="mt-1 text-sm text-muted-foreground">Status in this build. No partnership or endorsement is implied.</p>
          <ul className="mt-6 grid gap-3 sm:grid-cols-2">
            {integrations.map((i) => (
              <li key={i.id} className="flex items-start justify-between gap-3 rounded-lg border p-4">
                <div>
                  <p className="text-sm font-medium">{i.name}</p>
                  <p className="text-xs text-muted-foreground">{i.role}</p>
                </div>
                <IntegrationStatusPill status={i.status} />
              </li>
            ))}
          </ul>
        </section>
      </main>

      <footer className="border-t">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-8 text-xs text-muted-foreground sm:flex-row sm:justify-between sm:px-6">
          <span className="flex items-center gap-1.5">
            <ShieldCheck className="size-3.5" aria-hidden /> AegisQ · Protect Before You Sign. Prepare for What Comes Next.
          </span>
          <span>Testnet only. Cannot detect every fraud or reverse final payments.</span>
        </div>
      </footer>
    </div>
  );
}
