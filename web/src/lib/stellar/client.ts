import {
  Account,
  Address,
  Contract,
  rpc,
  scValToNative,
  TransactionBuilder,
  xdr,
  type Transaction,
} from "@stellar/stellar-sdk";
import { config } from "@/lib/config";

/** JSON-RPC errors from the SDK are plain objects; turn them into readable text. */
export function rpcErrorText(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (e && typeof e === "object") {
    const o = e as { message?: unknown; code?: unknown };
    if (typeof o.message === "string") return o.code !== undefined ? `${o.message} (RPC ${String(o.code)})` : o.message;
    try {
      return JSON.stringify(e);
    } catch {
      /* fall through */
    }
  }
  return String(e);
}

/** Temporary RPC conditions worth retrying (busy preflight queue, rate limit, network blip). */
export function isTransientRpcError(e: unknown): boolean {
  const code = e && typeof e === "object" ? (e as { code?: unknown }).code : undefined;
  if (code === -32004 || code === 429 || code === 503) return true;
  return /retry later|queue full|rate limit|too many requests|503|502|504|ECONNRESET|fetch failed|network ?error|timeout/i.test(rpcErrorText(e));
}

const RETRY_DELAYS_MS = [1_000, 2_000, 4_000, 8_000];

/**
 * Every RPC method retries temporary failures with backoff, and anything it
 * finally throws is an Error with a readable message. Retrying is safe: reads
 * are idempotent, and resending a signed transaction has the same hash.
 */
function resilient(s: rpc.Server): rpc.Server {
  return new Proxy(s, {
    get(target, prop, receiver) {
      const v = Reflect.get(target, prop, receiver);
      if (typeof v !== "function") return v;
      return async (...args: unknown[]) => {
        for (let attempt = 0; ; attempt++) {
          try {
            return await (v as (...a: unknown[]) => Promise<unknown>).apply(target, args);
          } catch (e) {
            if (attempt < RETRY_DELAYS_MS.length && isTransientRpcError(e)) {
              await new Promise((r) => setTimeout(r, RETRY_DELAYS_MS[attempt]));
              continue;
            }
            throw e instanceof Error ? e : new Error(rpcErrorText(e));
          }
        }
      };
    },
  });
}

let server: rpc.Server | null = null;
export function getServer(): rpc.Server {
  server ??= resilient(new rpc.Server(config.rpcUrl));
  return server;
}

/** Simulation needs a syntactically valid source; it is not charged or signed. */
const SIM_SOURCE = config.fixtureSafeAddress;

export function buildTx(source: Account, op: xdr.Operation, opts: { fee?: string; sorobanData?: xdr.SorobanTransactionData } = {}): Transaction {
  const b = new TransactionBuilder(source, { fee: opts.fee ?? "100", networkPassphrase: config.networkPassphrase })
    .addOperation(op)
    .setTimeout(300);
  if (opts.sorobanData) b.setSorobanData(opts.sorobanData);
  return b.build();
}

export class ChainError extends Error {
  constructor(message: string, readonly contractError: number | null = null) {
    super(message);
  }
}

/** Read-only contract call via simulation. */
export async function view<T = unknown>(contractId: string, method: string, ...args: xdr.ScVal[]): Promise<T> {
  const tx = buildTx(new Account(SIM_SOURCE, "0"), new Contract(contractId).call(method, ...args));
  const sim = await getServer().simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new ChainError(foreignErrorText(sim, contractId) ?? sim.error, contractErrorFrom(sim, contractId));
  if (!sim.result) throw new ChainError(`${method}: no result`);
  return scValToNative(sim.result.retval) as T;
}

export const addr = (a: string) => new Address(a).toScVal();

/** JSON view of SDK 17 XDR objects (bigint and bytes made printable). */
export function plain(o: unknown): unknown {
  return JSON.parse(
    JSON.stringify(o, (_k, v) =>
      typeof v === "bigint" ? v.toString() : v instanceof Uint8Array ? Array.from(v, (x) => x.toString(16).padStart(2, "0")).join("") : v,
    ),
  );
}

export interface EmittedError {
  /** Contract that emitted the error event (null if the host did not say). */
  contract: string | null;
  code: number;
  message: string | null;
}

