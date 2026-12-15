/**
 * Single source of truth for integration status shown in the UI.
 * "live" = exercised against Testnet by this app; "offchain" = real external
 * read used as advisory input; "not_integrated" = no working adapter yet.
 */
export type IntegrationStatus = "live" | "offchain" | "not_integrated";

export interface Integration {
  id: string;
  name: string;
  role: string;
  status: IntegrationStatus;
  detail: string;
}

export const integrations: Integration[] = [
  {
    id: "mldsa",
    name: "Protocol 30 · ML-DSA-65 (CAP-0087)",
    role: "Mandatory account authorization",
    status: "live",
    detail:
      "Protected account verifies ML-DSA-65 with the native host function inside __check_auth. Signing happens in this browser with @noble/post-quantum.",
  },
  {
    id: "registry",
    name: "AegisQ security registry",
    role: "On-chain risk attestations",
    status: "live",
    detail: "Live HIGH/CRITICAL attestations block recipients inside the account contract.",
  },
  {
    id: "stellarexpert",
    name: "StellarExpert directory",
    role: "Off-chain reputation labels",
    status: "offchain",
    detail:
      "Read server-side from the public directory API. Labels describe public-network addresses and are advisory; they are not published on-chain by this app.",
  },
  {
    id: "reflector",
    name: "Reflector",
    role: "USD valuation and dynamic USD limit",
    status: "live",
    detail: "Reflector Pulse CEX/DEX feed on Testnet (CCYOZJCO…RN63; base USD, 14 decimals, 5-minute updates; XLM as Other(\"XLM\")), checked on-chain. Account code v4 reads lastprice inside __check_auth: above the USD threshold a direct payment needs approval; a missing or stale price fails closed. Other accounts show the quote for information only.",
  },
  {
    id: "cavos",
    name: "Cavos",
    role: "Embedded wallets and social sign-in",
    status: "live",
    detail:
      "@cavos/kit 0.7.1 (Stellar Testnet): Google or email sign-in, a classic G… account whose key stays in the Cavos vault. Optional session fee payer and Trustless Work role holder; AegisQ submits only the exact transaction it built, signed by that account. The Cavos account is unprotected; funds it moves into the protected account come under ML-DSA and policy.",
  },
  {
    id: "smart-account-kit",
    name: "Stellar Smart Account Kit",
    role: "Smart account framework",
    status: "not_integrated",
    detail: "ML-DSA signer support not yet investigated; AegisQ currently uses a minimal custom account contract.",
  },
  {
    id: "passkey",
    name: "WebAuthn passkey",
    role: "Hybrid mode (passkey AND ML-DSA)",
    status: "live",
    detail: "Account code v3 stores a P-256 passkey and verifies WebAuthn assertions with secp256r1_verify in __check_auth, in addition to ML-DSA. Uses the browser's WebAuthn API directly, not Passkey Kit. Standard mode (passkey only) is intentionally not offered: it would remove quantum protection.",
  },
  {
    id: "wallets-kit",
    name: "Stellar Wallets Kit",
    role: "External wallet as session and fee payer",
    status: "live",
    detail: "Connect Varial (Freighter), xBull, Lobstr, Albedo and others on Testnet. The wallet signs envelopes and pays fees; AegisQ submits only the exact transaction it built. The wallet's own balance is not protected by AegisQ policies.",
  },
  {
    id: "trustless-work",
    name: "Trustless Work",
    role: "Escrow for protected payments",
    status: "live",
    detail:
      "Single-release escrows on Testnet USDC through the Trustless Work API (key kept server-side, /api/escrow). Each API-built transaction is decoded and checked before signing. Funding is a USDC transfer from the protected account, so ML-DSA and every on-chain policy rule apply; after funding, release and disputes follow Trustless Work's roles. High/critical-risk receivers are refused.",
  },
  {
    id: "zk",
    name: "ZK on Soroban",
    role: "Private role authorization",
    status: "live",
    detail:
      "Role gate contract (Groth16 on BN254, native host functions, Protocol 25+): a member proves in the browser (snarkjs, circom) that they hold a credential in the group's Poseidon Merkle tree, bound to one payment intent, and the gate approves on-chain as one policy approver once k distinct members have proved. Phase 1 is the PSE Perpetual Powers of Tau; phase 2 has three local contributions and a Stellar-ledger beacon (one machine, not a public ceremony), so this is a Testnet prototype. Each proof is submitted from a one-time account by default. A proof never replaces the owner's ML-DSA execution.",
  },
];

export const statusLabel: Record<IntegrationStatus, string> = {
  live: "Live on Testnet",
  offchain: "Off-chain, advisory",
  not_integrated: "Not integrated",
};
