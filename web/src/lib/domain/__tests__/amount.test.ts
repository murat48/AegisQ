import { describe, expect, it } from "vitest";
import { formatAmount, formatXlm, parseAmount } from "../amount";

describe("parseAmount", () => {
  it("parses exact decimal amounts into base units without floating point", () => {
    expect(parseAmount("0.1", 7)).toEqual({ ok: true, value: 1_000_000n });
    expect(parseAmount("100", 7)).toEqual({ ok: true, value: 1_000_000_000n });
    expect(parseAmount("0.0000001", 7)).toEqual({ ok: true, value: 1n });
    // 0.1 + 0.2 style float error cannot occur
    expect(parseAmount("12345678901.2345678", 7)).toEqual({ ok: true, value: 123456789012345678n });
  });
  it("rejects too many decimals, zero, negatives and junk", () => {
    expect(parseAmount("0.00000001", 7).ok).toBe(false);
    expect(parseAmount("0", 7).ok).toBe(false);
    expect(parseAmount("-1", 7).ok).toBe(false);
    expect(parseAmount("1e5", 7).ok).toBe(false);
    expect(parseAmount("1,5", 7).ok).toBe(false);
    expect(parseAmount("", 7).ok).toBe(false);
  });
  it("rejects values above i128", () => {
    expect(parseAmount("9".repeat(40), 7).ok).toBe(false);
  });
});

describe("formatAmount", () => {
  it("round-trips exactly", () => {
    for (const s of ["0.0000001", "1", "1234.5", "99999999999.9999999"]) {
      const p = parseAmount(s, 7);
      if (!p.ok) throw new Error(s);
      expect(formatAmount(p.value, 7, { group: false })).toBe(s);
    }
  });
  it("groups thousands and labels XLM", () => {
    expect(formatXlm(12_345_678_900_000n)).toBe("1,234,567.89 XLM");
    expect(formatAmount(-5n, 7)).toBe("-0.0000005");
  });
});
