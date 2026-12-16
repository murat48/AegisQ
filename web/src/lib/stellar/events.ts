import { rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { config } from "@/lib/config";
import { addr, getServer } from "./client";

export type ActivityKind = "transfer_out" | "transfer_in" | "account_event" | "registry_update";

export interface LedgerActivity {
  id: string;
  kind: ActivityKind;
  ledger: number;
  at: string;
  txHash: string;
  summary: string;
  counterparty?: string;
  amount?: bigint;
  /** SAC id of the transferred asset (transfers only). */
  token?: string;
  /** Approval request id for req_* events of the account. */
  requestId?: number;
  source: "ledger";
}

const sym = (s: string) => xdr.ScVal.scvSymbol(s).toXDR("base64");
const native = (v: xdr.ScVal): unknown => {
  try {
    return scValToNative(v);
  } catch {
    return undefined;
  }
};

function amountOf(v: unknown): bigint | undefined {
  if (typeof v === "bigint") return v;
  if (v && typeof v === "object" && "amount" in v) return BigInt((v as { amount: bigint }).amount);
  return undefined;
}

/** Ledger sequence a getEvents paging cursor points at (its TOID's upper 32 bits). */
export function cursorLedger(cursor: string): number {
  const toid = cursor.split("-")[0];
  try {
    return Number(BigInt(toid) >> 32n);
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

type EventFilters = Parameters<rpc.Server["getEvents"]>[0]["filters"];

/** Ledgers per getEvents call: Stellar RPC scans at most this many per request. */
const CHUNK = 10_000;
const PAGE = 1_000;

/** [start, end) chunks covering [startLedger, endLedger), newest first. */
export function chunksNewestFirst(startLedger: number, endLedger: number, size = CHUNK): [number, number][] {
  const out: [number, number][] = [];
  for (let end = endLedger; end > startLedger; end -= size) out.push([Math.max(startLedger, end - size), end]);
  return out;
}

/**
 * getEvents over a whole ledger range. Stellar RPC scans at most 10,000
 * ledgers per call and returns a cursor even when it found nothing, so a
 * single call from a week back sees only the first ~14 hours. The range is
 * read in chunks, newest first, so the most recent events always come back.
 * A chunk the RPC refuses (e.g. -32001 "processing limit") is skipped and
 * reported through `partial` instead of failing the whole read.
 */
export async function scanEvents(
  filters: EventFilters,
  { startLedger, maxEvents = 2_000, concurrency = 4 }: { startLedger: number; maxEvents?: number; concurrency?: number },
): Promise<{ events: rpc.Api.EventResponse[]; partial: boolean }> {
  const server = getServer();
  const latest = (await server.getLatestLedger()).sequence + 1;
  const chunks = chunksNewestFirst(startLedger, latest);

  async function readChunk([from, to]: [number, number]): Promise<rpc.Api.EventResponse[]> {
    const chunk: rpc.Api.EventResponse[] = [];
    let res = await server.getEvents({ startLedger: from, endLedger: to, filters, limit: PAGE });
    chunk.push(...res.events);
    // A busy chunk: page through it with the cursor until its end.
    while (res.events.length === PAGE && res.cursor && cursorLedger(res.cursor) < to && chunk.length < maxEvents) {
      res = await server.getEvents({ cursor: res.cursor, filters, limit: PAGE });
      chunk.push(...res.events.filter((e) => e.ledger < to));
    }
    return chunk;
  }

  const events: rpc.Api.EventResponse[] = [];
  let partial = false;
  let failures = 0;
  let firstError: unknown = null;
  // Batches of chunks in parallel; batches newest first, so a cap drops the oldest.
  for (let i = 0; i < chunks.length; i += concurrency) {
    if (events.length >= maxEvents) {
      partial = true;
      break;
    }
    const settled = await Promise.allSettled(chunks.slice(i, i + concurrency).map(readChunk));
    for (const s of settled) {
      if (s.status === "fulfilled") events.push(...s.value);
      else {
        partial = true;
        failures++;
        firstError ??= s.reason;
      }
    }
  }
  // Every chunk refused: an outage, not a busy range.
  if (failures > 0 && failures === chunks.length) throw firstError;
  return { events, partial };
}

/** First ledger to scan for "the last week", inside the RPC retention window. */
export async function weekStartLedger(): Promise<number> {
  const health = await getServer().getHealth();
  return Math.max(health.oldestLedger + 1, health.latestLedger - 120_000);
}

/**
 * Ledger events within the RPC retention window (about 7 days on Testnet):
 * XLM and USDC transfers to/from the account, the account's own events, and registry
 * updates. Older history is not shown.
 */
export async function ledgerActivity(
  accountId: string,
  { transfers = true }: { /** Also scan XLM/USDC transfers (slow on older ranges). */ transfers?: boolean } = {},
): Promise<{ items: LedgerActivity[]; oldestLedger: number; partial: boolean }> {
  const startLedger = await weekStartLedger();
  const a = addr(accountId).toXDR("base64");
  // The account's and registry's own events are cheap to scan; SAC transfers by
  // topic are not, so they run as a separate scan that may come back partial.
  const [own, moves] = await Promise.all([
    scanEvents([{ type: "contract", contractIds: [accountId, config.registryId] }], { startLedger }),
    transfers
      ? scanEvents(
          [{ type: "contract", contractIds: [config.xlmSacId, config.usdcSacId], topics: [[sym("transfer"), a, "*", "**"], [sym("transfer"), "*", a, "**"]] }],
          { startLedger },
        )
      : Promise.resolve({ events: [], partial: false }),
  ]);
  const events = [...own.events, ...moves.events];
  const partial = own.partial || moves.partial;
  const items: LedgerActivity[] = events.map((e) => {
    const topics = e.topic.map(native);
    const value = native(e.value);
    const base = { id: e.id, ledger: e.ledger, at: e.ledgerClosedAt, txHash: e.txHash, source: "ledger" as const };
    const cid = String(e.contractId ?? "");
    if (cid === config.xlmSacId || cid === config.usdcSacId) {
      const out = topics[1] === accountId;
      const amount = amountOf(value);
      return {
        ...base,
        kind: out ? "transfer_out" : "transfer_in",
        counterparty: String(out ? topics[2] : topics[1]),
        amount,
        token: cid,
        summary: out ? "Protected payment sent" : "Incoming transfer",
      };
    }
    if (cid === config.registryId) {
      return { ...base, kind: "registry_update", counterparty: topics[1] ? String(topics[1]) : undefined, summary: `Registry ${String(topics[0])}` };
    }
    const name = String(topics[0]);
    const requestId = name.startsWith("req_") && topics[1] !== undefined ? Number(topics[1]) : undefined;
    const label: Record<string, string> = {
      policy: `Policy updated to v${String(value)}`,
      freeze: value ? "Account frozen by guardian" : "Account unfrozen",
      rotate: "ML-DSA key rotated",
      passkey: value ? "Passkey added (Hybrid mode)" : "Passkey removed (Quantum mode)",
      req_new: `Approval request #${requestId} opened`,
      req_appr: `Request #${requestId} approved by ${String(value).slice(0, 4)}…${String(value).slice(-4)}`,
      req_rej: `Request #${requestId} rejected by ${String(value).slice(0, 4)}…${String(value).slice(-4)}`,
      req_cncl: `Request #${requestId} cancelled by the owner`,
      req_exec: `Request #${requestId} executed`,
    };
    return {
      ...base,
      kind: "account_event",
      requestId,
      counterparty: name === "req_appr" || name === "req_rej" ? String(value) : undefined,
      summary: label[name] ?? `Account event ${name}`,
    };
  });
  items.sort((x, y) => y.ledger - x.ledger);
  return { items, oldestLedger: startLedger, partial };
}
