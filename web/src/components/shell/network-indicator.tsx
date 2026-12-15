"use client";
import { FlaskConical } from "lucide-react";
import { useQuery } from "@/hooks/use-query";
import { networkInfo } from "@/lib/stellar/client";

export function NetworkIndicator() {
  const q = useQuery("network", networkInfo, { refreshMs: 60_000 });
  const healthy = q.data?.status === "healthy";
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-md border border-warning/50 bg-warning/10 px-2 py-1 text-xs font-medium text-warning"
      title={q.data ? `RPC ${q.data.rpcVersion}, ledger ${q.data.latestLedger}` : undefined}
    >
      <FlaskConical className="size-3.5" aria-hidden />
      Testnet
      <span className="hidden text-muted-foreground sm:inline">
        {q.data ? `· P${q.data.protocolVersion} · ${healthy ? "RPC healthy" : q.data.status}` : q.error ? "· RPC unreachable" : ""}
      </span>
    </span>
  );
}
