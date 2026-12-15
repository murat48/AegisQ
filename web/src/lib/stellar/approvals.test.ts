import { describe, expect, it } from "vitest";
import { computeIntentHash, requestState, type PaymentRequest } from "./approvals";

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

describe("approval intent hash", () => {
  it("matches the contract's golden vector (contracts/protected-account intent_hash_golden_vector)", async () => {
    const h = await computeIntentHash({
      account: "CDWLOTBOANB5AMAFNDXLNFV4TG63KHOKPXMAPGRRUWQMXRLQ3LBLD6EZ",
      id: 7,
      token: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
      to: "GDP32EETVM2INPR3TKXPSPOU3DYXYB6VQ7ZBHDVR564UZ64453PSOGOA",
      amount: 1_500_000_000n,
      policyVersion: 3,
      expiresAt: 1_765_000_000,
    });
    expect(hex(h)).toBe("e8f85b76e589091d130787e5f7d1d568a66997e7e1ba6a7e2c9885ac6935fa3a");
  });

  it("changes when any intent field changes", async () => {
    const base = {
      account: "CDWLOTBOANB5AMAFNDXLNFV4TG63KHOKPXMAPGRRUWQMXRLQ3LBLD6EZ",
      id: 7,
      token: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
      to: "GDP32EETVM2INPR3TKXPSPOU3DYXYB6VQ7ZBHDVR564UZ64453PSOGOA",
      amount: 1_500_000_000n,
      policyVersion: 3,
      expiresAt: 1_765_000_000,
    };
    const ref = hex(await computeIntentHash(base));
    for (const patch of [{ amount: 1_500_000_001n }, { id: 8 }, { policyVersion: 4 }, { expiresAt: 1_765_000_001 }]) {
      expect(hex(await computeIntentHash({ ...base, ...patch }))).not.toBe(ref);
    }
  });
});

describe("request state", () => {
  const r: PaymentRequest = {
    id: 1, token: "T", to: "R", amount: 1n, policyVersion: 2, createdAt: 100, expiresAt: 200,
    intentHashHex: "", approvals: ["A", "B", "X"], status: "pending", intentVerified: true,
  };
  it("counts only approvers in the active policy", () => {
    expect(requestState(r, 150, 2, 2, ["A", "C"]).executable).toBe(false);
    expect(requestState(r, 150, 2, 2, ["A", "B"]).executable).toBe(true);
  });
  it("is closed when expired, superseded by a policy change, or not pending", () => {
    expect(requestState(r, 200, 2, 1, ["A"]).open).toBe(false);
    expect(requestState(r, 150, 3, 1, ["A"]).stalePolicy).toBe(true);
    expect(requestState({ ...r, status: "executed" }, 150, 2, 1, ["A"]).open).toBe(false);
  });
});
