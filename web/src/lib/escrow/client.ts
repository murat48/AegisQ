/**
 * Browser side of the Trustless Work integration. Calls go through
 * /api/escrow (which holds the API key); every unsigned transaction is checked
 * by `checkEscrowTx` before the role holder signs it, and every submission is
 * confirmed against Stellar RPC rather than trusting the API's word.
 */
import { config } from "@/lib/config";
import { formatAmount } from "@/lib/domain/amount";
import { getServer } from "@/lib/stellar/client";
import type { TxSigner } from "@/lib/stellar/signer";
import type { TwEscrow } from "./types";
import { checkEscrowTx, type EscrowTxAction, type Expectation } from "./verify";

export class TwApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function json<T>(r: Response): Promise<T> {
  const body = (await r.json().catch(() => ({}))) as { message?: unknown };
  if (!r.ok) {
    const m = typeof body.message === "string" ? body.message : JSON.stringify(body).slice(0, 300);
    throw new TwApiError(`Trustless Work: ${m} (${r.status})`, r.status);
  }
  return body as T;
}

export async function twConfigured(): Promise<boolean> {
  const r = await fetch("/api/escrow/config", { cache: "no-store" });
  return (await json<{ configured: boolean }>(r)).configured;
}

export async function getEscrows(ids: string[]): Promise<TwEscrow[]> {
  if (ids.length === 0) return [];
  const r = await fetch(`/api/escrow/escrows?ids=${ids.join(",")}`, { cache: "no-store" });
  return json<TwEscrow[]>(r);
}

async function post<T>(action: string, body: unknown): Promise<T> {
  const r = await fetch(`/api/escrow/${action}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return json<T>(r);
}

export interface EscrowTxResult {
  hash: string;
  ledger: number;
  feeChargedStroops: string;
  /** Set by Trustless Work for deployments. */
  contractId?: string;
}

/** Waits for the hash on Stellar RPC; the API's "SUCCESS" is not taken as proof. */
async function confirmOnChain(hash: string): Promise<{ ledger: number; fee: string }> {
  const server = getServer();
  for (let i = 0; i < 40; i++) {
    const r = await server.getTransaction(hash);
    if (r.status === "SUCCESS") {
      const fee = (r as unknown as { resultXdr?: { feeCharged?: bigint | string } }).resultXdr?.feeCharged;
      return { ledger: r.ledger, fee: fee !== undefined ? String(fee) : "?" };
    }
    if (r.status === "FAILED") throw new Error(`Transaction ${hash} failed on ledger ${r.ledger}`);
    await new Promise((res) => setTimeout(res, 1500));
  }
  throw new Error(`Transaction ${hash} not found after 60 s; check the explorer before retrying`);
}

/** Request → check → sign → submit through TW → confirm on-chain. */
export async function runEscrowTx(
  signer: TxSigner,
  action: EscrowTxAction,
  body: Record<string, unknown>,
  expectation: Expectation,
  onStep?: (s: "build" | "check" | "sign" | "submit" | "confirm") => void,
): Promise<EscrowTxResult> {
  onStep?.("build");
  const { unsignedTransaction } = await post<{ unsignedTransaction: string }>(action, body);
  onStep?.("check");
  const checked = checkEscrowTx(unsignedTransaction, expectation);
  onStep?.("sign");
  const signed = await signer.sign(checked.tx);
  const hash = Array.from(signed.hash(), (b) => b.toString(16).padStart(2, "0")).join("");
  onStep?.("submit");
  const res = await post<{ status?: string; message?: string; contractId?: string }>("send", { signedXdr: signed.toXDR() });
  if (res.status !== "SUCCESS") throw new Error(`Trustless Work did not submit the transaction: ${res.message ?? JSON.stringify(res).slice(0, 200)}`);
  onStep?.("confirm");
  const c = await confirmOnChain(hash);
  return { hash, ledger: c.ledger, feeChargedStroops: c.fee, contractId: res.contractId };
}

/** Body helpers matching the Trustless Work single-release API (amounts are human decimals). */
export const usdcHuman = (units: bigint) => Number(formatAmount(units, config.usdcDecimals, { group: false }));
