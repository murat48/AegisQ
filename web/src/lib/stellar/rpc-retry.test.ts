import { describe, expect, it } from "vitest";
import { isTransientRpcError, rpcErrorText } from "./client";

describe("RPC error handling", () => {
  it("reads JSON-RPC error objects", () => {
    expect(rpcErrorText({ code: -32004, message: "preflight queue full; retry later" })).toBe("preflight queue full; retry later (RPC -32004)");
    expect(rpcErrorText(new Error("x"))).toBe("x");
    expect(rpcErrorText({ a: 1 })).toBe('{"a":1}');
  });
  it("retries only temporary conditions", () => {
    expect(isTransientRpcError({ code: -32004, message: "preflight queue full; retry later" })).toBe(true);
    expect(isTransientRpcError(new TypeError("fetch failed"))).toBe(true);
    expect(isTransientRpcError(new Error("HostError: Error(Contract, #5)"))).toBe(false);
    expect(isTransientRpcError({ code: -32602, message: "invalid params" })).toBe(false);
  });
});
