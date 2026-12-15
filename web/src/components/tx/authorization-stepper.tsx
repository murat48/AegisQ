import { Check, Circle, Loader2, OctagonX } from "lucide-react";
import { phaseLabel, type TxPhase } from "@/lib/domain/txstate";
import { cn } from "@/lib/utils";

const order: TxPhase[] = ["preparing", "simulating", "awaiting_signature", "preflight", "submitting", "pending", "confirmed"];

export function AuthorizationStepper({ phase }: { phase: TxPhase }) {
  const failedAt = phase === "failed" ? "pending" : phase === "preflight_rejected" ? "preflight" : null;
  const current = failedAt ?? phase;
  const idx = order.indexOf(current);
  return (
    <ol className="space-y-2" aria-live="polite" aria-label="Authorization progress">
      {order.map((p, i) => {
        const done = idx > i || (phase === "confirmed" && p === "confirmed");
        const active = idx === i && !failedAt && phase !== "confirmed";
        const failed = failedAt === p;
        return (
          <li key={p} className={cn("flex items-center gap-2 text-sm", !done && !active && !failed && "text-muted-foreground")}>
            {failed ? (
              <OctagonX className="size-4 text-danger" aria-hidden />
            ) : done ? (
              <Check className="size-4 text-success" aria-hidden />
            ) : active ? (
              <Loader2 className="size-4 animate-spin text-brand" aria-hidden />
            ) : (
              <Circle className="size-4" aria-hidden />
            )}
            <span>{failed ? phaseLabel[phase] : phaseLabel[p]}</span>
            <span className="sr-only">{failed ? "(failed)" : done ? "(done)" : active ? "(in progress)" : "(pending)"}</span>
          </li>
        );
      })}
    </ol>
  );
}
