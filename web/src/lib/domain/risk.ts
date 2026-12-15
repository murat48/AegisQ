/**
 * Deterministic, explainable risk findings. Levels are heuristic categories,
 * never probabilities of fraud. UNKNOWN means no authoritative answer.
 */
export type RiskLevel = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL" | "UNKNOWN";

/** Whether the network enforces the finding or it only informs the user. */
export type Enforcement = "onchain" | "advisory";

export interface RiskFinding {
  id: string;
  title: string;
  level: RiskLevel;
  enforcement: Enforcement;
  explanation: string;
  source: string;
  /** ISO timestamps. */
  observedAt: string;
  expiresAt?: string;
  evidence?: { label: string; value: string }[];
}

export type RecommendedAction = "PROCEED" | "REVIEW" | "VERIFY_ADDRESS" | "DO_NOT_SEND";

const rank: Record<Exclude<RiskLevel, "UNKNOWN">, number> = { LOW: 0, MEDIUM: 1, HIGH: 2, CRITICAL: 3 };

/**
 * Overall level = highest known level. If nothing authoritative was checked
 * (no successful on-chain registry read), the result is UNKNOWN even when the
 * advisory checks look clean: unknown must not read as safe.
 */
export function aggregateRisk(findings: RiskFinding[], registryChecked: boolean): RiskLevel {
  let best: Exclude<RiskLevel, "UNKNOWN"> | null = null;
  for (const f of findings) {
    if (f.level === "UNKNOWN") continue;
    if (best === null || rank[f.level] > rank[best]) best = f.level;
  }
  if (best !== null && rank[best] >= rank.HIGH) return best;
  if (!registryChecked) return "UNKNOWN";
  return best ?? "LOW";
}

export function recommendedAction(level: RiskLevel, findings: RiskFinding[]): RecommendedAction {
  if (findings.some((f) => f.enforcement === "onchain" && (f.level === "HIGH" || f.level === "CRITICAL"))) {
    return "DO_NOT_SEND";
  }
  if (level === "CRITICAL" || level === "HIGH") return "DO_NOT_SEND";
  if (findings.some((f) => f.id === "lookalike")) return "VERIFY_ADDRESS";
  if (level === "MEDIUM" || level === "UNKNOWN") return "REVIEW";
  return "PROCEED";
}

export const actionText: Record<RecommendedAction, string> = {
  PROCEED: "No blocking findings. Review the details and authorize if you intended this payment.",
  REVIEW: "Some checks are inconclusive. Confirm the recipient through a channel you trust before sending.",
  VERIFY_ADDRESS: "The address resembles a trusted recipient. Compare every character before continuing.",
  DO_NOT_SEND: "Do not send. The protected account will refuse this payment on-chain.",
};

/** Registry classification codes (contracts/security-registry). */
export function registryLevel(classification: number): RiskLevel {
  return (["LOW", "MEDIUM", "HIGH", "CRITICAL"] as const)[classification] ?? "UNKNOWN";
}

export const REGISTRY_FLAGS: { bit: number; label: string }[] = [
  { bit: 1 << 0, label: "Malicious" },
  { bit: 1 << 1, label: "Phishing" },
  { bit: 1 << 2, label: "Address poisoning" },
  { bit: 1 << 3, label: "Spam" },
  { bit: 1 << 4, label: "Unsafe contract" },
];

export function flagLabels(flags: number): string[] {
  return REGISTRY_FLAGS.filter((f) => (flags & f.bit) !== 0).map((f) => f.label);
}
