"use client";
import { useState } from "react";
import { TxHashLink } from "@/components/common/address";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { config } from "@/lib/config";
import { parseAmount } from "@/lib/domain/amount";
import { assetOf, formatToken, PAY_ASSETS } from "@/lib/domain/assets";
import { fundProtectedAccount } from "@/lib/stellar/operations";
import type { TxSigner } from "@/lib/stellar/signer";

/**
 * Moves XLM or USDC from an unprotected classic account (fee key, wallet, Cavos)
 * into the protected account with a SAC `transfer`, signed by that account.
 * Incoming funds need no policy check; spending them later does.
 */
export function MoveToProtected({
  id,
  label,
  signer,
  contractId,
  balances,
  allowedTokens,
  busyText = "Moving…",
  onDone,
}: {
  id: string;
  label: string;
  signer: TxSigner;
  contractId: string;
  /** Source balances; usdc === null means the source has no USDC trustline. */
  balances?: { xlm: bigint | null; usdc: bigint | null };
  allowedTokens: string[];
  busyText?: string;
  onDone?: () => void;
}) {
  const [token, setToken] = useState(config.xlmSacId);
  const [raw, setRaw] = useState("");
  const [st, setSt] = useState<{ busy: boolean; hash?: string; error?: string }>({ busy: false });
  const asset = assetOf(token) ?? PAY_ASSETS[0];
  const amt = parseAmount(raw, asset.decimals);
  const isUsdc = token === config.usdcSacId;
  const available = balances ? (isUsdc ? balances.usdc : balances.xlm) : undefined;
  // XLM: keep 1 XLM on the source for fees and reserves.
  const spendable = available == null ? available : isUsdc ? available : available - 10_000_000n;
  const problem =
    isUsdc && balances && balances.usdc === null
      ? "This account has no USDC trustline, so it holds no USDC. Add the trustline first."
      : amt.ok && spendable != null && amt.value > spendable
        ? `More than available (${formatToken(spendable < 0n ? 0n : spendable, token)}${isUsdc ? "" : ", keeping 1 XLM for fees"}).`
        : null;

  return (
    <form
      className="space-y-2"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!amt.ok || problem) return;
        setSt({ busy: true });
        try {
          const r = await fundProtectedAccount(signer, contractId, amt.value, undefined, token);
          setSt({ busy: false, hash: r.hash, error: r.status === "SUCCESS" ? undefined : "Transfer failed on ledger" });
          if (r.status === "SUCCESS") setRaw("");
          onDone?.();
        } catch (err) {
          setSt({ busy: false, error: err instanceof Error ? err.message : String(err) });
        }
      }}
    >
      <p className="text-sm font-medium">{label}</p>
      <div className="flex flex-wrap items-end gap-2">
        <div className="space-y-1">
          <Label htmlFor={`${id}-asset`}>Asset</Label>
          <select
            id={`${id}-asset`}
            className="h-9 rounded-lg border border-input bg-background px-2 text-sm"
            value={token}
            onChange={(e) => {
              setToken(e.target.value);
              setSt({ busy: false });
            }}
          >
            {PAY_ASSETS.map((a) => (
              <option key={a.token} value={a.token}>
                {a.code}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor={id}>Amount ({asset.code})</Label>
          <Input id={id} inputMode="decimal" className="w-40 font-mono" value={raw} onChange={(e) => setRaw(e.target.value)} placeholder="0.0" />
        </div>
        <Button type="submit" variant="outline" disabled={st.busy || !amt.ok || !!problem}>
          {st.busy ? busyText : `Move ${asset.code}`}
        </Button>
      </div>
      {raw && !amt.ok && <p className="text-xs text-danger">{amt.error}</p>}
      {problem && <p className="text-xs text-danger">{problem}</p>}
      {!allowedTokens.includes(token) && (
        <p className="text-xs text-warning">{asset.code} is not on the policy allow-list: it can be received, but not sent from the protected account until you allow it on Policies.</p>
      )}
      {st.hash && (
        <p className="text-sm text-success">
          Moved · <TxHashLink hash={st.hash} />
        </p>
      )}
      {st.error && <p className="text-sm text-danger">{st.error}</p>}
    </form>
  );
}
