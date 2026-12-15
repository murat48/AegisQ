> This is the original hackathon brief the project was built against, kept for reference. The project README is [../README.md](../README.md).

# AegisQ — Quantum-Ready Transaction Firewall for Stellar

> Protect Before You Sign.

**Hackathon track:** Open / Builder Tools  
**Target network:** Stellar Testnet, Protocol 30 or later (verify availability)  
**Status:** Implementation specification — not a claim of completed integrations or audited security.

## 1. Development instruction

Build a working, hackathon-ready AegisQ application: a no-code, programmable transaction security layer for individuals, families, businesses, DAOs and autonomous agents. Combine fraud screening, enforceable financial policies, private authorization and native post-quantum signature verification. Do not build another generic wallet or multisig dashboard.

Act as a senior Stellar/Soroban engineer. First inspect the repository and current official documentation, record integration compatibility, and then implement the smallest end-to-end protected transaction. Preserve existing working code if present. Do not invent SDK methods, endpoints, contract addresses, network capabilities or test results. Record blockers and distinguish actual integrations from fixtures. Prioritize a functional Testnet demonstration over enterprise breadth.

## 2. Required ecosystem integrations

| Tool | Responsibility |
| --- | --- |
| Cavos | Embedded self-custodial wallets, social onboarding, external participants and gas sponsorship where supported |
| Stellar Smart Account Kit | Primary protected smart account architecture, custom signers and authorization policies |
| Passkey Kit / WebAuthn | Passkey onboarding and manager approvals, using the compatible smart account implementation rather than deploying redundant wallets |
| Stellar Wallets Kit | Optional external wallet connectivity (Freighter, etc.); not the policy enforcement layer |
| Reflector | Fresh on-chain asset prices for USD-denominated transaction limits |
| Trustless Work | Conditional settlement, escrow approvals, cancellation/refunds where supported |
| ZK on Soroban | Private role membership and authorization eligibility proofs |
| Protocol 30 / ML-DSA | Mandatory native post-quantum authorization for Quantum and Hybrid protected accounts |
| StellarExpert | Off-chain reputation intelligence and malicious-account screening |

### Reference entry points

- Cavos: https://docs.cavos.xyz/
- Smart Account Kit: https://github.com/stellar/smart-account-kit
- Passkey Kit: https://github.com/stellar/passkey-kit
- Stellar Wallets Kit: https://github.com/Creit-Tech/Stellar-Wallets-Kit
- OpenZeppelin Stellar contracts: https://docs.openzeppelin.com/stellar-contracts/
- Stellar protocol proposals: https://github.com/stellar/stellar-protocol
- CAP-0087: https://github.com/stellar/stellar-protocol/blob/master/core/cap-0087.md
- Reflector: https://reflector.network/
- Trustless Work: https://docs.trustlesswork.com/
- StellarExpert Public Directory: https://github.com/stellar-expert/public-directory

Treat these as starting points; verify current URLs, package versions, supported networks, SDK APIs and deployment addresses before implementation. Smart Account Kit ML-DSA support must be investigated rather than assumed.

## 3. Architecture

```mermaid
flowchart TD
    U[User / employee / approver] --> C[Cavos / external wallet]
    U --> P[Passkey / ML-DSA client signer]
    C --> UI[AegisQ UI and SDK]
    P --> UI
    UI --> R[Off-chain risk scanner]
    SE[StellarExpert and ledger history] --> R
    R --> SR[On-chain security registry]
    UI --> A[Protected Soroban smart account or vault]
    A --> PE[Enforceable policy engine]
    PE --> SR
    PE --> O[Reflector oracle]
    A --> PQ[Native ML-DSA verifier]
    A --> Z[ZK verifier]
    PE --> AP[Approval manager]
    AP --> A
    A --> T[Allowed transfer]
    A --> E[Trustless Work escrow]
```

The account/vault is the enforcement boundary. The frontend, backend and risk scanner are not trusted to enforce spending restrictions. Cavos G-address balances and arbitrary external wallets are not automatically protected. Funds must be held by, or subject to the authorization of, the protected account. Prefer Smart Account Kit extension mechanisms; use a minimal custom Soroban account or vault if the supported extension cannot enforce the required invariant.

## 4. Quantum-safe account — mandatory Protocol 30 feature

Implement an actual Soroban smart account that verifies ML-DSA signatures through native Protocol 30 host functions. This is a central hackathon feature, not a roadmap item.

