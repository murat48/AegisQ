"use client";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

export interface QueryState<T> {
  data: T | undefined;
  error: string | null;
  loading: boolean;
  /** ISO time of the last successful fetch. */
  updatedAt: string | null;
  refresh: () => void;
}

/** Minimal async query with optional polling. `key === null` disables it. */
export function useQuery<T>(key: string | null, fn: () => Promise<T>, opts: { refreshMs?: number } = {}): QueryState<T> {
  const [state, setState] = useState<{ key: string | null; data?: T; error: string | null; loading: boolean; updatedAt: string | null }>({
    key: null,
    error: null,
    loading: false,
    updatedAt: null,
  });
  const fnRef = useRef(fn);
  useEffect(() => {
    fnRef.current = fn;
  });
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    if (key === null) return;
    let cancelled = false;
    // Keep data from the same key while refetching (stale-while-revalidate).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setState((s) => (s.key === key ? { ...s, loading: true } : { key, error: null, loading: true, updatedAt: null }));
    fnRef
      .current()
      .then((data) => {
        if (!cancelled) setState({ key, data, error: null, loading: false, updatedAt: new Date().toISOString() });
      })
      .catch((e: unknown) => {
        if (!cancelled)
          setState((s) => ({ ...s, key, error: e instanceof Error ? e.message : String(e), loading: false }));
      });
    return () => {
      cancelled = true;
    };
  }, [key, tick]);

  useEffect(() => {
    if (key === null || !opts.refreshMs) return;
    const t = setInterval(refresh, opts.refreshMs);
    return () => clearInterval(t);
  }, [key, opts.refreshMs, refresh]);

  const same = state.key === key;
  return {
    data: same ? state.data : undefined,
    error: same ? state.error : null,
    loading: key !== null && (!same || state.loading),
    updatedAt: same ? state.updatedAt : null,
    refresh,
  };
}

export function useOnline(): boolean {
  return useSyncExternalStore(
    (l) => {
      window.addEventListener("online", l);
      window.addEventListener("offline", l);
      return () => {
        window.removeEventListener("online", l);
        window.removeEventListener("offline", l);
      };
    },
    () => navigator.onLine,
    () => true,
  );
}
