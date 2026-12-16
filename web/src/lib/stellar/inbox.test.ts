import { describe, expect, it } from "vitest";
import type { PaymentRequest } from "./approvals";
import { cursorLedger } from "./events";
import { selectInbox } from "./inbox";

const req = (p: Partial<PaymentRequest> = {}): PaymentRequest => ({
  id: 1,
  token: "T",
  to: "R",
  amount: 2_000_000_000n,
  policyVersion: 3,
  createdAt: 100,
  expiresAt: 1_000,
  intentHashHex: "ab",
  approvals: [],
  status: "pending",
  intentVerified: true,
  ...p,
});
const policy = { version: 3, approvers: ["A", "B", "C"], threshold: 2 };

describe("approver inbox selection", () => {
  it("lists an open request for a listed approver, with what each address may still do", () => {
    const out = selectInbox([{ account: "ACC", request: req({ approvals: ["A"] }), policy }], ["A", "B", "Z"], 500);
    expect(out).toHaveLength(1);
    expect(out[0].canApprove).toEqual(["B"]);
    expect(out[0].approvedBy).toEqual(["A"]);
    expect(out[0].validApprovals).toBe(1);
  });

  it("skips accounts that do not list any of the addresses", () => {
    expect(selectInbox([{ account: "ACC", request: req(), policy }], ["Z"], 500)).toEqual([]);
  });

  it("skips expired, executed, stale-policy and unverified requests", () => {
    const entries = [
      req({ id: 1, expiresAt: 400 }),
      req({ id: 2, status: "executed" }),
      req({ id: 3, policyVersion: 2 }),
      req({ id: 4, intentVerified: false }),
    ].map((request) => ({ account: "ACC", request, policy }));
    expect(selectInbox(entries, ["A"], 500)).toEqual([]);
  });

  it("puts the newest request first", () => {
    const out = selectInbox(
      [
        { account: "X", request: req({ id: 1, createdAt: 100 }), policy },
        { account: "Y", request: req({ id: 1, createdAt: 300 }), policy },
      ],
      ["A"],
      500,
    );
    expect(out.map((o) => o.account)).toEqual(["Y", "X"]);
  });
});

describe("event paging cursor", () => {
  it("reads the ledger from the cursor's TOID", () => {
    // Testnet cursor observed for a scan that ended at ledger 6,275,585.
    expect(cursorLedger("0026953432338268159-4294967295")).toBe(6_275_584);
  });
  it("treats an unreadable cursor as the end", () => {
    expect(cursorLedger("nope")).toBe(Number.POSITIVE_INFINITY);
  });
});

describe("event scan chunks", () => {
  it("covers the range newest first without gaps or overlap", async () => {
    const { chunksNewestFirst } = await import("./events");
    expect(chunksNewestFirst(100, 25_100, 10_000)).toEqual([
      [15_100, 25_100],
      [5_100, 15_100],
      [100, 5_100],
    ]);
    expect(chunksNewestFirst(100, 100)).toEqual([]);
  });
});
