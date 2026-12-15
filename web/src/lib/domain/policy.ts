/**
 * Policy model mirroring contracts/protected-account `Policy`, plus the bounded
 * rule catalog the no-code builder exposes. Only rules marked "enforced" compile
 * into the on-chain policy; others are listed with the reason they cannot be
 * enforced yet.
 */
export interface OnchainPolicy {
  version: number;
  allowedTokens: string[];
  maxPerTx: bigint;
  dailyLimit: bigint;
  /** Approver addresses (v2 accounts). Empty on v1 accounts, which have no approval manager. */
  approvers: string[];
  /** Distinct approvals needed to execute a request; 0 = approval manager off. */
  approvalThreshold: number;
  /** Reflector USD limit (v4 accounts); null = off. */
  usdLimit: UsdLimitPolicy | null;
}

export type FeedAsset = { type: "Other"; symbol: string } | { type: "Stellar"; address: string };

export interface UsdAssetMap {
  token: string;
  feedAsset: FeedAsset;
  tokenDecimals: number;
}

export interface UsdLimitPolicy {
  /** SEP-40 USD feed (Reflector). */
  oracle: string;
  /** USD with 7 decimals. */
  maxPerTxUsd: bigint;
  /** Seconds; older prices are refused (PriceStale #23). */
  maxPriceAge: number;
  assets: UsdAssetMap[];
}

/** USD amounts in policies use 7 decimals. */
export const USD_DECIMALS = 7;
/** Largest price-age bound the contract accepts (1 day). */
export const MAX_PRICE_AGE_LIMIT = 86_400;

/** 1 = original build; 2 = + approval manager; 3 = + Hybrid passkey mode; 4 = + Reflector USD limit. */
export type CodeVersion = 1 | 2 | 3 | 4 | 5;
export const hasApprovals = (v: CodeVersion) => v >= 2;
export const hasPasskey = (v: CodeVersion) => v >= 3;
export const hasUsdLimit = (v: CodeVersion) => v >= 4;
export const hasRecovery = (v: CodeVersion) => v >= 5;

export const MAX_APPROVERS = 10;
/** Longest approval window the contract accepts (7 days). */
export const MAX_REQUEST_TTL_SECS = 7 * 86_400;

export type RuleSupport = "enforced" | "fixed" | "unavailable";

export interface RuleTemplate {
  id: RuleId;
  label: string;
  expression: string;
  support: RuleSupport;
  /** What happens on-chain or why it is unavailable. */
  note: string;
}

export type RuleId =
  | "block_attested"
  | "token_allowlist"
  | "max_per_tx"
  | "daily_limit"
  | "new_recipient_approval"
  | "usd_threshold"
  | "zk_role"
  | "time_delay"
  | "escrow_route"
  | "multi_approver";

export const ruleCatalog: RuleTemplate[] = [
  {
    id: "block_attested",
    label: "Block attested malicious recipients",
    expression: "IF recipient.registry_risk >= HIGH AND attestation is live THEN BLOCK",
    support: "fixed",
    note: "Built into the account contract. It cannot be switched off, so a policy change cannot weaken it.",
  },
  {
    id: "token_allowlist",
    label: "Asset allowlist",
    expression: "IF asset NOT IN allowed_tokens THEN BLOCK",
    support: "enforced",
    note: "Contract refuses transfers of any other token with TokenNotAllowed (#3).",
  },
  {
    id: "max_per_tx",
    label: "Per-transaction threshold",
    expression: "IF amount > max_per_tx THEN REQUIRE_APPROVAL",
    support: "enforced",
    note: "Direct transfers above it are refused (#5). With approvers configured, the owner opens a request, the approvers approve the exact intent hash, and the owner executes it.",
  },
  {
    id: "daily_limit",
    label: "Daily cumulative limit",
    expression: "IF spent_today + amount > daily_limit THEN BLOCK",
    support: "enforced",
    note: "Accounted inside __check_auth per UTC day; a failed transaction rolls the count back.",
  },
  {
    id: "new_recipient_approval",
    label: "Require approval for new recipients",
    expression: "IF recipient.is_new AND amount_usd > 500 THEN REQUIRE_MANAGER_APPROVAL",
    support: "unavailable",
    note: "The account contract keeps no recipient history, so \"new recipient\" is an advisory warning only. The USD threshold below applies to every recipient.",
  },
  {
    id: "usd_threshold",
    label: "Dynamic USD threshold",
    expression: "IF amount_usd(Reflector) > X THEN REQUIRE_APPROVAL",
    support: "enforced",
    note: "Account code v4: __check_auth reads Reflector's latest price on-chain. Above the USD threshold a direct transfer is refused (#5) and must go through approvals. A missing price (#22) or one older than the configured age (#23) refuses the direct transfer: valuation fails closed.",
  },
  {
    id: "zk_role",
    label: "Private role proof",
    expression: "IF private_role_required THEN REQUIRE_ZK_PROOF",
    support: "unavailable",
    note: "No ZK verifier contract is deployed.",
  },
  {
    id: "time_delay",
    label: "Time delay",
    expression: "IF amount > X THEN DELAY 24h",
    support: "unavailable",
    note: "The account contract has no delayed-execution queue.",
  },
  {
    id: "escrow_route",
    label: "Route to escrow",
    expression: "IF risk == MEDIUM THEN ROUTE_TO_ESCROW",
    support: "unavailable",
    note: "The account contract cannot route a payment to escrow by itself. Escrow is a separate step: use Protected payments.",
  },
  {
    id: "multi_approver",
    label: "Multiple distinct approvers",
    expression: "IF amount > max_per_tx THEN REQUIRE approval_threshold DISTINCT APPROVALS",
    support: "enforced",
    note: "Built-in approval manager (account code v2). Approvers sign with their own Stellar address or smart wallet; duplicate approvals are refused and a policy change invalidates pending approvals.",
  },
];

