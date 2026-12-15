import { describe, expect, it } from "vitest";
import { config } from "@/lib/config";
import { assetOf, formatBalances, formatToken, PAY_ASSETS } from "../assets";

describe("pay assets", () => {
  it("knows XLM and USDC by their SAC ids", () => {
    expect(PAY_ASSETS.map((a) => a.code)).toEqual(["XLM", "USDC"]);
    expect(assetOf(config.xlmSacId)?.code).toBe("XLM");
    expect(assetOf(config.usdcSacId)?.code).toBe("USDC");
    expect(assetOf(config.usdcSacId)?.needsTrustline).toBe(true);
    expect(assetOf("CABC")).toBeNull();
  });

  it("formats amounts with the asset's code and decimals", () => {
    expect(formatToken(125_000_000n, config.xlmSacId)).toBe("12.5 XLM");
    expect(formatToken(5_000_000n, config.usdcSacId)).toBe("0.5 USDC");
    expect(formatToken(42n, "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSX")).toMatch(/^42 units of CDLZFC…$/);
  });

  it("formats XLM and USDC balances together, naming a missing trustline", () => {
    expect(formatBalances(1_000_000_000n, 45_000_000n)).toBe("100 XLM · 4.5 USDC");
    expect(formatBalances(1_000_000_000n, null)).toBe("100 XLM · no USDC trustline");
    expect(formatBalances(0n, 0n)).toBe("0 XLM · 0 USDC");
  });
});
