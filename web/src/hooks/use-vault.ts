"use client";
import { useSyncExternalStore } from "react";
import { isUnlocked, subscribeVault, vaultExists, vaultSnapshot, vaultSummary } from "@/lib/keys/keystore";
import { useHydrated } from "@/lib/store/persistent";

export function useVault() {
  useSyncExternalStore(subscribeVault, vaultSnapshot, () => -1);
  const hydrated = useHydrated();
  return {
    hydrated,
    exists: hydrated && vaultExists(),
    unlocked: hydrated && isUnlocked(),
    summary: hydrated ? vaultSummary() : null,
  };
}
