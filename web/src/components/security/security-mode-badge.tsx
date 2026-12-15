import { Atom, KeyRound, Layers, ShieldQuestion } from "lucide-react";
import { cn } from "@/lib/utils";

export type SecurityMode = "standard" | "quantum" | "hybrid";

/**
 * Shows the authorization mode. "verified" must only be true after the
 * on-chain code hash and ML-DSA key were read back from the ledger.
 */
export function SecurityModeBadge({ mode, verified, className }: { mode: SecurityMode; verified: boolean; className?: string }) {
  if (!verified) {
    return (
      <span className={cn("inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs text-muted-foreground", className)}>
        <ShieldQuestion className="size-3.5" aria-hidden /> Mode not verified
      </span>
    );
  }
  const m = {
    quantum: { icon: Atom, text: "Quantum · ML-DSA-65 required", cls: "border-quantum/50 bg-quantum/10 text-quantum" },
    hybrid: { icon: Layers, text: "Hybrid · Passkey AND ML-DSA", cls: "border-quantum/50 bg-quantum/10 text-quantum" },
    standard: { icon: KeyRound, text: "Standard · Passkey", cls: "border-brand/50 bg-brand/10 text-brand" },
  }[mode];
  const Icon = m.icon;
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium", m.cls, className)}>
      <Icon className="size-3.5" aria-hidden /> {m.text}
    </span>
  );
}
