import { describe, expect, it, vi } from "vitest";
import { currentGesture, subscribeGesture, withUserGesture } from "./gesture";

describe("withUserGesture", () => {
  it("runs only after confirm, from the confirm call", async () => {
    const run = vi.fn(async () => "signed");
    const seen = vi.fn();
    const off = subscribeGesture(seen);
    const p = withUserGesture("Albedo", run);
    expect(run).not.toHaveBeenCalled();
    expect(currentGesture()?.walletName).toBe("Albedo");
    currentGesture()!.confirm();
    expect(run).toHaveBeenCalledTimes(1);
    expect(currentGesture()).toBeNull();
    await expect(p).resolves.toBe("signed");
    expect(seen).toHaveBeenCalled();
    off();
  });

  it("rejects on cancel and never runs", async () => {
    const run = vi.fn(async () => "signed");
    const p = withUserGesture("Albedo", run);
    currentGesture()!.cancel();
    await expect(p).rejects.toThrow(/cancelled/);
    expect(run).not.toHaveBeenCalled();
  });

  it("a newer request cancels the older one", async () => {
    const first = withUserGesture("Albedo", async () => 1);
    const second = withUserGesture("Albedo", async () => 2);
    await expect(first).rejects.toThrow(/cancelled/);
    currentGesture()!.confirm();
    await expect(second).resolves.toBe(2);
  });
});