export interface PolicyTemplate {
  id: "personal" | "business";
  name: string;
  description: string;
  maxPerTx: bigint;
  dailyLimit: bigint;
}

export const policyTemplates: PolicyTemplate[] = [
  {
    id: "personal",
    name: "Personal",
    description: "Up to 100 XLM per payment, 300 XLM per day, XLM only.",
    maxPerTx: 100_0000000n,
    dailyLimit: 300_0000000n,
  },
  {
    id: "business",
    name: "Business",
    description: "Up to 1,000 XLM per payment, 5,000 XLM per day, XLM only.",
    maxPerTx: 1_000_0000000n,
    dailyLimit: 5_000_0000000n,
  },
];

export interface PolicyError {
  field: "version" | "maxPerTx" | "dailyLimit" | "allowedTokens" | "approvers" | "approvalThreshold" | "usdLimit";
  message: string;
}

export function validatePolicyDraft(draft: OnchainPolicy, active: OnchainPolicy | null): PolicyError[] {
  const errors: PolicyError[] = [];
  if (active && draft.version <= active.version) {
    errors.push({ field: "version", message: `Version must be greater than the active version ${active.version}` });
  }
  if (draft.maxPerTx <= 0n) errors.push({ field: "maxPerTx", message: "Threshold must be greater than zero" });
  if (draft.dailyLimit <= 0n) errors.push({ field: "dailyLimit", message: "Daily limit must be greater than zero" });
  if (draft.dailyLimit > 0n && draft.maxPerTx > draft.dailyLimit) {
    errors.push({ field: "dailyLimit", message: "Daily limit is lower than the per-transaction threshold" });
  }
  if (draft.allowedTokens.length === 0) {
    errors.push({ field: "allowedTokens", message: "Allow at least one asset, or the account cannot pay anyone" });
  }
  if (draft.approvers.length > MAX_APPROVERS) {
    errors.push({ field: "approvers", message: `At most ${MAX_APPROVERS} approvers` });
  }
  if (new Set(draft.approvers).size !== draft.approvers.length) {
    errors.push({ field: "approvers", message: "Each approver can be listed once" });
  }
  if (!Number.isInteger(draft.approvalThreshold) || draft.approvalThreshold < 0 || draft.approvalThreshold > draft.approvers.length) {
    errors.push({ field: "approvalThreshold", message: `Required approvals must be between 0 and the number of approvers (${draft.approvers.length})` });
  }
  const u = draft.usdLimit;
  if (u) {
    if (u.maxPerTxUsd <= 0n) errors.push({ field: "usdLimit", message: "USD threshold must be greater than zero" });
    if (!Number.isInteger(u.maxPriceAge) || u.maxPriceAge <= 0 || u.maxPriceAge > MAX_PRICE_AGE_LIMIT) {
      errors.push({ field: "usdLimit", message: `Maximum price age must be 1 to ${MAX_PRICE_AGE_LIMIT} seconds` });
    }
    if (u.assets.length === 0) errors.push({ field: "usdLimit", message: "Map at least one asset to a price feed" });
    if (new Set(u.assets.map((a) => a.token)).size !== u.assets.length) errors.push({ field: "usdLimit", message: "Each asset can be mapped once" });
  }
  return errors;
}

