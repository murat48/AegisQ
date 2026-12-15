import { describe, expect, it } from "vitest";
import { amountAboveUsd, usdValue } from "./reflector";

// Values from the Rust tests (contracts/protected-account/src/test.rs): XLM at $0.12, 14 feed decimals.
const PRICE = 12_000_000_000_000n;

describe("Reflector valuation matches the contract formula", () => {
  it("computes usd7 like __check_auth", () => {
    expect(usdValue(1_000n, 7, PRICE, 14)).toBe(120n);
    expect(usdValue(8_000n, 7, PRICE, 14)).toBe(960n);
    expect(usdValue(9_000n, 7, PRICE, 14)).toBe(1_080n);
    expect(usdValue(8_334n, 7, PRICE, 14)).toBe(1_000n);
  });
  it("real Testnet scale: 100 XLM at $0.1239519 is $12.39519", () => {
    expect(usdValue(100_0000000n, 7, 12_395_190_349_614n, 14)).toBe(123_951_903n);
  });
  it("finds the smallest amount above a USD threshold", () => {
    const a = amountAboveUsd(1_000n, 7, PRICE, 14);
    expect(usdValue(a, 7, PRICE, 14)).toBeGreaterThan(1_000n);
    expect(usdValue(a - 1n, 7, PRICE, 14)).toBeLessThanOrEqual(1_000n);
  });
});
