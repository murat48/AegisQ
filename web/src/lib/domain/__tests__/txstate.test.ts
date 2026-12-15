import { describe, expect, it } from "vitest";
import { canonicalIntent, intentId, sameIntent } from "../intent";
import { txReducer, type TxState } from "../txstate";

const run = (events: Parameters<typeof txReducer>[1][]): TxState => events.reduce(txReducer, { phase: "idle" } as TxState);

describe("txReducer", () => {
  it("follows the happy path to confirmed", () => {
    const s = run([{ type: "start" }, { type: "simulate" }, { type: "sign" }, { type: "preflight" }, { type: "submit" }, { type: "submitted", hash: "ab" }, { type: "confirmed" }]);
    expect(s).toMatchObject({ phase: "confirmed", hash: "ab" });
  });
  it("cannot reach confirmed without a ledger submission", () => {
    expect(run([{ type: "start" }, { type: "confirmed" }]).phase).toBe("preparing");
    expect(run([{ type: "start" }, { type: "simulate" }, { type: "sign" }, { type: "preflight" }, { type: "confirmed" }]).phase).toBe("preflight");
  });
  it("ignores duplicate start while busy", () => {
    const s = run([{ type: "start" }, { type: "simulate" }, { type: "start" }]);
    expect(s.phase).toBe("simulating");
  });
  it("records preflight rejection with the contract error and no hash", () => {
    const s = run([{ type: "start" }, { type: "simulate" }, { type: "sign" }, { type: "preflight" }, { type: "rejected", error: "x", contractError: 4 }]);
    expect(s).toEqual({ phase: "preflight_rejected", error: "x", contractError: 4 });
  });
  it("reset is refused while in flight", () => {
    expect(run([{ type: "start" }, { type: "reset" }]).phase).toBe("preparing");
  });
});

describe("intent", () => {
  const i = { network: "Stellar Testnet", account: "CA", token: "CX", recipient: "GB", amount: 10n, policyVersion: 1 };
  it("any field change changes the intent id", async () => {
    const a = await intentId(i);
    expect(await intentId({ ...i, amount: 11n })).not.toBe(a);
    expect(await intentId({ ...i, policyVersion: 2 })).not.toBe(a);
    expect(await intentId({ ...i, recipient: "GC" })).not.toBe(a);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });
  it("canonical encoding is stable", () => {
    expect(canonicalIntent(i)).toBe("aegisq-intent-v1|Stellar Testnet|CA|CX|transfer|GB|10|1");
    expect(sameIntent(i, { ...i })).toBe(true);
  });
});
