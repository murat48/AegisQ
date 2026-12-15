/** Trustless Work single-release escrow, as returned by the API, and its derived AegisQ state. */

export interface TwRoles {
  approver: string;
  serviceProvider: string;
  platformAddress: string;
  releaseSigner: string;
  disputeResolver: string;
  receiver: string;
}

export interface TwMilestone {
  description: string;
  status: string;
  evidence: string;
  approved: boolean;
}

export interface TwEscrow {
  contractId: string;
  title: string;
  description: string;
  engagementId: string;
  /** Human amount (e.g. 2 = 2 USDC). */
  amount: number;
  platformFee: number;
  roles: TwRoles;
  flags?: { disputed: boolean; released: boolean; resolved: boolean };
  milestones: TwMilestone[];
  trustline: { address: string; contractId?: string; symbol?: string };
  balance?: number;
  inconsistencies?: { inconsistencyFound: boolean; message: string };
}

/** What this browser remembers about an escrow it created (off-chain, labelled as such). */
export interface LocalEscrow {
  contractId: string;
  accountId: string;
  title: string;
  /** Escrow amount in USDC base units (7 decimals), as a decimal string. */
  amountUnits: string;
  receiver: string;
  createdAt: string;
  events: EscrowEvent[];
}

export type EscrowEventKind = "deployed" | "funded" | "delivered" | "approved" | "released" | "disputed" | "resolved";

export interface EscrowEvent {
  kind: EscrowEventKind;
  hash: string;
  at: string;
  note?: string;
}

export type EscrowPhase =
  | "requested" // deployed, nothing funded
  | "partially_funded"
  | "funded"
  | "released"
  | "disputed"
  | "resolved";

/**
 * Phase from Trustless Work's flags (validated on-chain by TW) and our own
 * on-chain read of the escrow's token balance. Funding is the token balance:
 * the escrow contract records no other funding state.
 */
export function escrowPhase(flags: TwEscrow["flags"] | undefined, balanceUnits: bigint, amountUnits: bigint): EscrowPhase {
  if (flags?.resolved) return "resolved";
  if (flags?.released) return "released";
  if (flags?.disputed) return "disputed";
  if (balanceUnits >= amountUnits) return "funded";
  if (balanceUnits > 0n) return "partially_funded";
  return "requested";
}

export const phaseLabel: Record<EscrowPhase, string> = {
  requested: "Requested (not funded)",
  partially_funded: "Partially funded",
  funded: "Funded",
  released: "Released",
  disputed: "Disputed",
  resolved: "Resolved by dispute resolver",
};

/** Trustless Work protocol fee taken on release and on dispute resolution (30 bps, from the escrow contract source). */
export const TW_FEE_BPS = 30n;

/** What the receiver gets on release: amount minus the TW fee and the platform fee (both in basis points). */
export function releaseNet(amountUnits: bigint, platformFeeBps: bigint): bigint {
  return amountUnits - (amountUnits * TW_FEE_BPS) / 10_000n - (amountUnits * platformFeeBps) / 10_000n;
}
