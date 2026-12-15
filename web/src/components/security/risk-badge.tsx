import { Ban, CircleHelp, Info, Lock, ShieldAlert, ShieldCheck, TriangleAlert } from "lucide-react";
import type { Enforcement, RiskLevel } from "@/lib/domain/risk";
import { cn } from "@/lib/utils";

const styles: Record<RiskLevel, { icon: typeof Ban; cls: string; text: string }> = {
  LOW: { icon: ShieldCheck, cls: "border-success/40 bg-success/10 text-success", text: "Low" },
  MEDIUM: { icon: TriangleAlert, cls: "border-warning/40 bg-warning/10 text-warning", text: "Medium" },
  HIGH: { icon: ShieldAlert, cls: "border-danger/40 bg-danger/10 text-danger", text: "High" },
  CRITICAL: { icon: Ban, cls: "border-danger bg-danger/15 text-danger font-semibold", text: "Critical" },
  UNKNOWN: { icon: CircleHelp, cls: "border-border bg-muted text-muted-foreground", text: "Unknown" },
};

/** Heuristic risk category. Icon + text, never colour alone; never a probability. */
export function RiskBadge({ level, className }: { level: RiskLevel; className?: string }) {
  const s = styles[level];
  const Icon = s.icon;
  return (
    <span
      className={cn("inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium", s.cls, className)}
      data-risk={level}
    >
      <Icon className="size-3.5" aria-hidden />
      <span>Risk: {s.text}</span>
    </span>
  );
}

export function EnforcementTag({ kind }: { kind: Enforcement }) {
  return kind === "onchain" ? (
    <span className="inline-flex items-center gap-1 rounded-md border border-brand/40 px-1.5 py-0.5 text-[0.7rem] font-medium text-brand">
      <Lock className="size-3" aria-hidden /> Enforced on-chain
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[0.7rem] font-medium text-muted-foreground">
      <Info className="size-3" aria-hidden /> Advisory
    </span>
  );
}
