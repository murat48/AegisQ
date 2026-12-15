/** Integer-safe asset amounts. Values are bigint base units (stroops for XLM). */

export type ParseResult = { ok: true; value: bigint } | { ok: false; error: string };

const I128_MAX = (1n << 127n) - 1n;

export function parseAmount(input: string, decimals: number): ParseResult {
  const s = input.trim();
  if (s.length === 0) return { ok: false, error: "Enter an amount" };
  if (!/^\d+(\.\d+)?$/.test(s)) return { ok: false, error: "Use digits and an optional decimal point only" };
  const [whole, frac = ""] = s.split(".");
  if (frac.length > decimals) return { ok: false, error: `At most ${decimals} decimal places` };
  const value = BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, "0") || "0");
  if (value <= 0n) return { ok: false, error: "Amount must be greater than zero" };
  if (value > I128_MAX) return { ok: false, error: "Amount is too large" };
  return { ok: true, value };
}

/** Exact decimal string; trailing zeros trimmed unless `fixed`. */
export function formatAmount(value: bigint, decimals: number, opts: { fixed?: boolean; group?: boolean } = {}): string {
  const neg = value < 0n;
  const abs = neg ? -value : value;
  const base = 10n ** BigInt(decimals);
  let whole = (abs / base).toString();
  let frac = (abs % base).toString().padStart(decimals, "0");
  if (!opts.fixed) frac = frac.replace(/0+$/, "");
  if (opts.group !== false) whole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${neg ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
}

export function formatXlm(stroops: bigint): string {
  return `${formatAmount(stroops, 7)} XLM`;
}

/** USD with 7 decimals (policy and on-chain quote unit), exact. */
export function formatUsd(usd7: bigint): string {
  return `$${formatAmount(usd7, 7)}`;
}
