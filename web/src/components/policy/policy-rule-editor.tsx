"use client";
import { Ban, Lock } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { config } from "@/lib/config";
import { formatAmount, formatUsd, parseAmount } from "@/lib/domain/amount";
import { hasUsdLimit, MAX_APPROVERS, ruleCatalog, USD_DECIMALS, type CodeVersion, type OnchainPolicy, type PolicyError } from "@/lib/domain/policy";
import { useQuery } from "@/hooks/use-query";
import { amountAboveUsd, priceAgeSecs, readFeedPrice } from "@/lib/stellar/reflector";

export interface DraftForm {
  version: string;
  maxPerTx: string;
  dailyLimit: string;
  allowXlm: boolean;
  /** Testnet USDC (needed to fund Trustless Work escrows). */
  allowUsdc: boolean;
  /** One G… or C… address per line. */
  approvers: string;
  approvalThreshold: string;
  /** USD per-transaction threshold (Reflector); empty = off. */
  usdLimit: string;
  /** Maximum accepted price age in seconds. */
  usdMaxAge: string;
}

export const toForm = (p: OnchainPolicy, bump = true): DraftForm => ({
  version: String(p.version + (bump ? 1 : 0)),
  maxPerTx: formatAmount(p.maxPerTx, 7, { group: false }),
  dailyLimit: formatAmount(p.dailyLimit, 7, { group: false }),
  allowXlm: p.allowedTokens.includes(config.xlmSacId),
  allowUsdc: p.allowedTokens.includes(config.usdcSacId),
  approvers: p.approvers.join("\n"),
  approvalThreshold: String(p.approvalThreshold),
  usdLimit: p.usdLimit ? formatAmount(p.usdLimit.maxPerTxUsd, USD_DECIMALS, { group: false }) : "",
  usdMaxAge: String(p.usdLimit?.maxPriceAge ?? 900),
});

export const parseApproverList = (text: string): string[] =>
  text
    .split(/[\s,]+/)
    .map((a) => a.trim())
    .filter(Boolean);

