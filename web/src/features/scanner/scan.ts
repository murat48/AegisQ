import { Account, Contract, rpc } from "@stellar/stellar-sdk";
import { config } from "@/lib/config";
import { findLookalikes, type AddressComparison } from "@/lib/domain/address";
import { assetOf, formatToken } from "@/lib/domain/assets";
import { contractErrors, previewPolicy, type PreviewOutcome, type UsdQuoteResult } from "@/lib/domain/policy";
import { quoteUsdOnchain, readFeedPrice, type FeedPrice } from "@/lib/stellar/reflector";
import { aggregateRisk, flagLabels, recommendedAction, type RecommendedAction, type RiskFinding, type RiskLevel } from "@/lib/domain/risk";
import type { AccountState } from "@/lib/stellar/account";
import { i128 } from "@/lib/stellar/account";
import { addr, buildTx, getServer, view } from "@/lib/stellar/client";
import { ledgerActivity } from "@/lib/stellar/events";
import { getAttestation, type Attestation } from "@/lib/stellar/registry";
import type { DirectoryResult } from "@/lib/intel/types";

export interface ScanInput {
  account: AccountState;
  recipient: string;
  recipientKind: "account" | "contract";
  amount: bigint;
  /** SAC id of the asset being paid (XLM or USDC). */
  token: string;
  trusted: string[];
  /**
   * Assess only the recipient (registry, reputation, account, trustline, history),
   * not a direct payment from the account: no transfer simulation, valuation or
   * policy preview. Used by escrow, where the account funds the escrow contract
   * (checked by the contract at funding time), not the receiver.
   */
  recipientOnly?: boolean;
}

export interface ScanResult {
  scannedAt: string;
  findings: RiskFinding[];
  level: RiskLevel;
  action: RecommendedAction;
  attestation: Attestation | null;
  registryChecked: boolean;
  lookalikes: AddressComparison[];
  firstTime: boolean;
  preview: PreviewOutcome;
  /** Reflector XLM/USD price as read now (display), or null if unavailable. */
  feedPrice: FeedPrice | null;
  feedError: string | null;
  /** The account's own valuation (`quote_usd`) when its policy has a USD limit. */
  usdQuote: UsdQuoteResult | null;
  /** On-chain rule that will refuse the payment, if any (contract error code). */
  hardBlock: number | null;
  /** The account's `spent_today` for this token (daily limits are per token). */
  spentToday: bigint;
}

async function directory(address: string): Promise<DirectoryResult | null> {
  try {
    const r = await fetch(`/api/intel?address=${encodeURIComponent(address)}`);
    return r.ok ? ((await r.json()) as DirectoryResult) : null;
  } catch {
    return null;
  }
}

async function horizonAge(address: string): Promise<{ exists: boolean; createdAt: string | null; usdcTrustline: boolean } | null> {
  try {
    const acct = await fetch(`${config.horizonUrl}/accounts/${address}`);
    if (acct.status === 404) return { exists: false, createdAt: null, usdcTrustline: false };
    if (!acct.ok) return null;
    const info = (await acct.json()) as { balances?: { asset_code?: string; asset_issuer?: string }[] };
    const usdcTrustline = (info.balances ?? []).some((b) => b.asset_code === "USDC" && b.asset_issuer === config.usdcIssuer);
    const ops = await fetch(`${config.horizonUrl}/accounts/${address}/operations?order=asc&limit=1`);
    const j = (await ops.json()) as { _embedded?: { records?: { created_at: string }[] } };
    return { exists: true, createdAt: j._embedded?.records?.[0]?.created_at ?? null, usdcTrustline };
  } catch {
    return null;
  }
}

