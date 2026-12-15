"use client";
/**
 * Tiny localStorage-backed store usable with useSyncExternalStore. Values are
 * JSON; bigint is encoded as {"$big":"…"}. Non-secret data only: secrets go to
 * the encrypted vault (lib/keys/keystore).
 */
import { useCallback, useSyncExternalStore } from "react";

const cache = new Map<string, { raw: string | null; value: unknown }>();
const listeners = new Set<() => void>();

const replacer = (_k: string, v: unknown) => (typeof v === "bigint" ? { $big: v.toString() } : v);
const reviver = (_k: string, v: unknown) =>
  v && typeof v === "object" && "$big" in (v as object) ? BigInt((v as { $big: string }).$big) : v;

export function readKey<T>(key: string, fallback: T): T {
  if (typeof localStorage === "undefined") return fallback;
  const raw = localStorage.getItem(key);
  const hit = cache.get(key);
  if (hit && hit.raw === raw) return (hit.value as T) ?? fallback;
  let value: unknown = fallback;
  if (raw !== null) {
    try {
      value = JSON.parse(raw, reviver);
    } catch {
      value = fallback;
    }
  }
  cache.set(key, { raw, value });
  return value as T;
}

export function writeKey<T>(key: string, value: T): void {
  localStorage.setItem(key, JSON.stringify(value, replacer));
  listeners.forEach((l) => l());
}

export function removeKey(key: string): void {
  localStorage.removeItem(key);
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  const onStorage = () => l();
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(l);
    window.removeEventListener("storage", onStorage);
  };
}

export function usePersistent<T>(key: string, fallback: T): [T, (next: T | ((prev: T) => T)) => void] {
  const value = useSyncExternalStore(
    subscribe,
    () => readKey(key, fallback),
    () => fallback,
  );
  const set = useCallback(
    (next: T | ((prev: T) => T)) => {
      const prev = readKey(key, fallback);
      writeKey(key, typeof next === "function" ? (next as (p: T) => T)(prev) : next);
    },
    // fallback is expected to be a stable literal/constant
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key],
  );
  return [value, set];
}

/** True after hydration; use to avoid rendering localStorage data on the server. */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
}