/** Contract error codes (AccError in contracts/protected-account). */
export const contractErrors: Record<number, { name: string; meaning: string }> = {
  1: { name: "Frozen", meaning: "The guardian froze the account. Spending is refused until the ML-DSA key unfreezes it." },
  2: { name: "OperationNotAllowed", meaning: "Only token transfers and self-administration are allowed." },
  3: { name: "TokenNotAllowed", meaning: "The asset is not on the account's allowlist." },
  4: { name: "RecipientBlocked", meaning: "The recipient has a live HIGH/CRITICAL attestation in the AegisQ registry." },
  5: { name: "ApprovalRequired", meaning: "The amount is above the per-transaction threshold. A direct transfer is refused; it needs an approved request." },
  6: { name: "DailyLimitExceeded", meaning: "This payment would exceed today's cumulative limit." },
  7: { name: "InvalidAmount", meaning: "The amount must be positive." },
  8: { name: "BadArguments", meaning: "The transfer arguments did not match the expected form." },
  9: { name: "PolicyDowngrade", meaning: "A policy change must use a strictly higher version." },
  10: { name: "RequestNotFound", meaning: "No approval request with this id exists on the account." },
  11: { name: "RequestExpired", meaning: "The approval window of this request has passed." },
  12: { name: "NotApprover", meaning: "This address is not an approver in the active policy." },
  13: { name: "DuplicateApproval", meaning: "This approver already approved the request." },
  14: { name: "NotEnoughApprovals", meaning: "The request does not have enough distinct approvals yet." },
  15: { name: "RequestClosed", meaning: "The request was already executed, rejected or cancelled." },
  16: { name: "PolicyChanged", meaning: "The policy changed after the request was opened; its approvals no longer count." },
  17: { name: "IntentMismatch", meaning: "The approval was for different payment details than the request holds." },
  18: { name: "InvalidPolicy", meaning: "Approvers must be distinct, at most 10, not the account itself, and the threshold cannot exceed their number." },
  19: { name: "ApprovalsNotConfigured", meaning: "This account has no approvers configured." },
  20: { name: "PasskeyRequired", meaning: "This Hybrid account needs a passkey assertion in addition to the ML-DSA signature." },
  22: { name: "PriceUnavailable", meaning: "No usable Reflector price for this asset (not mapped, missing or non-positive). Direct payments fail closed; use an approval request." },
  23: { name: "PriceStale", meaning: "The latest Reflector price is older than the policy allows. Direct payments fail closed until the feed updates; use an approval request." },
  21: { name: "PasskeyInvalid", meaning: "The passkey assertion did not verify (wrong key, challenge, origin or missing user verification)." },
  24: { name: "RecoveryNotConfigured", meaning: "This account has no recovery key." },
  25: { name: "RecoveryPending", meaning: "A recovery is already waiting out its timelock. The account key can cancel it." },
  26: { name: "NoPendingRecovery", meaning: "There is no recovery in progress." },
  27: { name: "RecoveryLocked", meaning: "The recovery timelock has not passed yet." },
  28: { name: "InvalidRecovery", meaning: "The recovery key must differ from the account key, with a timelock between 2 minutes and 30 days." },
};

export interface PreviewInput {
  policy: OnchainPolicy;
  frozen: boolean;
  token: string;
  amount: bigint;
  spentToday: bigint;
  /** Registry classification if a live attestation exists. */
  liveRegistryLevel: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL" | null;
  /** On-chain USD quote (`quote_usd`) when the policy has a USD limit. */
  usdQuote?: UsdQuoteResult;
}

export type UsdQuoteResult = { kind: "ok"; usd: bigint; timestamp: number } | { kind: "error"; code: number };

export interface PreviewOutcome {
  /** Contract error code the account would return, or null if allowed. */
  code: number | null;
  rule: RuleId | "frozen" | null;
  remainingToday: bigint;
}

/** Mirrors the order of checks in `__check_auth`. Advisory only. */
export function previewPolicy(i: PreviewInput): PreviewOutcome {
  const remainingToday = i.policy.dailyLimit - i.spentToday;
  const r = (code: number | null, rule: PreviewOutcome["rule"]): PreviewOutcome => ({ code, rule, remainingToday });
  if (i.frozen) return r(1, "frozen");
  if (!i.policy.allowedTokens.includes(i.token)) return r(3, "token_allowlist");
  if (i.amount <= 0n) return r(7, null);
  if (i.liveRegistryLevel === "HIGH" || i.liveRegistryLevel === "CRITICAL") return r(4, "block_attested");
  if (i.amount > i.policy.maxPerTx) return r(5, "max_per_tx");
  if (i.policy.usdLimit) {
    if (!i.usdQuote) return r(22, "usd_threshold");
    if (i.usdQuote.kind === "error") return r(i.usdQuote.code, "usd_threshold");
    if (i.usdQuote.usd > i.policy.usdLimit.maxPerTxUsd) return r(5, "usd_threshold");
  }
  if (i.spentToday + i.amount > i.policy.dailyLimit) return r(6, "daily_limit");
  return r(null, null);
}

export function enforcedRuleCount(): number {
  return ruleCatalog.filter((r) => r.support !== "unavailable").length;
}