export async function runScan(i: ScanInput): Promise<ScanResult> {
  const now = Date.now();
  const at = new Date(now).toISOString();
  const findings: RiskFinding[] = [];
  const asset = assetOf(i.token);
  const code = asset?.code ?? "token";

  // 1. On-chain registry (authoritative; enforced by the account contract).
  let attestation: Attestation | null = null;
  let registryChecked = false;
  try {
    attestation = await getAttestation(i.recipient, now);
    registryChecked = true;
  } catch (e) {
    findings.push({
      id: "registry",
      title: "AegisQ registry could not be read",
      level: "UNKNOWN",
      enforcement: "onchain",
      explanation: `The account contract will still check the registry when you sign, but this preview has no answer. ${e instanceof Error ? e.message : ""}`,
      source: `AegisQ security registry ${config.registryId}`,
      observedAt: at,
    });
  }
  if (registryChecked) {
    if (attestation && attestation.live && (attestation.level === "HIGH" || attestation.level === "CRITICAL")) {
      findings.push({
        id: "registry",
        title: "Recipient is attested as malicious in the AegisQ registry",
        level: attestation.level,
        enforcement: "onchain",
        explanation:
          "The protected account refuses any transfer to this address, even with a valid ML-DSA signature (contract error #4 RecipientBlocked).",
        source: `AegisQ security registry ${config.registryId}`,
        observedAt: at,
        expiresAt: attestation.expiresAt,
        evidence: [
          { label: "Classification", value: attestation.level },
          { label: "Flags", value: flagLabels(attestation.flags).join(", ") || "none" },
          { label: "Publisher", value: attestation.publisher },
          { label: "Attestation version", value: String(attestation.version) },
          { label: "Issued", value: attestation.issuedAt },
          { label: "Evidence hash", value: attestation.evidenceHash },
        ],
      });
    } else if (attestation) {
      findings.push({
        id: "registry",
        title: attestation.live ? `Registry record: ${attestation.level}` : "Registry record is expired or revoked",
        level: attestation.live ? attestation.level : "UNKNOWN",
        enforcement: attestation.live ? "onchain" : "advisory",
        explanation: attestation.live
          ? "A live record below HIGH does not block the payment."
          : "The record no longer blocks payments. An expired or revoked record does not mean the address is safe.",
        source: `AegisQ security registry ${config.registryId}`,
        observedAt: at,
        expiresAt: attestation.expiresAt,
        evidence: [
          { label: "Revoked", value: String(attestation.revoked) },
          { label: "Version", value: String(attestation.version) },
        ],
      });
    } else {
      findings.push({
        id: "registry",
        title: "No registry attestation",
        level: "LOW",
        enforcement: "onchain",
        explanation: "The AegisQ registry has no record for this address. Absence of a record is not proof that it is safe.",
        source: `AegisQ security registry ${config.registryId}`,
        observedAt: at,
      });
    }
  }

  // 2. StellarExpert directory (off-chain, advisory).
  const dir = await directory(i.recipient);
  if (!dir || dir.status === "unavailable") {
    findings.push({
      id: "directory",
      title: "StellarExpert directory unavailable",
      level: "UNKNOWN",
      enforcement: "advisory",
      explanation: "The reputation lookup failed, so it adds no information.",
      source: "StellarExpert public directory (via AegisQ server)",
      observedAt: at,
    });
  } else if (dir.status === "listed") {
    const bad = dir.tags.some((t) => ["malicious", "unsafe", "scam", "phishing"].includes(t.toLowerCase()));
    findings.push({
      id: "directory",
      title: bad ? "Flagged in the StellarExpert directory" : `Listed in the StellarExpert directory`,
      level: bad ? "HIGH" : "LOW",
      enforcement: "advisory",
      explanation: bad
        ? "The public-network directory tags this address as unsafe. The label applies to mainnet and is not enforced on-chain by this account unless the registry attests it."
        : "The address has a public directory entry. Directory listings are context, not an endorsement.",
      source: dir.source,
      observedAt: dir.fetchedAt,
      expiresAt: dir.expiresAt,
      evidence: [
        { label: "Name", value: dir.name ?? "—" },
        { label: "Tags", value: dir.tags.join(", ") || "—" },
        { label: "Domain (untrusted text)", value: dir.domain ?? "—" },
      ],
    });
  } else {
    findings.push({
      id: "directory",
      title: "Not in the StellarExpert directory",
      level: "LOW",
      enforcement: "advisory",
      explanation: "Most addresses are unlisted. This is neither a warning nor a sign of safety.",
      source: dir.source,
      observedAt: dir.fetchedAt,
      expiresAt: dir.expiresAt,
    });
  }

  // 3. Recipient account on Testnet.
  if (i.recipientKind === "account") {
    const h = await horizonAge(i.recipient);
    if (h === null) {
      findings.push({ id: "account", title: "Recipient account lookup failed", level: "UNKNOWN", enforcement: "advisory", explanation: "Horizon did not answer.", source: "Horizon (Testnet)", observedAt: at });
    } else if (!h.exists) {
      findings.push({
        id: "account",
        title: "Recipient account does not exist on Testnet",
        level: "MEDIUM",
        enforcement: "advisory",
        explanation: `A ${code} transfer to an unfunded account fails. Check that this is the right network and address.`,
        source: "Horizon (Testnet)",
        observedAt: at,
      });
    } else if (asset?.needsTrustline && !h.usdcTrustline) {
      findings.push({
        id: "trustline",
        title: `Recipient has no ${code} trustline`,
        level: "HIGH",
        enforcement: "advisory",
        explanation: `A classic account can only receive ${code} after it adds a trustline to the issuer. This transfer would fail; ask the recipient to add the trustline first.`,
        source: "Horizon (Testnet)",
        observedAt: at,
        evidence: [{ label: "Issuer", value: config.usdcIssuer }],
      });
    }
    if (h && h.exists && h.createdAt && now - new Date(h.createdAt).getTime() < 24 * 3600 * 1000) {
      findings.push({
        id: "account",
        title: "Recipient account is less than a day old",
        level: "MEDIUM",
        enforcement: "advisory",
        explanation: "New accounts are common in scams, and also in legitimate onboarding. Confirm out of band.",
        source: "Horizon (Testnet)",
        observedAt: at,
        evidence: [{ label: "First operation", value: h.createdAt }],
      });
    }
  }

  // 4. First-time recipient (ledger history within RPC retention + trusted list).
  let firstTime = true;
  if (i.trusted.includes(i.recipient)) firstTime = false;
  else {
    try {
      const act = await ledgerActivity(i.account.contractId);
      firstTime = !act.items.some((x) => x.kind === "transfer_out" && x.counterparty === i.recipient);
    } catch {
      /* keep firstTime = true */
    }
  }
  if (firstTime) {
    findings.push({
      id: "first_time",
      title: "First payment to this recipient",
      level: "MEDIUM",
      enforcement: "advisory",
      explanation:
        "Not in your trusted recipients and no earlier payment found in the ledger window (~7 days). The 'approval for new recipients' rule is not enforceable on-chain yet, so you are asked to confirm instead.",
      source: "Trusted list (this browser) + Stellar RPC events",
      observedAt: at,
    });
  }

  // 5. Address poisoning against trusted recipients.
  const lookalikes = findLookalikes(i.recipient, i.trusted);
  if (lookalikes.length > 0) {
    findings.push({
      id: "lookalike",
      title: "Looks like one of your trusted recipients",
      level: "HIGH",
      enforcement: "advisory",
      explanation:
        "The start or end of this address matches a trusted address, but the full address is different. This is a common address-poisoning pattern. Similarity alone is not proof of fraud.",
      source: "Address comparison (this browser)",
      observedAt: at,
    });
  }

  if (i.recipientOnly) {
    const level = aggregateRisk(findings, registryChecked);
    const blocked = attestation && attestation.live && (attestation.level === "HIGH" || attestation.level === "CRITICAL") ? 4 : null;
    return {
      scannedAt: at,
      findings,
      level,
      action: blocked !== null ? "DO_NOT_SEND" : recommendedAction(level, findings),
      attestation,
      registryChecked,
      lookalikes,
      firstTime,
      preview: { code: blocked, rule: blocked !== null ? "block_attested" : null, remainingToday: i.account.policy.dailyLimit },
      feedPrice: null,
      feedError: null,
      usdQuote: null,
      hardBlock: blocked,
      spentToday: 0n,
    };
  }

  // 6. Unsigned simulation of the token transfer (balance, token, recipient checks).
  try {
    const tx = buildTx(new Account(config.fixtureSafeAddress, "0"), new Contract(i.token).call("transfer", addr(i.account.contractId), addr(i.recipient), i128(i.amount)));
    const sim = await getServer().simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) {
      findings.push({
        id: "simulation",
        title: "Transfer simulation failed",
        level: "HIGH",
        enforcement: "advisory",
        explanation: `The token contract would refuse this transfer: ${sim.error.split("\n")[0]}`,
        source: "Stellar RPC simulateTransaction (unsigned)",
        observedAt: at,
      });
    } else {
      findings.push({
        id: "simulation",
        title: "Token transfer simulates successfully",
        level: "LOW",
        enforcement: "advisory",
        explanation: `Balance and token checks pass (${formatToken(i.amount, i.token)}). Authorization and policy are evaluated only when you sign.`,
        source: "Stellar RPC simulateTransaction (unsigned)",
        observedAt: at,
      });
    }
  } catch (e) {
    findings.push({ id: "simulation", title: "Simulation unavailable", level: "UNKNOWN", enforcement: "advisory", explanation: e instanceof Error ? e.message : "RPC error", source: "Stellar RPC", observedAt: at });
  }

  // 7. Reflector valuation. With a USD limit, the account's own `quote_usd`
  // view runs the exact on-chain computation (feed, mapping, freshness).
  let feedPrice: FeedPrice | null = null;
  let feedError: string | null = null;
  try {
    feedPrice = await readFeedPrice({ type: "Other", symbol: asset?.feedSymbol ?? "XLM" });
    if (!feedPrice) feedError = `The feed returned no ${code} price.`;
  } catch (e) {
    feedError = e instanceof Error ? e.message : String(e);
  }
  let usdQuote: UsdQuoteResult | null = null;
  if (i.account.policy.usdLimit) {
    try {
      usdQuote = await quoteUsdOnchain(i.account.contractId, i.token, i.amount);
    } catch (e) {
      feedError = `On-chain valuation failed: ${e instanceof Error ? e.message : String(e)}`;
    }
  }

  // 8. Policy preview (mirrors __check_auth; advisory). Daily limits count per token.
  const spentToday =
    i.token === config.xlmSacId ? i.account.spentToday : BigInt(await view<bigint>(i.account.contractId, "spent_today", addr(i.token)));
  const liveLevel = attestation && attestation.live && attestation.level !== "UNKNOWN" ? attestation.level : null;
  const preview = previewPolicy({
    policy: i.account.policy,
    frozen: i.account.frozen,
    token: i.token,
    amount: i.amount,
    spentToday,
    liveRegistryLevel: liveLevel,
    usdQuote: usdQuote ?? undefined,
  });
  if (preview.code !== null && preview.code !== 4) {
    const e = contractErrors[preview.code];
    findings.push({
      id: "policy",
      title: `Policy will refuse this payment: ${e.name}`,
      level: "HIGH",
      enforcement: "onchain",
      explanation: e.meaning,
      source: `Account policy v${i.account.policy.version} (read ${i.account.fetchedAt})`,
      observedAt: at,
    });
  }

  const level = aggregateRisk(findings, registryChecked);
  return {
    scannedAt: at,
    findings,
    level,
    action: preview.code !== null ? "DO_NOT_SEND" : recommendedAction(level, findings),
    attestation,
    registryChecked,
    lookalikes,
    firstTime,
    preview,
    feedPrice,
    feedError,
    usdQuote,
    hardBlock: preview.code,
    spentToday,
  };
}