- Verify Protocol 30/CAP-0087 availability on the target network and the corresponding Soroban SDK interfaces.
- Support the native ML-DSA variants (44, 65, 87) where available; start with ML-DSA-65, switching to 44 only if measured resource constraints justify it.
- Use a maintained FIPS 204-compatible off-chain signing implementation. Verify interoperability with native Soroban verification, including message encoding and key/signature lengths.
- Use the official Soroban authorization payload and invocation context. Bind any additional intent to account, network, asset, recipient, amount, policy version, nonce and expiration with canonical encoding and domain separation.
- Integrate a custom signer/verifier adapter if Smart Account Kit does not provide native ML-DSA integration. Do not implement verification in WASM when a suitable native host function exists.
- Keep private keys client-side. Use encrypted local storage or another documented secure key-management design; do not claim WebAuthn authenticators natively hold ML-DSA keys. Document backup and recovery limitations.
- Measure signature size, transaction size, fees, resource budget and signing/verification latency. Check that combined signatures and proofs fit network limits; split authorization into intent-bound steps if necessary.

### Security modes

| Mode | Required authorization |
| --- | --- |
| Standard | Passkey plus enforced policies |
| Quantum | ML-DSA plus enforced policies |
| Hybrid | ML-DSA AND passkey over the same intent |
| Enterprise template | Quantum or Hybrid plus manager approvals and optional private role proof |

Quantum/Hybrid modes must not permit classical-only authorization, signer replacement, upgrades, recovery, administrative actions or policy changes that silently bypass mandatory ML-DSA. Emergency freezing can have a separately scoped authority that cannot spend or unfreeze funds. Any recovery capable of moving funds must preserve the documented post-quantum security invariant.

**Security scope:** ML-DSA protects the specified account authorization path, not the entire Stellar network. Native transaction envelopes, passkeys, external APIs and classical ZK systems may retain classical cryptographic dependencies. Do not claim full end-to-end quantum resistance.

## 5. ZK private authorization

ML-DSA is a signature scheme, not a zero-knowledge proof system. Use ZK as a separate privacy layer.

Implement one real private membership/role authorization proof verified on Soroban. For example, an employee proves membership in an approved spending group and that the requested amount satisfies a committed private limit, without publishing their full role or limit.

- Bind the proof to an authenticated membership/policy commitment, account, network, immutable transaction intent, asset, recipient, amount, policy version, nonce and expiry.
- Use a trusted organization administrator to issue or register membership commitments. Do not accept self-asserted credentials.
- Validate public inputs, freshness, revocation/version changes and replay prevention.
- Select a currently supported proof system and compatible circuit tooling after checking verifier cost and compatibility. Noir/Groth16 or another classical proof system is acceptable for the MVP if implemented correctly and its limitations are disclosed.
- Groth16 and other pairing-based proof systems are not post-quantum secure. A proof must never substitute for required ML-DSA authorization. Do not claim that mandatory ML-DSA makes a classical proof sound against quantum adversaries.
- Hash-based proof systems may be evaluated later; do not promise a post-quantum ZK verifier without evidence.
- ZK does not hide public Stellar transfer amounts or addresses. Avoid overstating anonymity or unlinkability.

## 6. Anti-scam and spam protection

Implement a deterministic and explainable risk scanner. Query the verified StellarExpert API schema for available reputation labels; combine with address history and transaction simulation where supported.

### Required checks

- Known malicious recipient or contract from authenticated intelligence.
- Address poisoning: compare full destination against trusted recipients and detect suspicious prefix/suffix similarity. Similarity is a warning, not proof of fraud.
- First-time recipients and trusted address book.
- Dust/spam incoming transfers, suspicious memos, repeated small transfers and untrusted assets. Let users reveal filtered items; never modify ledger history or automatically destroy assets.
- Unknown contracts, unexpected token movements and suspicious authorization requests from simulation where available. Do not claim to detect every malicious contract.

Return risk classification (LOW, MEDIUM, HIGH, CRITICAL, UNKNOWN), triggered rules, evidence source, timestamp, expiry and recommended action. Optional numerical scores are heuristics, not probabilities of fraud.

### On-chain security registry

Publish authenticated risk attestations via an off-chain service; Soroban cannot call external HTTP APIs directly. Store subject, flags, classification, evidence hash, source, issue/expiry times and version. Restrict publisher permissions and support revocation and updates. Document trusted publishers and false-positive handling. Unknown or stale data must not silently count as verified safe. Community reports require review before becoming blocking attestations.

The MVP may use clearly labeled deterministic fixtures for repeatable attack demonstrations if real malicious Testnet accounts are unavailable; still demonstrate a real intelligence retrieval integration and on-chain enforcement. Never falsely label an innocent real account as malicious.

