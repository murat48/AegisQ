/**
 * Canonical transfer intent. The intent id is a UI cross-reference (sha256 of a
 * canonical encoding). The cryptographic binding is the Soroban authorization
 * payload that the ML-DSA signature covers: network, nonce, expiry, account
 * address and the full invocation (token, from, to, amount).
 */
export interface TransferIntent {
  network: string;
  account: string;
  token: string;
  recipient: string;
  amount: bigint;
  policyVersion: number;
}

export function canonicalIntent(i: TransferIntent): string {
  return ["aegisq-intent-v1", i.network, i.account, i.token, "transfer", i.recipient, i.amount.toString(), String(i.policyVersion)].join("|");
}

export async function intentId(i: TransferIntent): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonicalIntent(i))));
  return Array.from(d, (x) => x.toString(16).padStart(2, "0")).join("");
}

export function sameIntent(a: TransferIntent, b: TransferIntent): boolean {
  return canonicalIntent(a) === canonicalIntent(b);
}
