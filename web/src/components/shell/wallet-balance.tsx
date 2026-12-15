"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useQuery } from "@/hooks/use-query";
import { classicAccount, fundWithFriendbot } from "@/lib/stellar/client";
import { formatBalances } from "@/lib/domain/assets";

/** Testnet XLM and USDC balance of an external wallet address, with a Friendbot option if the account does not exist yet. */
export function WalletBalance({ address }: { address: string }) {
  const q = useQuery(`classic:${address}`, () => classicAccount(address), { refreshMs: 60_000 });
  const [funding, setFunding] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (q.loading && !q.data) return <p className="text-sm text-muted-foreground">Reading Testnet balance…</p>;
  if (q.error) return <p className="text-sm text-danger">Could not read the balance: {q.error}</p>;
  if (!q.data) return null;
  if (!q.data.exists) {
    return (
      <div className="space-y-2 text-sm">
        <p className="text-warning">This address does not exist on Testnet yet, so it cannot pay fees.</p>
        <Button
          size="sm"
          variant="outline"
          disabled={funding}
          onClick={async () => {
            setFunding(true);
            setErr(null);
            try {
              await fundWithFriendbot(address);
              q.refresh();
            } catch (e) {
              setErr(e instanceof Error ? e.message : String(e));
            } finally {
              setFunding(false);
            }
          }}
        >
          {funding ? "Funding…" : "Fund with Testnet Friendbot"}
        </Button>
        {err && <p className="text-danger">{err}</p>}
      </div>
    );
  }
  return <p className="text-sm">Testnet balance: {formatBalances(q.data.xlmBalance ?? 0n, q.data.usdcBalance)}</p>;
}
