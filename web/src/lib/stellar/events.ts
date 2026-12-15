import { scValToNative, xdr } from "@stellar/stellar-sdk";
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

/**
 * Ledger events within the RPC retention window (about 7 days on Testnet):
 * XLM and USDC transfers to/from the account, the account's own events, and registry
 * updates. Older history is not shown.
 */
export async function ledgerActivity(accountId: string): Promise<{ items: LedgerActivity[]; oldestLedger: number }> {
  const server = getServer();
  const health = await server.getHealth();
  const startLedger = Math.max(health.oldestLedger + 1, health.latestLedger - 120_000);
  const a = addr(accountId).toXDR("base64");
  const res = await server.getEvents({
    startLedger,
    filters: [
      { type: "contract", contractIds: [config.xlmSacId, config.usdcSacId], topics: [[sym("transfer"), a, "*", "**"], [sym("transfer"), "*", a, "**"]] },
      { type: "contract", contractIds: [accountId] },
      { type: "contract", contractIds: [config.registryId] },
    ],
    limit: 200,
  });
  const items: LedgerActivity[] = res.events.map((e) => {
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
  return { items, oldestLedger: startLedger };
}
