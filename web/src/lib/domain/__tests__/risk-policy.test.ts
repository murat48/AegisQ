import { describe, expect, it } from "vitest";
import { previewPolicy, validatePolicyDraft, type OnchainPolicy } from "../policy";
import { aggregateRisk, recommendedAction, type RiskFinding } from "../risk";

const f = (p: Partial<RiskFinding>): RiskFinding => ({
  id: "x",
  title: "t",
  level: "LOW",
  enforcement: "advisory",
  explanation: "",
  source: "test",
  observedAt: "2026-01-01T00:00:00Z",
  ...p,
});

describe("aggregateRisk", () => {
  it("is UNKNOWN when the registry could not be checked, even if advisory checks look clean", () => {
    expect(aggregateRisk([f({ level: "LOW" })], false)).toBe("UNKNOWN");
  });
  it("reports the highest known level", () => {
    expect(aggregateRisk([f({ level: "LOW" }), f({ level: "MEDIUM" })], true)).toBe("MEDIUM");
    expect(aggregateRisk([f({ level: "UNKNOWN" }), f({ level: "CRITICAL" })], false)).toBe("CRITICAL");
  });
  it("on-chain HIGH/CRITICAL always means do not send", () => {
    expect(recommendedAction("LOW", [f({ level: "CRITICAL", enforcement: "onchain" })])).toBe("DO_NOT_SEND");
  });
  it("lookalike asks for address verification", () => {
    expect(recommendedAction("MEDIUM", [f({ id: "lookalike", level: "MEDIUM" })])).toBe("VERIFY_ADDRESS");
  });
});

const XLM = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const policy: OnchainPolicy = { version: 1, allowedTokens: [XLM], maxPerTx: 1_000n, dailyLimit: 1_500n, approvers: [], approvalThreshold: 0, usdLimit: null };
const base = { policy, frozen: false, token: XLM, amount: 10n, spentToday: 0n, liveRegistryLevel: null };

describe("previewPolicy mirrors __check_auth order", () => {
  it("allows a normal payment", () => expect(previewPolicy(base).code).toBeNull());
  it("frozen beats everything", () => expect(previewPolicy({ ...base, frozen: true, liveRegistryLevel: "CRITICAL" }).code).toBe(1));
  it("blocks attested recipients before limits", () =>
    expect(previewPolicy({ ...base, amount: 5_000n, liveRegistryLevel: "HIGH" }).code).toBe(4));
  it("does not block MEDIUM attestations", () => expect(previewPolicy({ ...base, liveRegistryLevel: "MEDIUM" }).code).toBeNull());
  it("per-tx threshold requires approval", () => expect(previewPolicy({ ...base, amount: 1_001n }).code).toBe(5));
  it("daily limit is cumulative", () => {
    expect(previewPolicy({ ...base, amount: 501n, spentToday: 1_000n }).code).toBe(6);
    expect(previewPolicy({ ...base, amount: 500n, spentToday: 1_000n }).code).toBeNull();
  });
  it("other tokens are refused", () => expect(previewPolicy({ ...base, token: "COTHER" }).code).toBe(3));
});

describe("validatePolicyDraft", () => {
  it("refuses a downgrade or same version", () => {
    expect(validatePolicyDraft({ ...policy }, policy).map((e) => e.field)).toContain("version");
  });
  it("refuses empty allowlist and inconsistent limits", () => {
    const errs = validatePolicyDraft({ version: 2, allowedTokens: [], maxPerTx: 10n, dailyLimit: 5n, approvers: [], approvalThreshold: 0, usdLimit: null }, policy).map((e) => e.field);
    expect(errs).toEqual(expect.arrayContaining(["allowedTokens", "dailyLimit"]));
  });
  it("accepts a valid upgrade", () => {
    expect(validatePolicyDraft({ ...policy, version: 2, maxPerTx: 2_000n, dailyLimit: 3_000n }, policy)).toEqual([]);
  });
});

describe("approver policy validation", () => {
  const A = "GDP32EETVM2INPR3TKXPSPOU3DYXYB6VQ7ZBHDVR564UZ64453PSOGOA";
  const B = "GBC6PVU7ZXFCFFNDDG3A57XIFI6ON7POQXUY62522OUW4JYTV4CDXXTD";
  const fields = (p: Partial<OnchainPolicy>) => validatePolicyDraft({ ...policy, version: 2, ...p }, policy).map((e) => e.field);
  it("accepts a threshold within the approver count", () => {
    expect(fields({ approvers: [A, B], approvalThreshold: 2 })).toEqual([]);
    expect(fields({ approvers: [A], approvalThreshold: 0 })).toEqual([]);
  });
  it("refuses a threshold above the approver count, duplicates and too many approvers", () => {
    expect(fields({ approvers: [A], approvalThreshold: 2 })).toContain("approvalThreshold");
    expect(fields({ approvers: [A, A], approvalThreshold: 1 })).toContain("approvers");
    expect(fields({ approvers: Array.from({ length: 11 }, (_, i) => `${A}${i}`), approvalThreshold: 1 })).toContain("approvers");
  });
});

describe("previewPolicy with a Reflector USD limit", () => {
  const usdPolicy: OnchainPolicy = {
    ...policy,
    usdLimit: { oracle: "CORACLE", maxPerTxUsd: 1_000n, maxPriceAge: 900, assets: [{ token: XLM, feedAsset: { type: "Other", symbol: "XLM" }, tokenDecimals: 7 }] },
  };
  const ub = { ...base, policy: usdPolicy };
  it("above the USD threshold requires approval", () =>
    expect(previewPolicy({ ...ub, usdQuote: { kind: "ok", usd: 1_001n, timestamp: 1 } })).toMatchObject({ code: 5, rule: "usd_threshold" }));
  it("at the threshold is allowed", () => expect(previewPolicy({ ...ub, usdQuote: { kind: "ok", usd: 1_000n, timestamp: 1 } }).code).toBeNull());
  it("a stale price fails closed", () => expect(previewPolicy({ ...ub, usdQuote: { kind: "error", code: 23 } }).code).toBe(23));
  it("no quote yet is not shown as safe", () => expect(previewPolicy(ub).code).toBe(22));
  it("XLM threshold is checked before the USD one", () =>
    expect(previewPolicy({ ...ub, amount: 1_001n, usdQuote: { kind: "ok", usd: 1n, timestamp: 1 } })).toMatchObject({ code: 5, rule: "max_per_tx" }));
  it("validates the USD limit", () => {
    const bad = { ...usdPolicy, version: 2, usdLimit: { ...usdPolicy.usdLimit!, maxPerTxUsd: 0n, maxPriceAge: 0 } };
    expect(validatePolicyDraft(bad, policy).filter((e) => e.field === "usdLimit")).toHaveLength(2);
  });
});
