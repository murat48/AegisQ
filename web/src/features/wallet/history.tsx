"use client";
import { ArrowDownLeft, ArrowUpRight, EyeOff } from "lucide-react";
import { useState } from "react";
import { ShortAddress, TxHashLink } from "@/components/common/address";
import { EmptyState, ErrorCallout, Freshness, LoadingBlock } from "@/components/common/states";
import { Button } from "@/components/ui/button";
import { useQuery } from "@/hooks/use-query";
import { config } from "@/lib/config";
import { formatXlm } from "@/lib/domain/amount";
import { ledgerActivity, type LedgerActivity } from "@/lib/stellar/events";
import { formatToken } from "@/lib/domain/assets";

export function isSpam(a: LedgerActivity): boolean {
  return a.kind === "transfer_in" && a.amount !== undefined && a.amount <= config.dustThresholdStroops;
}

/** Transfer history from ledger events. Dust is hidden in this view only. */
export function TransferHistory({ accountId }: { accountId: string }) {
  const q = useQuery(`activity:${accountId}`, () => ledgerActivity(accountId), { refreshMs: 60_000 });
  const [reveal, setReveal] = useState(false);
  if (q.error && !q.data) return <ErrorCallout error={q.error} onRetry={q.refresh} />;
  if (!q.data) return <LoadingBlock />;
  const transfers = q.data.items.filter((i) => i.kind === "transfer_in" || i.kind === "transfer_out");
  const hidden = transfers.filter(isSpam);
  const shown = reveal ? transfers : transfers.filter((t) => !isSpam(t));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>
          Ledger events since ledger {q.data.oldestLedger.toLocaleString()} (RPC retention ~7 days)
          {q.data.partial ? ". Some ledger ranges could not be read, so older entries may be missing." : ""}
        </span>
        <Freshness at={q.updatedAt} />
      </div>
      {hidden.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed p-3 text-sm">
          <EyeOff className="size-4 text-muted-foreground" aria-hidden />
          <span>
            {hidden.length} incoming dust transfer{hidden.length > 1 ? "s" : ""} (≤ {formatXlm(config.dustThresholdStroops)}) hidden in this view. The ledger is unchanged.
          </span>
          <Button size="sm" variant="outline" onClick={() => setReveal(!reveal)}>
            {reveal ? "Hide again" : "Reveal"}
          </Button>
        </div>
      )}
      {shown.length === 0 ? (
        <EmptyState title="No transfers in the retention window" />
      ) : (
        <ul className="divide-y rounded-xl border">
          {shown.map((t) => (
            <li key={t.id} className="flex flex-col gap-1 p-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 items-center gap-2">
                {t.kind === "transfer_out" ? <ArrowUpRight className="size-4 text-muted-foreground" aria-hidden /> : <ArrowDownLeft className="size-4 text-success" aria-hidden />}
                <div className="min-w-0">
                  <p className="text-sm font-medium">
                    {t.kind === "transfer_out" ? "Sent" : "Received"} {t.amount !== undefined ? formatToken(t.amount, t.token ?? config.xlmSacId) : ""}
                    {isSpam(t) && <span className="ml-2 rounded border px-1 text-[0.65rem] text-warning">possible spam</span>}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {t.kind === "transfer_out" ? "to" : "from"} {t.counterparty && <ShortAddress value={t.counterparty} />} · {new Date(t.at).toLocaleString()}
                  </p>
                </div>
              </div>
              <TxHashLink hash={t.txHash} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
