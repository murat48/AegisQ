/**
 * Assets a protected account can pay with from this app: native XLM and Circle
 * Testnet USDC, both through their Stellar Asset Contracts. Each must also be on
 * the account policy's allow-list; the contract refuses anything else (#3).
 */
import { config } from "@/lib/config";
import { formatAmount } from "./amount";

export interface PayAsset {
  /** SAC contract id (what the policy allow-list and `spent_today` key on). */
  token: string;
  code: "XLM" | "USDC";
  label: string;
  decimals: number;
  /** Reflector feed symbol used by the account's USD limit. */
  feedSymbol: string;
  /** A classic G… recipient needs a trustline to receive it. */
  needsTrustline: boolean;
}

export const PAY_ASSETS: PayAsset[] = [
  { token: config.xlmSacId, code: "XLM", label: "XLM (native)", decimals: config.xlmDecimals, feedSymbol: "XLM", needsTrustline: false },
  { token: config.usdcSacId, code: "USDC", label: "USDC (Circle Testnet)", decimals: config.usdcDecimals, feedSymbol: "USDC", needsTrustline: true },
];

/** The known asset for a SAC id, or null for anything else. */
export function assetOf(token: string): PayAsset | null {
  return PAY_ASSETS.find((a) => a.token === token) ?? null;
}

/** "12.5 XLM", "0.5 USDC"; unknown tokens show base units and a shortened contract id. */
export function formatToken(amount: bigint, token: string): string {
  const a = assetOf(token);
  return a ? `${formatAmount(amount, a.decimals)} ${a.code}` : `${amount.toString()} units of ${token.slice(0, 6)}…`;
}

/** "100 XLM · 4.5 USDC"; for a classic account without a USDC trustline (usdc === null): "100 XLM · no USDC trustline". */
export function formatBalances(xlm: bigint, usdc: bigint | null): string {
  const x = formatToken(xlm, config.xlmSacId);
  return usdc === null ? `${x} · no USDC trustline` : `${x} · ${formatToken(usdc, config.usdcSacId)}`;
}
