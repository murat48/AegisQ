"use client";
import type { LocalEscrow } from "@/lib/escrow/types";
import { usePersistent } from "./persistent";

export type WorkspaceId = "personal" | "business";

export interface ProtectedAccountRef {
  contractId: string;
  label: string;
  /** As chosen at onboarding; the dashboard shows the mode read from the contract. */
  mode: "quantum" | "hybrid";
  /** Address was added by ID; its ML-DSA key may not be in this browser. */
  watchOnly: boolean;
  deployTx?: string;
  addedAt: string;
}

export interface TrustedRecipient {
  address: string;
  label: string;
  addedAt: string;
}

export type LogKind = "preflight_block" | "onchain_rejection" | "scan" | "user_report" | "policy_publish" | "freeze" | "passkey_added" | "passkey_removed" | "escrow" | "zk" | "recovery";

/** Records kept only in this browser. Always labelled off-chain in the UI. */
export interface OffchainLogEntry {
  id: string;
  at: string;
  kind: LogKind;
  accountId?: string;
  recipient?: string;
  amount?: bigint;
  contractError?: number | null;
  riskLevel?: string;
  txHash?: string;
  note?: string;
}

export interface TeamMember {
  id: string;
  name: string;
  role: "owner" | "approver" | "initiator";
  address?: string;
  addedAt: string;
}

const EMPTY: never[] = [];
const k = (ws: WorkspaceId, name: string) => `aegisq:${ws}:${name}`;

export function useWorkspaceId() {
  return usePersistent<WorkspaceId>("aegisq:workspace", "personal");
}

/**
 * How much the user knows about crypto wallets. It changes defaults and how
 * much is explained, never what the account enforces. Null until asked.
 */
export type Experience = "new" | "experienced";

export function useExperience() {
  return usePersistent<Experience | null>("aegisq:experience", null);
}

export function useAccounts(ws: WorkspaceId) {
  return usePersistent<ProtectedAccountRef[]>(k(ws, "accounts"), EMPTY);
}

export function useSelectedAccount(ws: WorkspaceId) {
  return usePersistent<string | null>(k(ws, "selected"), null);
}

export function useTrusted(ws: WorkspaceId) {
  return usePersistent<TrustedRecipient[]>(k(ws, "trusted"), EMPTY);
}

export function useOffchainLog(ws: WorkspaceId) {
  return usePersistent<OffchainLogEntry[]>(k(ws, "log"), EMPTY);
}

export function useTeam(ws: WorkspaceId) {
  return usePersistent<TeamMember[]>(k(ws, "team"), EMPTY);
}

/** Trustless Work escrows created from this browser (contract ids and our tx evidence). */
export function useEscrows(ws: WorkspaceId) {
  return usePersistent<LocalEscrow[]>(k(ws, "escrows"), EMPTY);
}

/**
 * A private approver group for one protected account. Commitments are public
 * within the group (members need them to build their Merkle path); the order is
 * the tree order and must match the gate's root.
 */
export interface ZkGroup {
  id: string;
  accountId: string;
  label: string;
  threshold: number;
  members: { label: string; commitment: string }[];
  gateId?: string;
  deployTx?: string;
  createdAt: string;
}

export function useZkGroups(ws: WorkspaceId) {
  return usePersistent<ZkGroup[]>(k(ws, "zk-groups"), EMPTY);
}

export function useOnboarding<T>(ws: WorkspaceId, fallback: T) {
  return usePersistent<T>(k(ws, "onboarding"), fallback);
}

export function newId(): string {
  return crypto.randomUUID();
}
