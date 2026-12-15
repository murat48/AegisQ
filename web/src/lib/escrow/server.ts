import "server-only";
import { StrKey } from "@stellar/stellar-sdk";

/**
 * Server-side client for the Trustless Work REST API (Testnet only).
 *
 * The API key never reaches the browser: the browser calls /api/escrow/<action>,
 * which forwards only the allowlisted single-release endpoints below. The API
 * returns unsigned transactions; signing happens in the browser after the
 * transaction has been checked (src/lib/escrow/verify.ts).
 */
export const TW_TESTNET_API = "https://dev.api.trustlesswork.com";

export const POST_ACTIONS = {
  deploy: "/deployer/single-release",
  status: "/escrow/single-release/change-milestone-status",
  approve: "/escrow/single-release/approve-milestone",
  release: "/escrow/single-release/release-funds",
  dispute: "/escrow/single-release/dispute-escrow",
  resolve: "/escrow/single-release/resolve-dispute",
  send: "/helper/send-transaction",
} as const;

export type PostAction = keyof typeof POST_ACTIONS;

export function isPostAction(a: string): a is PostAction {
  return Object.prototype.hasOwnProperty.call(POST_ACTIONS, a);
}

function apiBase(): string {
  const url = process.env.TRUSTLESS_WORK_API_URL?.trim() || TW_TESTNET_API;
  // Testnet only: refuse a configured mainnet endpoint.
  if (!/^https:\/\/dev\.api\.trustlesswork\.com\/?$/.test(url)) {
    throw new TwConfigError("TRUSTLESS_WORK_API_URL must be the Testnet API (https://dev.api.trustlesswork.com)");
  }
  return url.replace(/\/$/, "");
}

export class TwConfigError extends Error {}

export function apiKey(): string | null {
  const k = process.env.TRUSTLESS_WORK_API_KEY?.trim();
  return k ? k : null;
}

export function twConfigured(): boolean {
  return apiKey() !== null;
}

export interface TwResponse {
  status: number;
  body: unknown;
}

async function call(method: "GET" | "POST", path: string, body?: unknown): Promise<TwResponse> {
  const key = apiKey();
  if (!key) throw new TwConfigError("Trustless Work API key is not configured (TRUSTLESS_WORK_API_KEY in web/.env.local)");
  const res = await fetch(apiBase() + path, {
    method,
    headers: { "content-type": "application/json", "x-api-key": key },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  let parsed: unknown = text;
  try {
    parsed = JSON.parse(text);
  } catch {
    /* keep text */
  }
  return { status: res.status, body: parsed };
}

export function twPost(action: PostAction, body: unknown): Promise<TwResponse> {
  return call("POST", POST_ACTIONS[action], body);
}

/** Reads escrows by contract id, with Trustless Work's on-chain consistency check. */
export function twGetEscrows(contractIds: string[]): Promise<TwResponse> {
  const ids = contractIds.filter((id) => StrKey.isValidContract(id));
  if (ids.length === 0 || ids.length !== contractIds.length || ids.length > 20) {
    return Promise.resolve({ status: 400, body: { message: "contractIds must be 1-20 valid C… addresses" } });
  }
  const qs = ids.map((id) => `contractIds[]=${id}`).join("&");
  return call("GET", `/helper/get-escrow-by-contract-ids?${qs}&validateOnChain=true`);
}