/** All contract error events in diagnostic events / simulation output, innermost first as emitted. */
export function emittedErrors(source: unknown): EmittedError[] {
  const out: EmittedError[] = [];
  const walk = (o: unknown) => {
    if (Array.isArray(o)) return o.forEach(walk);
    if (!o || typeof o !== "object") return;
    const ev = (o as { event?: { contract_id?: string | null; body?: { v0?: { topics?: unknown[]; data?: unknown } } } }).event;
    const topics = ev?.body?.v0?.topics as { symbol?: string; error?: { contract?: number } }[] | undefined;
    if (topics && topics[0]?.symbol === "error" && typeof topics[1]?.error?.contract === "number") {
      const data = ev!.body!.v0!.data as { vec?: { string?: string }[]; string?: string } | undefined;
      out.push({ contract: ev!.contract_id ?? null, code: topics[1].error.contract, message: data?.vec?.[0]?.string ?? data?.string ?? null });
      return;
    }
    Object.values(o).forEach(walk);
  };
  walk(typeof source === "string" ? (() => { try { return JSON.parse(source); } catch { return null; } })() : plain(source));
  return out;
}

/**
 * Extracts a contract error code. With `contractId`, only errors emitted by that
 * contract count, so another contract's code (for example the token's #10
 * BalanceError) is never read as an AegisQ account error. The host wraps a
 * __check_auth error in Error(Auth, InvalidAction); the code is in the events.
 */
export function contractErrorFrom(source: unknown, contractId?: string): number | null {
  const errs = emittedErrors(source);
  if (contractId) return errs.find((e) => e.contract === contractId)?.code ?? null;
  if (errs.length) return errs[0].code;
  const s = typeof source === "string" ? source : JSON.stringify(plain(source));
  const m = /Error\(Contract, #(\d+)\)/.exec(s);
  return m ? Number(m[1]) : null;
}

/** Readable text for errors from contracts other than `contractId` (token, registry, …). */
export function foreignErrorText(source: unknown, contractId: string): string | null {
  const e = emittedErrors(source).find((x) => x.contract !== contractId);
  if (!e) return null;
  const who = e.contract === config.xlmSacId ? "XLM token contract" : e.contract === config.registryId ? "Security registry" : `Contract ${e.contract ?? "?"}`;
  return `${who}: ${e.message ?? "error"} (#${e.code})`;
}

export async function fundWithFriendbot(address: string): Promise<void> {
  const r = await fetch(`${config.friendbotUrl}/?addr=${encodeURIComponent(address)}`);
  if (!r.ok) {
    const body = await r.text();
    if (!body.includes("createAccountAlreadyExist")) throw new Error(`Friendbot failed (${r.status})`);
  }
}

export interface ClassicAccountInfo {
  exists: boolean;
  xlmBalance: bigint | null;
  /** Testnet USDC (config.usdcIssuer); null when the account has no USDC trustline. */
  usdcBalance: bigint | null;
}

/** Horizon's 7-decimal balance string in base units. */
const units7 = (s: string) => {
  const [w, f = ""] = s.split(".");
  return BigInt(w) * 10_000_000n + BigInt(f.padEnd(7, "0").slice(0, 7));
};

export async function classicAccount(address: string): Promise<ClassicAccountInfo> {
  const r = await fetch(`${config.horizonUrl}/accounts/${address}`);
  if (r.status === 404) return { exists: false, xlmBalance: null, usdcBalance: null };
  if (!r.ok) throw new Error(`Horizon ${r.status}`);
  const j = (await r.json()) as { balances: { asset_type: string; asset_code?: string; asset_issuer?: string; balance: string }[] };
  const native = j.balances.find((b) => b.asset_type === "native");
  const usdc = j.balances.find((b) => b.asset_code === "USDC" && b.asset_issuer === config.usdcIssuer);
  return { exists: true, xlmBalance: native ? units7(native.balance) : 0n, usdcBalance: usdc ? units7(usdc.balance) : null };
}

export async function networkInfo() {
  const s = getServer();
  const [net, health, ver] = await Promise.all([s.getNetwork(), s.getHealth(), s.getVersionInfo()]);
  return {
    passphrase: net.passphrase,
    protocolVersion: Number(net.protocolVersion),
    status: health.status,
    latestLedger: health.latestLedger,
    oldestLedger: health.oldestLedger,
    rpcVersion: ver.version,
  };
}
