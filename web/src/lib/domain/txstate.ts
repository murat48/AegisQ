/**
 * Transaction lifecycle. Success is only reachable from `pending` after the
 * ledger confirms. `preflight_rejected` means nothing was submitted.
 */
export type TxPhase =
  | "idle"
  | "preparing"
  | "simulating"
  | "awaiting_signature"
  | "preflight"
  | "submitting"
  | "pending"
  | "confirmed"
  | "failed"
  | "preflight_rejected";

export interface TxState {
  phase: TxPhase;
  hash?: string;
  error?: string;
  contractError?: number | null;
}

export type TxEvent =
  | { type: "start" }
  | { type: "simulate" }
  | { type: "sign" }
  | { type: "preflight" }
  | { type: "submit" }
  | { type: "submitted"; hash: string }
  | { type: "confirmed" }
  | { type: "failed"; error: string; contractError?: number | null }
  | { type: "rejected"; error: string; contractError?: number | null }
  | { type: "reset" };

const busy: TxPhase[] = ["preparing", "simulating", "awaiting_signature", "preflight", "submitting", "pending"];

export function isBusy(s: TxState): boolean {
  return busy.includes(s.phase);
}

export function txReducer(s: TxState, e: TxEvent): TxState {
  switch (e.type) {
    case "start":
      // Disallow duplicate submissions while one is in flight.
      return isBusy(s) ? s : { phase: "preparing" };
    case "simulate":
      return s.phase === "preparing" ? { ...s, phase: "simulating" } : s;
    case "sign":
      return s.phase === "simulating" ? { ...s, phase: "awaiting_signature" } : s;
    case "preflight":
      return s.phase === "awaiting_signature" || s.phase === "preparing" ? { ...s, phase: "preflight" } : s;
    case "submit":
      return s.phase === "preflight" || s.phase === "simulating" ? { ...s, phase: "submitting" } : s;
    case "submitted":
      return s.phase === "submitting" ? { ...s, phase: "pending", hash: e.hash } : s;
    case "confirmed":
      return s.phase === "pending" ? { ...s, phase: "confirmed" } : s;
    case "failed":
      return isBusy(s) ? { ...s, phase: "failed", error: e.error, contractError: e.contractError } : s;
    case "rejected":
      return s.phase === "preflight" || s.phase === "simulating"
        ? { phase: "preflight_rejected", error: e.error, contractError: e.contractError }
        : s;
    case "reset":
      return isBusy(s) ? s : { phase: "idle" };
  }
}

export const phaseLabel: Record<TxPhase, string> = {
  idle: "Not started",
  preparing: "Preparing transaction",
  simulating: "Simulating on Testnet",
  awaiting_signature: "Signing with ML-DSA-65 in this browser",
  preflight: "Checking signature and policy (enforcing simulation)",
  submitting: "Fee payer signs the network fee (approve it in your wallet or Cavos window), then submit",
  pending: "Waiting for ledger confirmation",
  confirmed: "Confirmed on ledger",
  failed: "Failed",
  preflight_rejected: "Rejected before submission",
};
