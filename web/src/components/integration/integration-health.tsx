import { CircleDashed, CircleDot, Radio } from "lucide-react";
import { integrations, statusLabel, type IntegrationStatus } from "@/lib/integrations";
import { cn } from "@/lib/utils";

const icon: Record<IntegrationStatus, typeof Radio> = { live: Radio, offchain: CircleDot, not_integrated: CircleDashed };
const cls: Record<IntegrationStatus, string> = {
  live: "text-success",
  offchain: "text-brand",
  not_integrated: "text-muted-foreground",
};

export function IntegrationStatusPill({ status }: { status: IntegrationStatus }) {
  const Icon = icon[status];
  return (
    <span className={cn("inline-flex items-center gap-1 text-xs font-medium", cls[status])}>
      <Icon className="size-3.5" aria-hidden /> {statusLabel[status]}
    </span>
  );
}

export function IntegrationHealth({ compact = false }: { compact?: boolean }) {
  const list = compact ? integrations.slice(0, 5) : integrations;
  return (
    <ul className="divide-y">
      {list.map((i) => (
        <li key={i.id} className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
          <div className="min-w-0">
            <p className="text-sm font-medium">{i.name}</p>
            <p className="text-xs text-muted-foreground">{compact ? i.role : i.detail}</p>
          </div>
          <IntegrationStatusPill status={i.status} />
        </li>
      ))}
    </ul>
  );
}

export function NotIntegrated({ id, children }: { id: string; children?: React.ReactNode }) {
  const i = integrations.find((x) => x.id === id);
  if (!i) return null;
  return (
    <div className="rounded-xl border border-dashed p-5">
      <div className="flex flex-wrap items-center gap-2">
        <p className="font-medium">{i.name}</p>
        <IntegrationStatusPill status={i.status} />
      </div>
      <p className="mt-1 text-sm text-muted-foreground">{i.detail}</p>
      {children && <div className="mt-3 text-sm text-muted-foreground">{children}</div>}
    </div>
  );
}
