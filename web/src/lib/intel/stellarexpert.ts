import "server-only";
import { StrKey } from "@stellar/stellar-sdk";
import type { DirectoryResult } from "./types";

export type { DirectoryResult };

/**
 * StellarExpert public directory lookup (https://api.stellar.expert/explorer/directory/{address}).
 * The directory labels public-network (mainnet) addresses. On Testnet the same
 * key may belong to someone else, so the result is advisory context only.
 */

const TTL_MS = 15 * 60 * 1000;

export async function lookupDirectory(address: string): Promise<DirectoryResult> {
  const fetchedAt = new Date();
  const base = {
    source: "StellarExpert public directory" as const,
    network: "public" as const,
    tags: [] as string[],
    fetchedAt: fetchedAt.toISOString(),
    expiresAt: new Date(fetchedAt.getTime() + TTL_MS).toISOString(),
  };
  if (!StrKey.isValidEd25519PublicKey(address) && !StrKey.isValidContract(address)) {
    return { ...base, status: "unavailable", error: "invalid address" };
  }
  try {
    const r = await fetch(`https://api.stellar.expert/explorer/directory/${address}`, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });
    if (r.status === 404) return { ...base, status: "not_listed" };
    if (!r.ok) return { ...base, status: "unavailable", error: `HTTP ${r.status}` };
    const j = (await r.json()) as { name?: string; domain?: string | null; tags?: string[] };
    return { ...base, status: "listed", name: j.name, domain: j.domain ?? null, tags: Array.isArray(j.tags) ? j.tags : [] };
  } catch (e) {
    return { ...base, status: "unavailable", error: e instanceof Error ? e.message : "request failed" };
  }
}
