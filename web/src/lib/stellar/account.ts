import { nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { config } from "@/lib/config";
import { fingerprint } from "@/lib/keys/mldsa";
import { hasPasskey, hasRecovery, type CodeVersion, type FeedAsset, type OnchainPolicy, type UsdLimitPolicy } from "@/lib/domain/policy";
import { addr, getServer, view } from "./client";

export interface AccountState {
  contractId: string;
  /** Deployed wasm matches a reviewed AegisQ protected-account build. */
  verifiedCode: boolean;
  wasmHash: string;
  /** Reviewed build: 1 original, 2 + approval manager, 3 + Hybrid passkey, 4 + Reflector USD limit, 5 + ML-DSA recovery key. */
  codeVersion: CodeVersion;
  securityMode: "quantum" | "hybrid";
  /** Registered passkey (Hybrid mode), read from the contract. */
  passkey: OnchainPasskey | null;
  pqKeyBytes: number;
  pqPublicKey: Uint8Array;
  pqFingerprint: string;
  policy: OnchainPolicy;
  frozen: boolean;
  xlmBalance: bigint;
  /** Testnet USDC held by the account (SAC balance; contracts need no trustline). */
  usdcBalance: bigint;
  spentToday: bigint;
  /** Offline ML-DSA recovery key (code v5), if configured. */
  recovery: OnchainRecovery | null;
  /** A started recovery waiting out its timelock. */
  pendingRecovery: OnchainPendingRecovery | null;
  fetchedAt: string;
}

export interface OnchainRecovery {
  publicKey: Uint8Array;
  fingerprint: string;
  /** Timelock in seconds. */
  delay: number;
}

export interface OnchainPendingRecovery {
  newKey: Uint8Array;
  newKeyFingerprint: string;
  startedAt: number;
  unlockAt: number;
  nonce: number;
}

export async function readRecovery(contractId: string): Promise<{ recovery: OnchainRecovery | null; pending: OnchainPendingRecovery | null }> {
  const [r, p] = await Promise.all([
    view<{ key: Uint8Array; delay: bigint | number } | null | undefined>(contractId, "recovery"),
    view<{ new_key: Uint8Array; started_at: bigint | number; unlock_at: bigint | number; nonce: bigint | number } | null | undefined>(contractId, "pending_recovery"),
  ]);
  return {
    recovery: r ? { publicKey: new Uint8Array(r.key), fingerprint: await fingerprint(new Uint8Array(r.key)), delay: Number(r.delay) } : null,
    pending: p
      ? {
          newKey: new Uint8Array(p.new_key),
          newKeyFingerprint: await fingerprint(new Uint8Array(p.new_key)),
          startedAt: Number(p.started_at),
          unlockAt: Number(p.unlock_at),
          nonce: Number(p.nonce),
        }
      : null,
  };
}

async function sha256Hex(b: Uint8Array): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", b as BufferSource));
  return Array.from(d, (x) => x.toString(16).padStart(2, "0")).join("");
}

export async function wasmHashOf(contractId: string): Promise<string> {
  const wasm = await getServer().getContractWasmByContractId(contractId);
  return sha256Hex(wasm);
}

interface RawPolicy {
  version: number;
  allowed_tokens: string[];
  max_per_tx: bigint;
  daily_limit: bigint;
  approvers?: string[];
  approval_threshold?: number;
  usd_limit?: RawUsdLimit[];
}

interface RawUsdLimit {
  oracle: string;
  max_per_tx_usd: bigint;
  max_price_age: bigint | number;
  assets: { token: string; feed_asset: [string, string]; token_decimals: number }[];
}

function parseUsdLimit(raw: RawUsdLimit[] | undefined): UsdLimitPolicy | null {
  const l = raw?.[0];
  if (!l) return null;
  return {
    oracle: l.oracle,
    maxPerTxUsd: BigInt(l.max_per_tx_usd),
    maxPriceAge: Number(l.max_price_age),
    assets: l.assets.map((a) => ({
      token: a.token,
      feedAsset: a.feed_asset[0] === "Stellar" ? { type: "Stellar", address: String(a.feed_asset[1]) } : { type: "Other", symbol: String(a.feed_asset[1]) },
      tokenDecimals: Number(a.token_decimals),
    })),
  };
}

/** SEP-40 `Asset` enum: a vec of the variant symbol and its value. */
export function feedAssetScVal(a: FeedAsset): xdr.ScVal {
  return a.type === "Other"
    ? xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Other"), xdr.ScVal.scvSymbol(a.symbol)])
    : xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"), addr(a.address)]);
}

export interface OnchainPasskey {
  publicKey: Uint8Array;
  credentialId: Uint8Array;
  rpIdHash: Uint8Array;
}

interface RawPasskey {
  public_key: Uint8Array;
  credential_id: Uint8Array;
  rp_id_hash: Uint8Array;
}

export async function readPasskey(contractId: string): Promise<OnchainPasskey | null> {
  const raw = await view<RawPasskey | null | undefined>(contractId, "passkey");
  return raw
    ? { publicKey: new Uint8Array(raw.public_key), credentialId: new Uint8Array(raw.credential_id), rpIdHash: new Uint8Array(raw.rp_id_hash) }
    : null;
}

