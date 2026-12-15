import { config } from "@/lib/config";
import { USD_DECIMALS, type FeedAsset, type UsdLimitPolicy, type UsdQuoteResult } from "@/lib/domain/policy";
import { feedAssetScVal, i128 } from "./account";
import { addr, ChainError, view } from "./client";

/**
 * Reflector (SEP-40) price reads. The account contract reads the same feed
 * inside __check_auth; these reads are for display and previews.
 */
export interface FeedPrice {
  oracle: string;
  asset: FeedAsset;
  /** Price in the feed's base asset (USD), `decimals` decimals. */
  price: bigint;
  decimals: number;
  /** Unix seconds of the price record. */
  timestamp: number;
  /** Feed update period in seconds. */
  resolution: number;
}

export const XLM_FEED_ASSET: FeedAsset = { type: "Other", symbol: "XLM" };

export async function readFeedPrice(asset: FeedAsset = XLM_FEED_ASSET, oracle: string = config.reflectorId): Promise<FeedPrice | null> {
  const [pd, decimals, resolution] = await Promise.all([
    view<{ price: bigint; timestamp: bigint } | null | undefined>(oracle, "lastprice", feedAssetScVal(asset)),
    view<number>(oracle, "decimals"),
    view<number>(oracle, "resolution"),
  ]);
  if (!pd) return null;
  return { oracle, asset, price: BigInt(pd.price), decimals: Number(decimals), timestamp: Number(pd.timestamp), resolution: Number(resolution) };
}

/**
 * USD value with 7 decimals, rounded down, with the contract's formula:
 * amount * price * 10^7 / 10^(tokenDecimals + feedDecimals).
 */
export function usdValue(amount: bigint, tokenDecimals: number, price: bigint, feedDecimals: number): bigint {
  return (amount * price * 10n ** BigInt(USD_DECIMALS)) / 10n ** BigInt(tokenDecimals + feedDecimals);
}

/** Smallest amount (base units) whose USD value exceeds `usd7`: the effective threshold at this price. */
export function amountAboveUsd(usd7: bigint, tokenDecimals: number, price: bigint, feedDecimals: number): bigint {
  if (price <= 0n) return 0n;
  const scale = 10n ** BigInt(tokenDecimals + feedDecimals);
  // usdValue(a) > usd7  <=>  a * price * 10^7 >= (usd7 + 1) * scale
  const need = (usd7 + 1n) * scale;
  const per = price * 10n ** BigInt(USD_DECIMALS);
  return (need + per - 1n) / per;
}

export function priceAgeSecs(p: { timestamp: number }, nowMs = Date.now()): number {
  return Math.max(0, Math.floor(nowMs / 1000) - p.timestamp);
}

/** The account's own on-chain valuation (`quote_usd`), exactly as __check_auth computes it. */
export async function quoteUsdOnchain(accountId: string, token: string, amount: bigint): Promise<UsdQuoteResult> {
  try {
    const [usd, ts] = await view<[bigint, bigint]>(accountId, "quote_usd", addr(token), i128(amount));
    return { kind: "ok", usd: BigInt(usd), timestamp: Number(ts) };
  } catch (e) {
    if (e instanceof ChainError && e.contractError !== null) return { kind: "error", code: e.contractError };
    throw e;
  }
}

/** Reflector symbol for Circle USDC (listed by the Testnet CEX/DEX feed; checked on-chain: assets() includes Other("USDC")). */
export const USDC_FEED_ASSET: FeedAsset = { type: "Other", symbol: "USDC" };

/** Default USD limit: XLM and USDC priced by Reflector's CEX/DEX feed (USDC is priced, not assumed to be $1). */
export function defaultUsdLimit(maxPerTxUsd: bigint, maxPriceAge = 900): UsdLimitPolicy {
  return {
    oracle: config.reflectorId,
    maxPerTxUsd,
    maxPriceAge,
    assets: [
      { token: config.xlmSacId, feedAsset: XLM_FEED_ASSET, tokenDecimals: config.xlmDecimals },
      { token: config.usdcSacId, feedAsset: USDC_FEED_ASSET, tokenDecimals: config.usdcDecimals },
    ],
  };
}
