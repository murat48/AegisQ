/**
 * Testnet USDC plumbing for the escrow flow: trustlines, buying Testnet USDC on
 * the Testnet DEX with XLM, moving it into the protected account and reading
 * SAC balances. Testnet only; nothing here touches protected funds (the fee
 * key / wallet signs for itself only).
 */
import { Account, Asset, Keypair, Operation, TransactionBuilder, type xdr } from "@stellar/stellar-sdk";
import { config } from "@/lib/config";
import { formatAmount, parseAmount } from "@/lib/domain/amount";
import { i128 } from "@/lib/stellar/account";
import { addr, fundWithFriendbot, view } from "@/lib/stellar/client";
import { submitAsSource } from "@/lib/stellar/operations";
import { localSigner, type TxSigner } from "@/lib/stellar/signer";
import { Contract } from "@stellar/stellar-sdk";

export const USDC = () => new Asset("USDC", config.usdcIssuer);

/** SAC balance (base units) of any G… or C… address. */
export async function tokenBalance(token: string, address: string): Promise<bigint> {
  return BigInt(await view<bigint>(token, "balance", addr(address)));
}

interface HorizonAccount {
  sequence: string;
  balances: { asset_type: string; asset_code?: string; asset_issuer?: string; balance: string }[];
}

async function horizonAccount(address: string): Promise<HorizonAccount | null> {
  const r = await fetch(`${config.horizonUrl}/accounts/${address}`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`Horizon ${r.status}`);
  return (await r.json()) as HorizonAccount;
}

export async function hasUsdcTrustline(address: string): Promise<boolean> {
  const a = await horizonAccount(address);
  return !!a?.balances.some((b) => b.asset_code === "USDC" && b.asset_issuer === config.usdcIssuer);
}

/** Builds, signs (with the given signer) and submits a classic transaction through Horizon. */
export async function submitClassic(signer: TxSigner, ops: xdr.Operation[]): Promise<string> {
  const a = await horizonAccount(signer.publicKey);
  if (!a) throw new Error(`${signer.publicKey} does not exist on Testnet`);
  let b = new TransactionBuilder(new Account(signer.publicKey, a.sequence), { fee: "1000", networkPassphrase: config.networkPassphrase });
  for (const op of ops) b = b.addOperation(op);
  const tx = await signer.sign(b.setTimeout(120).build());
  const r = await fetch(`${config.horizonUrl}/transactions`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ tx: tx.toEnvelope().toXDR("base64") }),
  });
  const j = (await r.json()) as { hash?: string; extras?: { result_codes?: unknown } };
  if (!r.ok || !j.hash) throw new Error(`Horizon refused the transaction: ${JSON.stringify(j.extras?.result_codes ?? j).slice(0, 300)}`);
  return j.hash;
}

/** Best Testnet DEX quote for selling `xlm` (base units) into USDC (base units), or null if there is no path. */
export async function quoteXlmToUsdc(xlm: bigint): Promise<bigint | null> {
  const q = new URLSearchParams({
    source_asset_type: "native",
    source_amount: formatAmount(xlm, 7, { group: false }),
    destination_assets: `USDC:${config.usdcIssuer}`,
  });
  const r = await fetch(`${config.horizonUrl}/paths/strict-send?${q}`);
  if (!r.ok) return null;
  const j = (await r.json()) as { _embedded?: { records?: { destination_amount: string }[] } };
  const best = (j._embedded?.records ?? []).map((x) => parseAmount(x.destination_amount, 7)).filter((x) => x.ok).map((x) => (x.ok ? x.value : 0n));
  return best.length ? best.reduce((m, v) => (v > m ? v : m)) : null;
}

export interface UsdcTopUp {
  trustlineTx: string | null;
  swapTx: string;
  transferTx: string;
  received: bigint;
}

export interface UsdcSwap {
  trustlineTx: string | null;
  swapTx: string;
  /** USDC (base units) that actually arrived, measured on the SAC balance. */
  received: bigint;
}

/**
 * Testnet helper: a classic G… account (fee key, wallet or Cavos) adds a USDC
 * trustline if needed, then sells `xlm` for USDC to itself on the Testnet DEX
 * (path payment, strict send, at least 95% of the current quote). Signed by that
 * account; nothing is protected by AegisQ until it is moved into the account.
 */
export async function swapXlmToUsdc(signer: TxSigner, xlm: bigint, onStep?: (s: string) => void): Promise<UsdcSwap> {
  let trustlineTx: string | null = null;
  if (!(await hasUsdcTrustline(signer.publicKey))) {
    onStep?.("Adding a USDC trustline");
    trustlineTx = await submitClassic(signer, [Operation.changeTrust({ asset: USDC() })]);
  }
  const quote = await quoteXlmToUsdc(xlm);
  if (!quote) throw new Error("The Testnet DEX has no XLM→USDC path right now");
  const before = await tokenBalance(config.usdcSacId, signer.publicKey);
  onStep?.("Buying Testnet USDC on the Testnet DEX");
  const swapTx = await submitClassic(signer, [
    Operation.pathPaymentStrictSend({
      sendAsset: Asset.native(),
      sendAmount: formatAmount(xlm, 7, { group: false }),
      destination: signer.publicKey,
      destAsset: USDC(),
      destMin: formatAmount((quote * 95n) / 100n, 7, { group: false }),
      path: [],
    }),
  ]);
  const received = (await tokenBalance(config.usdcSacId, signer.publicKey)) - before;
  if (received <= 0n) throw new Error("The swap confirmed but no USDC arrived");
  return { trustlineTx, swapTx, received };
}

/**
 * Testnet helper: swaps `xlm` to USDC on the fee payer (see swapXlmToUsdc), then
 * transfers exactly what it received into the protected account through the USDC contract.
 */
export async function topUpUsdc(signer: TxSigner, accountId: string, xlm: bigint, onStep?: (s: string) => void): Promise<UsdcTopUp> {
  const { trustlineTx, swapTx, received } = await swapXlmToUsdc(signer, xlm, onStep);
  onStep?.("Transferring USDC into the protected account");
  const t = await submitAsSource(signer, new Contract(config.usdcSacId).call("transfer", addr(signer.publicKey), addr(accountId), i128(received)));
  if (t.status !== "SUCCESS") throw new Error(`USDC transfer failed (${t.hash})`);
  return { trustlineTx, swapTx, transferTx: t.hash, received };
}

/**
 * Testnet helper: creates a fresh receiver account with a USDC trustline
 * (Trustless Work requires one for every role). The secret is discarded:
 * funds released to it are only observable, not spendable.
 */
export async function createTestnetReceiver(): Promise<{ address: string; trustlineTx: string }> {
  const kp = Keypair.random();
  await fundWithFriendbot(kp.publicKey());
  const trustlineTx = await submitClassic(localSigner(kp, "Throwaway receiver"), [Operation.changeTrust({ asset: USDC() })]);
  return { address: kp.publicKey(), trustlineTx };
}
