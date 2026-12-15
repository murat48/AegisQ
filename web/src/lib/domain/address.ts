import { StrKey } from "@stellar/stellar-sdk";

export type AddressKind = "account" | "contract";
export type AddressCheck =
  | { ok: true; kind: AddressKind; address: string }
  | { ok: false; error: string };

/** Validates a full G… or C… address (checksum included). Muxed (M…) is refused. */
export function checkAddress(raw: string): AddressCheck {
  const a = raw.trim();
  if (a.length === 0) return { ok: false, error: "Enter the full destination address" };
  if (a.startsWith("M")) return { ok: false, error: "Muxed addresses are not supported; use the base G… address" };
  if (StrKey.isValidEd25519PublicKey(a)) return { ok: true, kind: "account", address: a };
  if (StrKey.isValidContract(a)) return { ok: true, kind: "contract", address: a };
  if (a.startsWith("S")) return { ok: false, error: "This looks like a SECRET key. Never paste secret keys here." };
  return { ok: false, error: "Not a valid Stellar address (checksum or length is wrong)" };
}

export interface AddressComparison {
  trusted: string;
  proposed: string;
  identical: boolean;
  prefixMatch: number;
  suffixMatch: number;
  /** Indices where the two addresses differ (same-length addresses only). */
  diffIndices: number[];
  /** Looks alike at a glance but is a different address. */
  lookalike: boolean;
}

/**
 * Address-poisoning heuristic: attackers pick addresses that share the first and
 * last characters wallets usually display. Similarity is a warning, never proof.
 */
export function compareAddresses(trusted: string, proposed: string, edge = 4): AddressComparison {
  let prefixMatch = 0;
  while (prefixMatch < Math.min(trusted.length, proposed.length) && trusted[prefixMatch] === proposed[prefixMatch]) {
    prefixMatch++;
  }
  let suffixMatch = 0;
  while (
    suffixMatch < Math.min(trusted.length, proposed.length) - prefixMatch &&
    trusted[trusted.length - 1 - suffixMatch] === proposed[proposed.length - 1 - suffixMatch]
  ) {
    suffixMatch++;
  }
  const diffIndices: number[] = [];
  if (trusted.length === proposed.length) {
    for (let i = 0; i < trusted.length; i++) if (trusted[i] !== proposed[i]) diffIndices.push(i);
  }
  const identical = trusted === proposed;
  // The type prefix (G/C) is always shared, so require edge+1 leading characters.
  const lookalike = !identical && (prefixMatch >= edge + 1 || suffixMatch >= edge);
  return { trusted, proposed, identical, prefixMatch, suffixMatch, diffIndices, lookalike };
}

export function findLookalikes(proposed: string, trusted: string[]): AddressComparison[] {
  return trusted
    .map((t) => compareAddresses(t, proposed))
    .filter((c) => c.lookalike)
    .sort((a, b) => b.prefixMatch + b.suffixMatch - (a.prefixMatch + a.suffixMatch));
}

export function shortAddress(a: string, n = 6): string {
  return a.length <= n * 2 + 1 ? a : `${a.slice(0, n)}…${a.slice(-n)}`;
}
