/** Recovery-key timelocks offered in the app (seconds). The contract allows 120 s to 30 days. */
export const MIN_RECOVERY_DELAY = 120;
export const MAX_RECOVERY_DELAY = 30 * 86_400;

export const RECOVERY_DELAYS = [
  { seconds: 72 * 3_600, label: "72 hours", note: "Recommended: time to notice and cancel." },
  { seconds: 24 * 3_600, label: "24 hours", note: "Faster recovery, less time to react." },
  { seconds: 7 * 86_400, label: "7 days", note: "Slowest, safest for large balances." },
  { seconds: 120, label: "2 minutes", note: "Testnet demo only: too short to react in real use." },
] as const;

export const DEFAULT_RECOVERY_DELAY = RECOVERY_DELAYS[0].seconds;

/** "72 hours", "2 minutes", "1 day 6 hours". */
export function formatDelay(seconds: number): string {
  const d = Math.floor(seconds / 86_400);
  const h = Math.floor((seconds % 86_400) / 3_600);
  const m = Math.floor((seconds % 3_600) / 60);
  const s = seconds % 60;
  const plural = (n: number, u: string) => `${n} ${u}${n === 1 ? "" : "s"}`;
  if (d > 0 && h === 0 && m === 0 && s === 0) return d === 3 ? "72 hours" : plural(d, "day");
  if (d === 0 && h > 0 && m === 0 && s === 0) return plural(h, "hour");
  if (d === 0 && h === 0 && s === 0) return plural(m, "minute");
  const parts = [d && plural(d, "day"), h && plural(h, "hour"), m && plural(m, "minute"), s && plural(s, "second")].filter(Boolean);
  return parts.join(" ") || "0 seconds";
}

/** Time left until `unlockAt` (unix seconds), or null once it has passed. */
export function timeLeft(unlockAt: number, nowSeconds: number): string | null {
  const left = unlockAt - nowSeconds;
  return left > 0 ? formatDelay(left) : null;
}

/** File body for the offline recovery-key backup. Contains the secret seed. */
export function recoveryKeyFile(seedHex: string, fingerprint: string, delaySeconds: number, contractId?: string): string {
  return [
    "AegisQ recovery key (ML-DSA-65 seed) — KEEP OFFLINE, NEVER SHARE",
    contractId ? `Account: ${contractId}` : "Account: (address assigned at deployment)",
    `Public-key fingerprint: ${fingerprint}`,
    `Timelock: ${formatDelay(delaySeconds)}`,
    `Seed: ${seedHex}`,
    "",
    "Anyone with this seed can start replacing the account key. The current key",
    "can cancel during the timelock. Testnet prototype; not audited.",
    "",
  ].join("\n");
}

export function downloadText(name: string, body: string) {
  const url = URL.createObjectURL(new Blob([body], { type: "text/plain" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Runs `fn`, retrying while `isEarly(error)` says the ledger has not reached
 * the unlock time yet. The countdown uses this browser's clock, but the
 * contract compares against the last closed ledger's timestamp, which can lag
 * by a few seconds; finishing the moment the countdown ends hits #27
 * RecoveryLocked. Bounded: gives up with the last error after `attempts`.
 */
export async function retryWhileEarly<T>(
  fn: () => Promise<T>,
  isEarly: (e: unknown) => boolean,
  { attempts = 12, delayMs = 5_000, onWait }: { attempts?: number; delayMs?: number; onWait?: (attempt: number) => void } = {},
): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (!isEarly(e) || i >= attempts) throw e;
      onWait?.(i);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}