## 7. No-code policy builder

Use a bounded, versioned structured schema, not arbitrary executable code. Support AND/OR conditions, deterministic evaluation and explicit conflict resolution. Blocking rules take precedence; required authorizations accumulate rather than cancel one another.

### Conditions

- USD transaction value and daily cumulative spending.
- Asset and recipient allowlists/denylists.
- New recipient or suspicious recipient.
- Risk classification and attestation freshness.
- Contract allowlist and supported operation type.
- Role eligibility and policy validity.
- Oracle freshness.

### Actions

- Allow or block.
- Require additional or multiple distinct approvers.
- Require passkey, ML-DSA, Hybrid authorization or ZK proof.
- Apply an enforceable time delay.
- Route eligible payments to an approved escrow flow.

```text
IF recipient.risk == CRITICAL THEN BLOCK
IF recipient.is_new AND amount_usd > 500 THEN REQUIRE_MANAGER_APPROVAL
IF amount_usd > 5000 THEN REQUIRE_ML_DSA AND REQUIRE_TWO_APPROVALS
IF private_role_required THEN REQUIRE_ZK_PROOF
```

Provide reusable Personal, Family, Business, DAO and AI Agent templates, but implement only Personal and Business as complete MVP flows. The other templates reuse the same engine. Restrict unsupported operations and prevent generic invocation or administrative paths from bypassing the policy. A frontend warning alone is not an enforceable policy.

## 8. Reflector and dynamic financial limits

Use real supported Reflector feeds for USD valuation of assets. Validate asset mapping, units, decimals, price freshness, integer arithmetic and missing prices. For security-critical valuation, fail closed or require explicitly authorized review if no valid price exists. Recheck current prices and cumulative limits at execution; reserve or atomically account for pending spends to prevent concurrent limit bypass. Do not hardcode USDC as always worth exactly one dollar unless the policy explicitly defines that assumption.

## 9. Trustless Work protected payments

Integrate one working conditional payment flow for medium-risk or approval-required transactions. Verify escrow roles, supported assets, smart account compatibility, API credentials, release/refund/dispute permissions and actual authorization model. Do not assume arbitrary release conditions or time delays are supported natively.

High/critical-risk payments must not automatically move funds to escrow. Funding and release must follow a documented authorized state transition. If escrow custody leaves the protected account boundary, clearly explain which subsequent actions are controlled by Trustless Work and which AegisQ guarantees no longer apply. If necessary, use a supported adapter; never simulate a successful integration and present it as real.

## 10. Transaction lifecycle and contracts

Logical modules (consolidate contracts where appropriate): protected account/vault, policy engine, security registry, approval manager, native ML-DSA signer/verifier, ZK verifier and escrow adapter.

```text
CREATED -> ANALYZED -> POLICY_CHECKED
  -> BLOCKED | APPROVAL_REQUIRED | PROOF_REQUIRED | TIME_LOCKED
  -> READY_TO_EXECUTE -> EXECUTED | ESCROW_FUNDED
  -> RELEASED | REFUNDED | DISPUTED (where applicable)
  -> CANCELLED | EXPIRED | FAILED (where applicable)
```

Use an immutable intent identifier binding network, account, recipient, asset, amount, relevant invocation arguments, policy version, nonce and expiry. Track distinct approvers. Changes invalidate prior approvals and proofs. Re-evaluate security conditions immediately before execution. Prevent double execution, replays, cross-network substitution, unauthorized upgrades, policy downgrades and direct token-contract bypass. Audit every asset-moving path, including account management, contract calls and escrow funding.

## 11. Application and SDK

Use Next.js App Router, React, TypeScript, Tailwind CSS, shadcn/ui or equivalent, Rust/Soroban SDK and compatible Stellar SDKs. Use a minimal TypeScript backend for intelligence retrieval, indexing, notifications and noncritical metadata. Add PostgreSQL only if necessary. Keep authorization-critical state on-chain and privileged credentials server-side.

Required UI:

- Dashboard: protected balance, active security mode, pending approvals, blocked transactions and alerts.
- Wallet: send/receive, trusted recipients and spam-filtered transaction history.
- Policy Builder: templates, visual conditions/actions, preview and activation.
- Transaction Scanner: risk explanations, price valuation and recommended action.
- Approval Center: immutable intent details, approve/reject, required signatures and proof status.
- Security Center: scam alerts, spam inspection, trusted addresses, emergency lock and reporting.
- Account Security: signer types, public-key fingerprint, quantum authorization status, recovery limitations and policy downgrade protection.
- Business Settings: team members and approval roles.

