"use client";
import { useMemo, useState } from "react";
import { ShortAddress, TxHashLink } from "@/components/common/address";
import { EmptyState, ErrorCallout, Freshness, LoadingBlock } from "@/components/common/states";
import { Card, CardContent } from "@/components/ui/card";
import { useAegis } from "@/features/app/aegis-context";
import { useQuery } from "@/hooks/use-query";
import { formatXlm } from "@/lib/domain/amount";
import { contractErrors } from "@/lib/domain/policy";
import { ledgerActivity } from "@/lib/stellar/events";

type Filter = "all" | "transfers" | "blocked" | "account" | "registry" | "offchain";

interface Row {
  id: string;
  at: string;
  source: "ledger" | "offchain";
  group: Exclude<Filter, "all">;
  title: string;
  detail?: string;
  counterparty?: string;
  txHash?: string;
}

export function Activity({ accountId }: { accountId: string }) {
  const { log } = useAegis();
  const q = useQuery(`activity:${accountId}`, () => ledgerActivity(accountId), { refreshMs: 60_000 });
  const [filter, setFilter] = useState<Filter>("all");
  const rows = useMemo<Row[]>(() => {
    const ledger: Row[] = (q.data?.items ?? []).map((i) => ({
      id: i.id,
      at: i.at,
      source: "ledger",
      group: i.kind === "registry_update" ? "registry" : i.kind === "account_event" ? "account" : "transfers",
      title: i.summary,
      detail: i.amount !== undefined ? formatXlm(i.amount) : undefined,
      counterparty: i.counterparty,
      txHash: i.txHash,
    }));
    const off: Row[] = log
      .filter((l) => l.accountId === accountId)
      .map((l) => ({
        id: l.id,
        at: l.at,
        source: "offchain",
        group: l.kind === "preflight_block" || l.kind === "onchain_rejection" ? "blocked" : "offchain",
        title:
          {
            preflight_block: "Blocked before submission",
            onchain_rejection: "Rejected on-chain (failed transaction)",
            scan: `Scan: risk ${l.riskLevel ?? "?"}`,
            user_report: "Report saved (pending review)",
            policy_publish: `Policy publish ${l.note ?? ""}`,
            passkey_added: "Passkey added (Hybrid)",
            passkey_removed: "Passkey removed (Quantum)",
            escrow: `Escrow: ${l.note ?? ""}`,
            zk: `Private approval: ${l.note ?? ""}`,
            recovery: `Recovery: ${l.note ?? ""}`,
            freeze: `Emergency: ${l.note ?? ""}`,
          }[l.kind] ?? l.kind,
        detail: [l.amount !== undefined ? formatXlm(l.amount) : null, l.contractError ? contractErrors[l.contractError]?.name : null].filter(Boolean).join(" · ") || undefined,
        counterparty: l.recipient,
        txHash: l.txHash,
      }));
    return [...ledger, ...off].sort((a, b) => b.at.localeCompare(a.at));
  }, [q.data, log, accountId]);
  const shown = filter === "all" ? rows : rows.filter((r) => r.group === filter);
  const filters: [Filter, string][] = [
    ["all", "All"],
    ["transfers", "Transfers"],
    ["blocked", "Blocked"],
    ["account", "Account events"],
    ["registry", "Registry updates"],
    ["offchain", "Other off-chain"],
  ];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter activity">
        {filters.map(([f, l]) => (
          <button
            key={f}
            type="button"
            aria-pressed={filter === f}
            onClick={() => setFilter(f)}
            className={filter === f ? "rounded-md bg-muted px-3 py-1 text-sm font-medium" : "rounded-md px-3 py-1 text-sm text-muted-foreground hover:bg-muted"}
          >
            {l}
          </button>
        ))}
        <span className="ml-auto">
          <Freshness at={q.updatedAt} />
        </span>
      </div>
      {q.error && <ErrorCallout title="Ledger events unavailable" error={q.error} onRetry={q.refresh} />}
      {!q.data && !q.error ? (
        <LoadingBlock />
      ) : shown.length === 0 ? (
        <EmptyState title="Nothing here yet" />
      ) : (
        <Card>
          <CardContent>
            <ul className="divide-y">
              {shown.map((r) => (
                <li key={r.id} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                      {r.title}
                      <span className={r.source === "ledger" ? "rounded border border-brand/40 px-1 text-[0.65rem] text-brand" : "rounded border px-1 text-[0.65rem] text-muted-foreground"}>
                        {r.source === "ledger" ? "Ledger event" : "Off-chain (this browser)"}
                      </span>
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {new Date(r.at).toLocaleString()}
                      {r.detail && ` · ${r.detail}`}
                      {r.counterparty && (
                        <>
                          {" · "}
                          <ShortAddress value={r.counterparty} />
                        </>
                      )}
                    </p>
                  </div>
                  {r.txHash && <TxHashLink hash={r.txHash} />}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
      <p className="text-xs text-muted-foreground">
        Ledger events come from Stellar RPC within its retention window (~7 days). Preflight blocks never reached the ledger and are kept only in
        this browser.
      </p>
    </div>
  );
}
