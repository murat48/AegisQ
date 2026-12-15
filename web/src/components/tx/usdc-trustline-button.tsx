"use client";
import { Operation } from "@stellar/stellar-sdk";
import { useState } from "react";
import { TxHashLink } from "@/components/common/address";
import { Button } from "@/components/ui/button";
import { submitClassic, USDC } from "@/lib/escrow/usdc";
import type { TxSigner } from "@/lib/stellar/signer";

/**
 * Adds a Testnet USDC trustline (Circle's Testnet issuer) to a classic G… account,
 * signed by that account (fee key, connected wallet or Cavos). It lets the account
 * hold and receive USDC; it locks 0.5 XLM as base reserve and moves no funds.
 */
export function UsdcTrustlineButton({ signer, hasTrustline, onDone }: { signer: TxSigner; hasTrustline: boolean; onDone?: () => void }) {
  const [st, setSt] = useState<{ busy: boolean; hash?: string; error?: string }>({ busy: false });
  // Stays mounted after success (the refreshed balance then shows the trustline) so the confirmation remains visible.
  if (hasTrustline && !st.hash) return null;
  return (
    <div className="space-y-1">
      <Button
        size="sm"
        variant="outline"
        disabled={st.busy || !!st.hash}
        onClick={async () => {
          setSt({ busy: true });
          try {
            const hash = await submitClassic(signer, [Operation.changeTrust({ asset: USDC() })]);
            setSt({ busy: false, hash });
            onDone?.();
          } catch (e) {
            setSt({ busy: false, error: e instanceof Error ? e.message : String(e) });
          }
        }}
      >
        {st.busy ? "Adding trustline…" : st.hash ? "USDC trustline added" : "Add USDC trustline"}
      </Button>
      <p className="text-xs text-muted-foreground">
        Lets this account hold Testnet USDC. Signed by {signer.label}; reserves 0.5 XLM, moves no funds.
      </p>
      {st.hash && (
        <p className="text-xs text-success">
          Confirmed: <TxHashLink hash={st.hash} />
        </p>
      )}
      {st.error && <p className="text-xs text-danger">{st.error}</p>}
    </div>
  );
}
