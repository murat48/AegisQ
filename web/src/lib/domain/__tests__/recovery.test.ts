import { describe, expect, it } from "vitest";
import { formatDelay, MAX_RECOVERY_DELAY, MIN_RECOVERY_DELAY, RECOVERY_DELAYS, recoveryKeyFile, retryWhileEarly, timeLeft } from "../recovery";

describe("recovery helpers", () => {
  it("offers only delays the contract accepts", () => {
    for (const d of RECOVERY_DELAYS) {
      expect(d.seconds).toBeGreaterThanOrEqual(MIN_RECOVERY_DELAY);
      expect(d.seconds).toBeLessThanOrEqual(MAX_RECOVERY_DELAY);
    }
  });
  it("formats delays", () => {
    expect(formatDelay(72 * 3600)).toBe("72 hours");
    expect(formatDelay(86_400)).toBe("1 day");
    expect(formatDelay(7 * 86_400)).toBe("7 days");
    expect(formatDelay(120)).toBe("2 minutes");
    expect(formatDelay(3_600)).toBe("1 hour");
    expect(formatDelay(90_061)).toBe("1 day 1 hour 1 minute 1 second");
  });
  it("counts down and stops at the unlock time", () => {
    expect(timeLeft(1_000, 880)).toBe("2 minutes");
    expect(timeLeft(1_000, 1_000)).toBeNull();
  });
  it("puts the seed, fingerprint and timelock in the backup file", () => {
    const f = recoveryKeyFile("ab".repeat(32), "1234 5678", 120, "CABC");
    expect(f).toContain(`Seed: ${"ab".repeat(32)}`);
    expect(f).toContain("Public-key fingerprint: 1234 5678");
    expect(f).toContain("Timelock: 2 minutes");
    expect(f).toContain("Account: CABC");
  });
});

describe("retryWhileEarly", () => {
  const early = new Error("early");
  const isEarly = (e: unknown) => e === early;

  it("retries while the ledger is early, then returns", async () => {
    let calls = 0;
    const waits: number[] = [];
    const out = await retryWhileEarly(
      async () => {
        calls++;
        if (calls < 3) throw early;
        return "done";
      },
      isEarly,
      { delayMs: 1, onWait: (i) => waits.push(i) },
    );
    expect(out).toBe("done");
    expect(calls).toBe(3);
    expect(waits).toEqual([1, 2]);
  });

  it("does not retry other errors", async () => {
    let calls = 0;
    const other = new Error("other");
    await expect(
      retryWhileEarly(async () => {
        calls++;
        throw other;
      }, isEarly, { delayMs: 1 }),
    ).rejects.toBe(other);
    expect(calls).toBe(1);
  });

  it("gives up after the attempt limit with the last error", async () => {
    let calls = 0;
    await expect(
      retryWhileEarly(async () => {
        calls++;
        throw early;
      }, isEarly, { attempts: 4, delayMs: 1 }),
    ).rejects.toBe(early);
    expect(calls).toBe(4);
  });
});
