"use client";
import { useState } from "react";
import { TxHashLink } from "@/components/common/address";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useQuery } from "@/hooks/use-query";
import { config } from "@/lib/config";
import { parseAmount } from "@/lib/domain/amount";
import { formatToken } from "@/lib/domain/assets";
import { quoteXlmToUsdc, swapXlmToUsdc } from "@/lib/escrow/usdc";
import type { TxSigner } from "@/lib/stellar/signer";

/**
 * Swap XLM → Testnet USDC on the Testnet DEX, into the same unprotected account
 * (fee key, wallet or Cavos). Adds the USDC trustline first if it is missing.
 */
export function SwapXlmToUsdc({ id, signer, xlmBalance, hasTrustline, onDone }: { id: string; signer: TxSigner; xlmBalance: bigint | null; hasTrustline: boolean; onDone?: () => void }) {
  const [raw, setRaw] = useState("");
  const [st, setSt] = useState<{ busy: boolean; step?: string; swapTx?: string; trustlineTx?: string | null; received?: bigint; error?: string }>({ busy: false });
  const amt = parseAmount(raw, 7);
  const quote = useQuery(amt.ok && amt.value > 0n ? `xlm-usdc-quote:${amt.value}` : null, () => quoteXlmToUsdc(amt.ok ? amt.value : 0n));
  // Keep 2 XLM for fees and reserves (1 base + 0.5 per trustline, with margin).
  const spendable = xlmBalance === null ? null : xlmBalance - 20_000_000n;
  const problem = amt.ok && spendable !== null && amt.value > spendable ? `More than available (${formatToken(spendable < 0n ? 0n : spendable, config.xlmSacId)}, keeping 2 XLM for fees and reserves).` : null;

  return (
    <form
      className="space-y-2"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!amt.ok || problem) return;
        setSt({ busy: true });
        try {
          const r = await swapXlmToUsdc(signer, amt.value, (step) => setSt((s) => ({ ...s, busy: true, step })));
          setSt({ busy: false, swapTx: r.swapTx, trustlineTx: r.trustlineTx, received: r.received });
          setRaw("");
          onDone?.();
        } catch (err) {
          setSt({ busy: false, error: err instanceof Error ? err.message : String(err) });
        }
      }}
    >
      <p className="text-sm font-medium">Swap XLM → USDC (Testnet DEX)</p>
      <div className="flex flex-wrap items-end gap-2">
        <div className="space-y-1">
          <Label htmlFor={id}>XLM to sell</Label>
          <Input id={id} inputMode="decimal" className="w-40 font-mono" value={raw} onChange={(e) => setRaw(e.target.value)} placeholder="0.0" />
        </div>
        <Button type="submit" variant="outline" disabled={st.busy || !amt.ok || amt.value <= 0n || !!problem || quote.data === null}>
          {st.busy ? (st.step ?? "Swapping…") : "Swap"}
        </Button>
      </div>
      {raw && !amt.ok && <p className="text-xs text-danger">{amt.error}</p>}
      {problem && <p className="text-xs text-danger">{problem}</p>}
      {amt.ok && amt.value > 0n && (
        <p className="text-xs text-muted-foreground" data-testid={`${id}-quote`}>
          {quote.data === undefined
            ? "Reading the DEX quote…"
            : quote.data === null
              ? "No XLM→USDC path on the Testnet DEX right now."
              : `About ${formatToken(quote.data, config.usdcSacId)}; at least ${formatToken((quote.data * 95n) / 100n, config.usdcSacId)} or the swap fails.`}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        Signed by {signer.label}. The USDC stays in this unprotected account until you move it into the protected account.
        {!hasTrustline && " A USDC trustline is added first (reserves 0.5 XLM)."}
      </p>
      {st.received !== undefined && st.swapTx && (
        <p className="text-sm text-success">
          Received {formatToken(st.received, config.usdcSacId)} · <TxHashLink hash={st.swapTx} />
          {st.trustlineTx && (
            <>
              {" "}
              · trustline <TxHashLink hash={st.trustlineTx} />
            </>
          )}
        </p>
      )}
      {st.error && <p className="text-sm text-danger">{st.error}</p>}
    </form>
  );
}
