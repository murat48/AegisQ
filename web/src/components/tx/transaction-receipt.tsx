import { CheckCircle2, OctagonX } from "lucide-react";
import { TxHashLink } from "@/components/common/address";
import { formatXlm } from "@/lib/domain/amount";
import { contractErrors } from "@/lib/domain/policy";
import type { SubmittedTx } from "@/lib/stellar/invoke";

/** Only rendered for transactions that exist on the ledger. */
export function TransactionReceipt({ tx, title }: { tx: SubmittedTx; title?: string }) {
  const ok = tx.status === "SUCCESS";
  const err = tx.contractError !== null ? contractErrors[tx.contractError] : null;
  return (
    <div className={ok ? "rounded-xl border border-success/40 p-4" : "rounded-xl border border-danger/50 p-4"}>
      <p className="flex items-center gap-2 font-medium">
        {ok ? <CheckCircle2 className="size-4 text-success" aria-hidden /> : <OctagonX className="size-4 text-danger" aria-hidden />}
        {title ?? (ok ? "Confirmed on ledger" : "Rejected on ledger")}
      </p>
      <dl className="mt-3 grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-[max-content_1fr]">
        <dt className="text-muted-foreground">Transaction</dt>
        <dd>
          <TxHashLink hash={tx.hash} />
        </dd>
        <dt className="text-muted-foreground">Ledger</dt>
        <dd>{tx.ledger.toLocaleString()}</dd>
        <dt className="text-muted-foreground">Fee charged</dt>
        <dd>
          {/^\d+$/.test(tx.feeChargedStroops) ? formatXlm(BigInt(tx.feeChargedStroops)) : tx.feeChargedStroops}
        </dd>
        <dt className="text-muted-foreground">Envelope size</dt>
        <dd>{tx.envelopeBytes.toLocaleString()} bytes</dd>
        {!ok && (
          <>
            <dt className="text-muted-foreground">Contract error</dt>
            <dd>{err ? `#${tx.contractError} ${err.name}: ${err.meaning}` : tx.foreignError ?? "See diagnostic events in the explorer"}</dd>
          </>
        )}
      </dl>
    </div>
  );
}