export function codeVersionOf(wasmHash: string): CodeVersion | null {
  if (wasmHash === config.accountWasmHash) return 5;
  return config.legacyAccountWasmHashes[wasmHash] ?? null;
}

export async function readAccount(contractId: string): Promise<AccountState> {
  const wasmHash = await wasmHashOf(contractId);
  const codeVersion = codeVersionOf(wasmHash);
  const verifiedCode = codeVersion !== null;
  if (codeVersion === null) {
    throw new Error(
      `Contract ${contractId} is not an AegisQ protected account (wasm ${wasmHash.slice(0, 12)}… does not match the reviewed build).`,
    );
  }
  const [pq, rawPolicy, frozen, spent, balance, usdc, passkey, rec] = await Promise.all([
    view<Uint8Array>(contractId, "pq_key"),
    view<RawPolicy>(contractId, "policy"),
    view<boolean>(contractId, "is_frozen"),
    view<bigint>(contractId, "spent_today", addr(config.xlmSacId)),
    view<bigint>(config.xlmSacId, "balance", addr(contractId)),
    view<bigint>(config.usdcSacId, "balance", addr(contractId)).catch(() => 0n),
    hasPasskey(codeVersion) ? readPasskey(contractId) : Promise.resolve(null),
    hasRecovery(codeVersion) ? readRecovery(contractId) : Promise.resolve({ recovery: null, pending: null }),
  ]);
  const pqPublicKey = new Uint8Array(pq);
  return {
    contractId,
    verifiedCode,
    wasmHash,
    codeVersion,
    securityMode: passkey ? "hybrid" : "quantum",
    passkey,
    pqKeyBytes: pqPublicKey.length,
    pqPublicKey,
    pqFingerprint: await fingerprint(pqPublicKey),
    policy: {
      version: Number(rawPolicy.version),
      allowedTokens: rawPolicy.allowed_tokens,
      maxPerTx: BigInt(rawPolicy.max_per_tx),
      dailyLimit: BigInt(rawPolicy.daily_limit),
      approvers: rawPolicy.approvers ?? [],
      approvalThreshold: Number(rawPolicy.approval_threshold ?? 0),
      usdLimit: parseUsdLimit(rawPolicy.usd_limit),
    },
    frozen,
    xlmBalance: BigInt(balance),
    usdcBalance: BigInt(usdc),
    spentToday: BigInt(spent),
    recovery: rec.recovery,
    pendingRecovery: rec.pending,
    fetchedAt: new Date().toISOString(),
  };
}

export function policyToScVal(p: OnchainPolicy, codeVersion: CodeVersion = 4): xdr.ScVal {
  // contracttype structs encode as maps with symbol keys sorted alphabetically.
  const entry = (k: string, val: xdr.ScVal) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val });
  if (codeVersion === 1) {
    if (p.approvers.length > 0 || p.approvalThreshold > 0) throw new Error("This account's code (v1) has no approval manager.");
    if (p.usdLimit) throw new Error("This account's code (v1) has no Reflector USD limit.");
    return xdr.ScVal.scvMap([
      entry("allowed_tokens", xdr.ScVal.scvVec(p.allowedTokens.map(addr))),
      entry("daily_limit", i128(p.dailyLimit)),
      entry("max_per_tx", i128(p.maxPerTx)),
      entry("version", xdr.ScVal.scvU32(p.version)),
    ]);
  }
  if (p.usdLimit && codeVersion < 4) throw new Error(`This account's code (v${codeVersion}) has no Reflector USD limit.`);
  const usd = p.usdLimit
    ? [
        xdr.ScVal.scvMap([
          entry(
            "assets",
            xdr.ScVal.scvVec(
              p.usdLimit.assets.map((a) =>
                xdr.ScVal.scvMap([
                  entry("feed_asset", feedAssetScVal(a.feedAsset)),
                  entry("token", addr(a.token)),
                  entry("token_decimals", xdr.ScVal.scvU32(a.tokenDecimals)),
                ]),
              ),
            ),
          ),
          entry("max_per_tx_usd", i128(p.usdLimit.maxPerTxUsd)),
          entry("max_price_age", nativeToScVal(BigInt(p.usdLimit.maxPriceAge), { type: "u64" })),
          entry("oracle", addr(p.usdLimit.oracle)),
        ]),
      ]
    : [];
  return xdr.ScVal.scvMap([
    entry("allowed_tokens", xdr.ScVal.scvVec(p.allowedTokens.map(addr))),
    entry("approval_threshold", xdr.ScVal.scvU32(p.approvalThreshold)),
    entry("approvers", xdr.ScVal.scvVec(p.approvers.map(addr))),
    entry("daily_limit", i128(p.dailyLimit)),
    entry("max_per_tx", i128(p.maxPerTx)),
    ...(codeVersion >= 4 ? [entry("usd_limit", xdr.ScVal.scvVec(usd))] : []),
    entry("version", xdr.ScVal.scvU32(p.version)),
  ]);
}

export const i128 = (v: bigint) => nativeToScVal(v, { type: "i128" });
