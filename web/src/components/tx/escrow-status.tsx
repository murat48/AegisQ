import { cn } from "@/lib/utils";
import { phaseLabel, type EscrowPhase } from "@/lib/escrow/types";

const tone: Record<EscrowPhase, string> = {
  requested: "border-border text-muted-foreground",
  partially_funded: "border-warning/50 text-warning",
  funded: "border-primary/50 text-primary",
  released: "border-success/50 text-success",
  disputed: "border-danger/50 text-danger",
  resolved: "border-success/50 text-success",
};

const steps: { key: EscrowPhase | "delivered"; label: string }[] = [
  { key: "requested", label: "Requested" },
  { key: "funded", label: "Funded" },
  { key: "released", label: "Released" },
];

/** Escrow phase as derived from on-chain balance and Trustless Work's flags; never optimistic. */
export function EscrowStatus({ phase, className }: { phase: EscrowPhase; className?: string }) {
  const reached = (k: string) =>
    k === "requested" ||
    (k === "funded" && phase !== "requested" && phase !== "partially_funded") ||
    (k === "released" && phase === "released");
  return (
    <div className={cn("flex flex-wrap items-center gap-3", className)}>
      <span data-testid="escrow-phase" className={cn("rounded-full border px-2.5 py-0.5 text-xs font-medium", tone[phase])}>
        {phaseLabel[phase]}
      </span>
      {phase !== "disputed" && phase !== "resolved" && (
        <ol className="flex items-center gap-1 text-xs text-muted-foreground" aria-label="Escrow progress">
          {steps.map((s, i) => (
            <li key={s.key} className="flex items-center gap-1">
              {i > 0 && <span aria-hidden>→</span>}
              <span className={reached(s.key) ? "font-medium text-foreground" : undefined}>{s.label}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
