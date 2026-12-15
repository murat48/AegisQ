"use client";
import { CircleAlert, Clock } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { config, explorer } from "@/lib/config";
import { formatAmount, formatUsd } from "@/lib/domain/amount";
import { assetOf } from "@/lib/domain/assets";
import { contractErrors, type OnchainPolicy, type UsdQuoteResult } from "@/lib/domain/policy";
import { priceAgeSecs, usdValue, type FeedPrice } from "@/lib/stellar/reflector";

/** Reflector quote for a payment: source, timestamp, age and the USD rule outcome. */
export function ReflectorQuote({
  amount,
  token = config.xlmSacId,
  price,
  feedError,
  quote,
  policy,
}: {
  amount: bigint;
  /** SAC id of the paid asset (XLM by default). */
  token?: string;
  price: FeedPrice | null;
  feedError: string | null;
  quote: UsdQuoteResult | null;
  policy: OnchainPolicy;
}) {
  const limit = policy.usdLimit;
  const age = price ? priceAgeSecs(price) : null;
  // Without a policy bound, call a price stale after two missed updates.
  const maxAge = limit?.maxPriceAge ?? (price ? price.resolution * 2 : 0);
  const stale = price !== null && age !== null && age > maxAge;
  const asset = assetOf(token);
  const code = asset?.code ?? "Token";
  const display = price ? usdValue(amount, asset?.decimals ?? config.xlmDecimals, price.price, price.decimals) : null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Reflector quote</CardTitle>
        <CardDescription>
          {limit
            ? "This account's policy has a USD limit. The contract reads this feed itself when you sign; the values below are what it sees now."
            : `This account has no USD limit, so this value is for information only. Limits are enforced in ${code} units.`}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {!price ? (
          <p className="flex items-start gap-2 text-warning">
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            No price available{feedError ? `: ${feedError}` : ""}. {limit ? "Direct payments fail closed (#22) until a price is available." : "No USD value is shown."}
          </p>
        ) : (
          <dl className="grid gap-x-6 gap-y-1.5 sm:grid-cols-[max-content_1fr]">
            <dt className="text-muted-foreground">Source</dt>
            <dd>
              Reflector Pulse, CEX/DEX feed (Testnet){" "}
              <a className="font-mono text-xs text-brand underline-offset-2 hover:underline" href={explorer.contract(price.oracle)} target="_blank" rel="noreferrer noopener">
                {price.oracle.slice(0, 8)}…
              </a>
            </dd>
            <dt className="text-muted-foreground">{code} price</dt>
            <dd className="font-mono">${formatAmount(price.price, price.decimals)}</dd>
            <dt className="text-muted-foreground">Price time</dt>
            <dd className="flex flex-wrap items-center gap-1">
              <Clock className="size-3.5" aria-hidden />
              {new Date(price.timestamp * 1000).toISOString()} · {age} s old ·{" "}
              <span className={stale ? "font-medium text-danger" : "text-success"}>{stale ? `stale (max ${maxAge} s)` : `fresh (max ${maxAge} s)`}</span>
            </dd>
            <dt className="text-muted-foreground">Payment value</dt>
            <dd className="font-mono">
              {quote?.kind === "ok" ? `${formatUsd(quote.usd)} (computed on-chain by the account)` : display !== null ? `${formatUsd(display)} (computed here, advisory)` : "—"}
            </dd>
            {limit && (
              <>
                <dt className="text-muted-foreground">USD threshold</dt>
                <dd>
                  {formatUsd(limit.maxPerTxUsd)} per direct payment ·{" "}
                  {quote === null
                    ? "not evaluated"
                    : quote.kind === "error"
                      ? <span className="text-danger">{contractErrors[quote.code]?.name ?? `#${quote.code}`}: direct payment refused</span>
                      : quote.usd > limit.maxPerTxUsd
                        ? <span className="text-danger">above: approval required (#5)</span>
                        : <span className="text-success">within the limit</span>}
                </dd>
              </>
            )}
          </dl>
        )}
        <p className="text-xs text-muted-foreground">
          USD values use 7 decimals and round down, exactly like the contract. The price can change before the transaction lands; the contract
          re-reads it when the signature is checked.
        </p>
      </CardContent>
    </Card>
  );
}
