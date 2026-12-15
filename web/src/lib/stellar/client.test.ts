import { describe, expect, it } from "vitest";
import { contractErrorFrom, foreignErrorText } from "./client";

const ACCOUNT = "CDWLOTBOANB5AMAFNDXLNFV4TG63KHOKPXMAPGRRUWQMXRLQ3LBLD6EZ";
const SAC = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const errEvent = (contract: string, code: number, msg: string) => ({
  in_successful_contract_call: false,
  event: { contract_id: contract, type: "diagnostic", body: { v0: { topics: [{ symbol: "error" }, { error: { contract: code } }], data: { vec: [{ string: msg }] } } } },
});

describe("contract error attribution", () => {
  // Shape observed on Testnet for a SAC transfer with insufficient balance.
  const tokenFailure = { error: "HostError: Error(Contract, #10)", events: [errEvent(SAC, 10, "balance is not sufficient to spend")] };

  it("does not read another contract's code as an AegisQ account error", () => {
    expect(contractErrorFrom(tokenFailure, ACCOUNT)).toBeNull();
    expect(foreignErrorText(tokenFailure, ACCOUNT)).toBe("XLM token contract: balance is not sufficient to spend (#10)");
  });

  it("returns the account's own code", () => {
    const own = { events: [errEvent(ACCOUNT, 4, "")] };
    expect(contractErrorFrom(own, ACCOUNT)).toBe(4);
    expect(foreignErrorText(own, ACCOUNT)).toBeNull();
  });

  it("falls back to the host error string only without an account filter", () => {
    expect(contractErrorFrom("HostError: Error(Contract, #5)")).toBe(5);
    expect(contractErrorFrom("HostError: Error(Contract, #5)", ACCOUNT)).toBeNull();
  });
});
