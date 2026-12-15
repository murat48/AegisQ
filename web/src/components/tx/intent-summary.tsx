"use client";
import { useEffect, useState } from "react";
import { FullAddress } from "@/components/common/address";
import { assetOf, formatToken } from "@/lib/domain/assets";
import { intentId, type TransferIntent } from "@/lib/domain/intent";

export function IntentSummary({ intent, payloadHex }: { intent: TransferIntent; payloadHex?: string }) {
  const [id, setId] = useState<string>("");
  useEffect(() => {
    let live = true;
    void intentId(intent).then((h) => live && setId(h));
    return () => {
      live = false;
    };
  }, [intent]);
  return (
    <dl className="grid gap-y-1 text-sm [&>dt:not(:first-child)]:mt-2">
      <dt className="text-xs text-muted-foreground">Network</dt>
      <dd>{intent.network}</dd>
      <dt className="text-xs text-muted-foreground">From (protected account)</dt>
      <dd>
        <FullAddress value={intent.account} />
      </dd>
      <dt className="text-xs text-muted-foreground">Recipient</dt>
      <dd>
        <FullAddress value={intent.recipient} />
      </dd>
      <dt className="text-xs text-muted-foreground">Amount</dt>
      <dd>
        <span className="font-semibold">{formatToken(intent.amount, intent.token)}</span>{" "}
        <span className="font-mono text-xs text-muted-foreground">({intent.amount.toString()} base units)</span>
      </dd>
      <dt className="text-xs text-muted-foreground">Asset contract{assetOf(intent.token) ? ` (${assetOf(intent.token)!.code})` : ""}</dt>
      <dd>
        <FullAddress value={intent.token} />
      </dd>
      <dt className="text-xs text-muted-foreground">Policy version</dt>
      <dd>v{intent.policyVersion}</dd>
      <dt className="text-xs text-muted-foreground">Intent ID</dt>
      <dd className="font-mono text-xs break-all">{id || "…"}</dd>
      {payloadHex && (
        <>
          <dt className="text-xs text-muted-foreground">Signed Soroban payload</dt>
          <dd className="font-mono text-xs break-all">{payloadHex}</dd>
        </>
      )}
    </dl>
  );
}