/** Bounded rule editor: enforceable rules are editable; others are shown disabled with the reason. */
export function PolicyRuleEditor({
  form,
  onChange,
  errors,
  codeVersion,
}: {
  form: DraftForm;
  onChange: (f: DraftForm) => void;
  errors: PolicyError[];
  codeVersion: CodeVersion;
}) {
  const err = (f: PolicyError["field"]) => errors.find((e) => e.field === f)?.message;
  const legacy = codeVersion === 1;
  const usdOk = hasUsdLimit(codeVersion);
  const price = useQuery(usdOk ? "reflector:XLM" : null, () => readFeedPrice(), { refreshMs: 60_000 });
  const usdParsed = form.usdLimit.trim() ? parseAmount(form.usdLimit, USD_DECIMALS) : null;
  return (
    <ol className="space-y-3">
      {ruleCatalog.map((r) => (
        <li
          key={r.id}
          className={r.support === "unavailable" || (legacy && r.id === "multi_approver") || (!usdOk && r.id === "usd_threshold") ? "rounded-xl border border-dashed p-4 opacity-75" : "rounded-xl border p-4"}
        >
          <div className="flex flex-wrap items-center gap-2">
            {r.support === "fixed" ? <Lock className="size-4 text-brand" aria-hidden /> : r.support === "unavailable" ? <Ban className="size-4 text-muted-foreground" aria-hidden /> : null}
            <span className="font-medium">{r.label}</span>
            <span className="text-xs text-muted-foreground">
              {r.support === "fixed" ? "Always enforced (contract code)" : r.support === "enforced" ? "Enforced on-chain" : "Not enforceable yet"}
            </span>
          </div>
          <code className="mt-1 block font-mono text-xs text-muted-foreground">{r.expression}</code>
          <p className="mt-1 text-xs text-muted-foreground">{r.note}</p>

          {r.id === "token_allowlist" && (
            <div className="mt-3 space-y-1 text-sm">
              <label className="flex items-center gap-2">
                <input type="checkbox" className="size-4" checked={form.allowXlm} onChange={(e) => onChange({ ...form, allowXlm: e.target.checked })} />
                XLM (native) <span className="font-mono text-xs text-muted-foreground">{config.xlmSacId.slice(0, 8)}…</span>
              </label>
              <label className="flex items-center gap-2">
                <input id="allow-usdc" type="checkbox" className="size-4" checked={form.allowUsdc} onChange={(e) => onChange({ ...form, allowUsdc: e.target.checked })} />
                USDC (Testnet, Circle) <span className="font-mono text-xs text-muted-foreground">{config.usdcSacId.slice(0, 8)}…</span>
              </label>
              <p className="text-xs text-muted-foreground">
                Per-transaction and daily limits apply to each asset in its own base units (both have 7 decimals). The USD limit prices XLM and USDC through Reflector.
              </p>
              {err("allowedTokens") && <p className="text-xs text-danger">{err("allowedTokens")}</p>}
            </div>
          )}
          {r.id === "max_per_tx" && (
            <div className="mt-3 max-w-xs space-y-1">
              <Label htmlFor="max-per-tx">Threshold (XLM)</Label>
              <Input id="max-per-tx" inputMode="decimal" className="font-mono" value={form.maxPerTx} aria-invalid={err("maxPerTx") ? true : undefined} onChange={(e) => onChange({ ...form, maxPerTx: e.target.value })} />
              {err("maxPerTx") && <p className="text-xs text-danger">{err("maxPerTx")}</p>}
            </div>
          )}
          {r.id === "multi_approver" &&
            (legacy ? (
              <p className="mt-2 text-xs text-warning">
                This account runs the earlier contract build (v1) without the approval manager. Deploy a new account to use approvals.
              </p>
            ) : (
              <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_10rem]">
                <div className="space-y-1">
                  <Label htmlFor="approvers">Approvers (one Stellar address per line, max. {MAX_APPROVERS})</Label>
                  <textarea
                    id="approvers"
                    rows={3}
                    spellCheck={false}
                    className="w-full rounded-lg border border-input bg-background px-2 py-1.5 font-mono text-xs"
                    value={form.approvers}
                    aria-invalid={err("approvers") ? true : undefined}
                    onChange={(e) => onChange({ ...form, approvers: e.target.value })}
                  />
                  {err("approvers") && <p className="text-xs text-danger">{err("approvers")}</p>}
                </div>
                <div className="space-y-1">
                  <Label htmlFor="threshold">Required approvals</Label>
                  <Input
                    id="threshold"
                    inputMode="numeric"
                    value={form.approvalThreshold}
                    aria-invalid={err("approvalThreshold") ? true : undefined}
                    onChange={(e) => onChange({ ...form, approvalThreshold: e.target.value })}
                  />
                  {err("approvalThreshold") && <p className="text-xs text-danger">{err("approvalThreshold")}</p>}
                  <p className="text-xs text-muted-foreground">0 turns approvals off: payments above the threshold are then refused.</p>
                </div>
              </div>
            ))}
          {r.id === "usd_threshold" &&
            (!usdOk ? (
              <p className="mt-2 text-xs text-warning">
                This account runs contract code v{codeVersion}, which has no Reflector USD limit. Deploy a new account to use it.
              </p>
            ) : (
              <div className="mt-3 space-y-2">
                <div className="grid gap-3 sm:grid-cols-[12rem_10rem]">
                  <div className="space-y-1">
                    <Label htmlFor="usd-limit">USD threshold (empty = off)</Label>
                    <Input
                      id="usd-limit"
                      inputMode="decimal"
                      className="font-mono"
                      placeholder="e.g. 500"
                      value={form.usdLimit}
                      aria-invalid={err("usdLimit") ? true : undefined}
                      onChange={(e) => onChange({ ...form, usdLimit: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="usd-age">Max price age (s)</Label>
                    <Input id="usd-age" inputMode="numeric" value={form.usdMaxAge} onChange={(e) => onChange({ ...form, usdMaxAge: e.target.value })} />
                  </div>
                </div>
                {err("usdLimit") && <p className="text-xs text-danger">{err("usdLimit")}</p>}
                <p className="text-xs text-muted-foreground">
                  Source: Reflector Pulse CEX/DEX feed on Testnet{" "}
                  <span className="font-mono">{config.reflectorId.slice(0, 8)}…</span>, asset XLM.{" "}
                  {price.data
                    ? `Latest price $${formatAmount(price.data.price, price.data.decimals)} per XLM, ${priceAgeSecs(price.data)} s old (updates every ${price.data.resolution} s).`
                    : price.error
                      ? "Price could not be read right now: direct payments would fail closed."
                      : "Reading price…"}
                  {price.data && usdParsed?.ok
                    ? ` At this price, direct payments above ${formatAmount(amountAboveUsd(usdParsed.value, 7, price.data.price, price.data.decimals) - 1n, 7)} XLM (${formatUsd(usdParsed.value)}) need approval. The contract re-reads the price at signing time.`
                    : ""}
                </p>
              </div>
            ))}
          {r.id === "daily_limit" && (
            <div className="mt-3 max-w-xs space-y-1">
              <Label htmlFor="daily">Daily limit (XLM)</Label>
              <Input id="daily" inputMode="decimal" className="font-mono" value={form.dailyLimit} aria-invalid={err("dailyLimit") ? true : undefined} onChange={(e) => onChange({ ...form, dailyLimit: e.target.value })} />
              {err("dailyLimit") && <p className="text-xs text-danger">{err("dailyLimit")}</p>}
            </div>
          )}
        </li>
      ))}
    </ol>
  );
}
