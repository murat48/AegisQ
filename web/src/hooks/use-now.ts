"use client";
import { useSyncExternalStore } from "react";

let now = 0;
const subs = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;

function subscribe(l: () => void) {
  subs.add(l);
  if (!timer) {
    now = Date.now();
    timer = setInterval(() => {
      now = Date.now();
      subs.forEach((s) => s());
    }, 1000);
  }
  return () => {
    subs.delete(l);
    if (subs.size === 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}

/** Current time in ms, ticking each second on the client; 0 during SSR. */
export function useNow(): number {
  return useSyncExternalStore(subscribe, () => (now === 0 ? (now = Date.now()) : now), () => 0);
}

export function relativeTime(iso: string, nowMs: number): string {
  if (nowMs === 0) return "";
  const diff = Math.round((nowMs - new Date(iso).getTime()) / 1000);
  const abs = Math.abs(diff);
  const unit = abs < 60 ? [abs, "s"] : abs < 3600 ? [Math.round(abs / 60), "min"] : abs < 86400 ? [Math.round(abs / 3600), "h"] : [Math.round(abs / 86400), "d"];
  return diff >= 0 ? `${unit[0]} ${unit[1]} ago` : `in ${unit[0]} ${unit[1]}`;
}