Use a clean, responsive cybersecurity/fintech design: deep navy, neutral surfaces, emerald success, amber warnings, red blocks; accessible contrast and mobile usability. Explain alerts in plain language. Show which controls are advisory and which are enforced.

Expose a small reusable TypeScript interface for intent creation, risk scanning, policy evaluation and approval status. Document it for other Stellar builders. Do not spend hackathon time publishing a comprehensive SDK unless the core demo already works.

## 12. Implementation order and MVP boundaries

1. Inspect current repo, official SDKs, Testnet protocol support and integration credentials. Produce a compatibility matrix with versions, addresses, network and blockers.
2. Implement the native ML-DSA protected account and one actual successful Testnet transfer. Prove classical-only bypass fails.
3. Implement enforceable policy checks and authenticated risk registry. Demonstrate blocked transfers via direct contract invocation.
4. Add Cavos onboarding, Smart Account Kit/passkey approvals and Reflector valuation.
5. Add risk scanner, address poisoning and spam filtering.
6. Implement one real ZK authorization and one real Trustless Work escrow flow.
7. Build the minimal polished UI, SDK interface, tests, documentation and demo.

Required MVP: two usable profiles (Personal and Business), three enforceable policies, Quantum and Hybrid authorization, one private role proof, one protected escrow flow, and one risk registry integration. Standard mode can reuse the same engine. Do not expand into mainnet, mobile native, cross-chain, AI fraud models, decentralized reputation networks, full enterprise accounting or full regulatory compliance.

If time is limited, prioritize native ML-DSA authorization, on-chain policy enforcement and fraud blocking over optional UI. Clearly report incomplete integrations rather than claiming all are working.

## 13. Mandatory demo script

| Demo | Expected result |
| --- | --- |
| A — Valid quantum transfer | Create and fund a Testnet protected account; verify a real ML-DSA signature with the native host function and execute an allowed transfer. |
| B — Valid signature, malicious recipient | Even with valid ML-DSA authorization, the account rejects a transfer to an attested malicious recipient. Show the failed on-chain invocation. |
| C — Address poisoning | A similar-looking destination triggers an explainable warning and configured additional approval. |
| D — Dynamic limit | An XLM transfer exceeding a $500 policy using a fresh Reflector price requires approval. |
| E — Business payment | Cavos employee initiates; real ZK proof is verified; required manager/passkey and ML-DSA authorization are satisfied; eligible payment enters Trustless Work escrow. |
| F — Bypass attempts | Invalid signature, classical-only signing in Quantum mode, modified intent, replay, unauthorized direct transfer and unauthorized downgrade all fail. |
| G — Spam filter | Incoming suspicious transfers are hidden by default but remain inspectable and unchanged on-chain. |

The headline demo is B: **a cryptographically valid post-quantum signature is not enough to authorize a fraudulent transaction.**

## 14. Tests and benchmarks

Include reproducible Rust unit/integration tests and TypeScript/UI tests as appropriate. Cover valid/invalid ML-DSA signatures, Hybrid AND enforcement, classical-only bypass, signer/recovery/upgrade downgrade attempts, direct invocation bypass, revoked/stale attestations, stale/missing oracle data, precision and overflow, cumulative limits, duplicate approvals, ZK public-input mutation, proof replay, invalid credentials, expired intents, emergency freeze, double execution and escrow state consistency.

Measure actual Testnet transaction sizes, fees, resource usage and signing/verification latency. Compare ML-DSA variants only where feasible. Never invent benchmarks or passing test counts.

## 15. Deliverables and acceptance criteria

- Working Testnet frontend and deployed Soroban contracts with explorer links.
- Real native ML-DSA authorization and demonstrably enforced anti-scam policies.
- Verified ecosystem integrations, with explicit status and reproducible evidence for each.
- Source code, `.env.example`, setup instructions, test commands and small developer integration example.
- Architecture diagram, threat model, compatibility matrix, trust assumptions and measured benchmarks.
- Demo script with valid and rejected on-chain transactions.
- Documented limitations: no guarantee of detecting all fraud, no reversal of finalized transfers, no network-wide spam blocking, no protection for unrelated wallets, no claim of full post-quantum security or independent audit.

Do not mark the project complete until actual results are recorded. A polished mockup is not a substitute for a working authorization contract.

**AegisQ — Protect Before You Sign. Prepare for What Comes Next.**
