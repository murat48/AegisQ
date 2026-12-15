# AegisQ — Frontend Implementation Prompt

## 1. Product and objective

Act as a senior product designer and frontend engineer. Build a polished, responsive, functional frontend for **AegisQ — Quantum-Ready Transaction Firewall for Stellar**. Read the project's README.md and inspect existing contracts, SDK adapters and application code before implementing. Preserve working integrations. AegisQ is a transaction security layer for individuals, families, businesses, DAOs and AI agents, not a generic crypto wallet or exchange.

**Brand:** AegisQ  
**Tagline:** Protect Before You Sign.  
**Track:** Open / Builder Tools  
**Default network:** Stellar Testnet, clearly labeled.

## 2. Technology and architecture

- Next.js App Router, React, strict TypeScript, Tailwind CSS, shadcn/ui, Lucide icons. Use compatible installed versions; do not blindly upgrade dependencies.
- Use real SDK adapters for Cavos, Stellar Smart Account Kit, Passkey Kit, optional Stellar Wallets Kit, Reflector, Trustless Work and the project’s Soroban contracts. Reuse existing integrations rather than building competing wallet flows.
- Organize components by feature: onboarding, accounts, policies, scanner, approvals, escrow, security, quantum authorization and private authorization.
- Separate presentation, typed domain models, SDK adapters, server-only intelligence services and query/state management. Use server components where suitable and client components for browser signing and interactive forms.
- Never expose service credentials or private keys. Keep ML-DSA signing local using the reviewed key-management adapter; do not implement ad hoc cryptography in UI code.
- Use canonical transaction intents returned by the domain layer. All approvals, signatures and proofs must reference the same immutable intent. Never rely on frontend policy checks as enforcement.

## 3. Visual identity

Create a premium cybersecurity-fintech product inspired by the clarity of enterprise security dashboards and modern banking applications, without copying any existing brand.

| Token | Value |
| --- | --- |
| Dark canvas | #0B1220 |
| Dark surface | #111C2E |
| Elevated surface | #172438 |
| Borders | #28364A |
| Primary text | #F1F5F9 |
| Secondary text | #A8B5C7 |
| Brand accent | #60A5FA |
| Success | #34D399 |
| Warning | #FBBF24 |
| Danger | #F87171 |
| Quantum accent | #A78BFA |

Support light mode with semantic tokens and accessible contrast. Use Geist or another legible sans-serif, and a monospace face for addresses, hashes and technical values. Use a restrained shield-inspired AegisQ mark with a stylized Q; keep it legible at favicon size. Avoid neon overload, excessive gradients, glassmorphism, oversized headings, generic crypto illustrations and gratuitous animation. Use whitespace, clear alignment and meaningful status indicators. Never communicate security status by color alone.

Desktop: collapsible left navigation (~240px), top bar with account switcher, Testnet indicator, notifications and account menu; fluid content region. Mobile: compact header, navigation drawer or bottom navigation for key tasks, stacked cards, touch-friendly controls, no horizontal page overflow. Support keyboard navigation, visible focus, accessible dialogs and reduced motion.

## 4. Public landing page (/)

Design a concise landing page with headline **Protect Before You Sign.** and supporting copy explaining enforceable transaction policies, scam screening and post-quantum account authorization. Primary CTA: Launch App. Secondary CTA: How It Works. Include a visual transaction flow (Scan → Evaluate → Authorize → Execute), Personal and Business use cases, quantum authorization explanation and integration names. Use accurate integration status, not fake partner endorsements, usage counters, testimonials or audit claims. Include a clear Testnet/prototype notice.

## 5. Onboarding (/onboarding)

1. Choose Personal or Business workspace. Other profiles can be visible as templates only.
2. Sign in using Cavos supported methods or connect an external Stellar wallet through Stellar Wallets Kit.
3. Create or select a protected smart account using Smart Account Kit and supported signer adapters.
4. Choose Standard (Passkey), Quantum (ML-DSA required), or Hybrid (Passkey AND ML-DSA). Explain that external/Cavos balances are not automatically protected.
5. Configure recovery according to the actual account implementation; disclose limitations and require acknowledgment before funding.
6. Activate a supported policy template and fund the protected account on Testnet.

Show step progress, network checks, deployment transaction hashes, errors and resumable status. Do not display an account as quantum-protected until on-chain configuration is verified. Distinguish login from authorization to spend.

## 6. Application routes and screens

| Route | Purpose |
| --- | --- |
| /app | Security dashboard |
| /app/wallet | Protected account balances, send/receive and history |
| /app/scanner | Transaction risk scanner and simulation |
| /app/policies | No-code policy builder and active policies |
| /app/approvals | Pending transaction intents and approvals |
| /app/security | Threat intelligence, spam, trusted recipients and emergency controls |
| /app/account-security | Passkeys, ML-DSA, signers and recovery |
| /app/escrow | Trustless Work protected payments |
| /app/team | Business members, roles and approval permissions |
| /app/activity | Security and transaction audit trail |
| /app/settings | Preferences, network and integration status |

### Dashboard

Display protected balance, verified authorization mode, active policy count, pending approvals and blocked attempts (only measured or clearly labeled fixture data). Make Scan Transaction and Send Protected Payment primary actions. Include recent security alerts, pending approvals, asset balances and a concise integration health panel. Use charts only when real data supports them. Distinguish advisory warnings from actual on-chain rejection.

### Protected wallet

Show protected account address, asset balances, valuation freshness, funding and receive instructions, copy controls and explorer links. Show external/Cavos accounts in a separate unprotected section. Send form requires asset, amount and full destination; resolve addresses safely and validate network. Display fees, available balance and trustline/asset constraints where applicable. Preserve full issuer identity, token decimals and exact amounts. Use integer-safe domain values, not floating-point money arithmetic.

### Transaction scanner

Create a three-step experience: Enter transaction → Review risks → Authorize or request approval. Display recipient reputation, full address, first-time recipient status, address similarity, asset/contract reputation, simulation results, Reflector quote and triggered policy rules. Show data source, timestamp and expiry. Unknown or stale intelligence must not appear safe. Show heuristic risk categories LOW, MEDIUM, HIGH, CRITICAL, UNKNOWN; never present scores as fraud probabilities.

For address poisoning, show trusted and proposed addresses side by side, highlight matching prefix/suffix and differing characters, and require full-address review. Similarity alone is not proof of fraud. Never offer a bypass for a hard-blocked policy. Display preflight rejection separately from a submitted on-chain rejection; show a transaction hash only if one exists.

### No-code policy builder

Provide a visual rule editor with bounded condition/action selectors, AND/OR groups, USD or asset-specific values, approval thresholds and a readable policy preview. Start with three working policies: block attested malicious recipients; require approval for new recipients; enforce a dynamic USD threshold. Offer Personal and Business templates; Family, DAO and AI Agent templates are optional. Show draft versus active on-chain version, publishing cost, permissions, validation errors and activation confirmation. Explain conflict handling and accumulated authorization requirements. Never imply unsupported conditions are enforceable; disable them with an explanation. Include a read-only policy simulator labeled as advisory.

### Approval center

Show queue filters, immutable intent details, initiator, full recipient, asset, amount, risk findings, policy version, required distinct approvers, delay countdown, expiration and authorization/proof status. Provide approve/reject actions only for eligible roles. Passkey and ML-DSA approval must use the correct bound payload. Refresh on-chain state before signing/executing. Approval is not execution. Show stale approval, changed intent, expired request and duplicate approval errors. Provide timeline and explorer evidence for confirmed state transitions.

### Security center

Provide tabs for scam alerts, address poisoning, spam/dust transfers, trusted recipients, and risk registry. Show evidence sources and freshness. Spam is hidden by default only in the interface; allow users to reveal it. Render suspicious memos/domains as safe text, not clickable links. Do not auto-delete assets. User reports are pending review, not automatic blacklisting. Emergency freeze requires explicit confirmation, shows on-chain status and explains recovery/unfreeze requirements. Do not suggest freezing can reverse finalized payments.

### Quantum account security

Show current verified account security mode, required signature algorithms, ML-DSA variant, public-key fingerprint, signer types, authorization policy, recovery limitations and protocol availability. Provide a guided local key setup through the actual signing adapter. Show signing progress and network resource errors. Never render private key material in the dashboard, logs or analytics. For Hybrid mode show separate Passkey and ML-DSA requirements over the same intent, both mandatory. Clearly distinguish ML-DSA account authorization from classical Stellar transaction envelope signatures and classical ZK proofs. Do not label the entire application quantum-safe.

### Private authorization (within business intent details)

Provide a ZK proof panel for issued membership/private spending credentials. Explain what remains private and what is public on Stellar. Generate proofs locally where supported; show generation, verification and failure states. Mark proof valid only after actual on-chain verification or clearly labeled preflight verification. Do not transmit private witness data to analytics or logs. A proof never replaces mandatory ML-DSA authorization.

### Protected payments / escrow

Show Trustless Work escrow identifier, asset, amount, roles, status, funding/release/refund/dispute actions only as supported. Explain who controls funds after escrow funding and which AegisQ policies still apply. Show linked intent and explorer evidence. Do not fund high/critical-risk payments automatically. Distinguish requested, funded, released, refunded and disputed states; never invent a settlement success.

### Business workspace

Provide a simple members table, invitation flow where supported, approver roles and permission assignment. Cavos users can initiate authorized requests, while protected smart accounts control funds. Keep personal and business workspace state isolated. Hide unauthorized actions and enforce permissions on-chain or at the appropriate backend boundary, not merely in UI. No full enterprise accounting in MVP.

### Activity and settings

Show a filterable chronology of confirmed transactions, approval events, registry updates, policy changes and blocked preflight attempts. Label off-chain records separately from ledger events. Show integration health, network, theme, security data freshness and actual configuration status. Provide copyable transaction hashes and verified explorer links.

## 7. Reusable components and interaction states

Build reusable AccountSwitcher, NetworkIndicator, SecurityModeBadge, RiskBadge, RiskEvidenceList, AddressComparison, AssetAmountInput, OracleQuote, PolicyRuleEditor, IntentSummary, AuthorizationStepper, ApprovalTimeline, ProofStatus, EscrowStatus, TransactionReceipt, IntegrationHealth and EmptyState components.

Every asynchronous action must handle loading, empty, success, error, offline, unavailable provider, stale data and retry where safe. For transactions: preparing → simulating → awaiting signature → submitting → pending ledger confirmation → confirmed/failed. Never display success before confirmation. Disable duplicate submissions and reconcile state after refresh. Use skeletons for initial reads, inline validation for forms and actionable error messages. Never fabricate balances, security incidents, proof validity or transaction hashes. Demo fixtures must be isolated and labeled on every relevant screen.

## 8. Mandatory user journeys

- Personal: onboard → create protected Quantum account → activate policy → scan safe recipient → sign with ML-DSA → confirm transfer.
- Fraud: scan a controlled Testnet recipient with authenticated malicious attestation → show reason → demonstrate on-chain rejection even with otherwise valid authorization. Do not label innocent real accounts malicious.
- Poisoning: compare similar addresses → trigger additional verification or approval under configured policy.
- Dynamic limit: fresh Reflector quote exceeds configured USD threshold → request approval.
- Business: Cavos member initiates → private role proof verified → required passkey/ML-DSA approvals → supported Trustless Work escrow funding → confirmed state.
- Bypass: demonstrate rejection of invalid/classical-only authorization in Quantum mode, modified intent and unauthorized policy downgrade.
- Spam: hide suspicious incoming records → reveal them → demonstrate ledger history unchanged.

## 9. Implementation order

1. Inspect existing repository and README.md, contract bindings and SDK compatibility. Build route shell, theme and typed adapters.
2. Complete onboarding, protected account view, scanner and one real end-to-end Quantum transaction.
3. Complete policy editor, on-chain block flow, address comparison and approval center.
4. Integrate Reflector valuation, private authorization and supported Trustless Work flow.
5. Complete dashboard, security center, business workspace and activity UI using real state.
6. Test desktop/mobile layouts, keyboard navigation and critical workflows. Record integration blockers; do not substitute mock success for real functionality.

## 10. Acceptance criteria

- Responsive UI tested at approximately 375px, 768px and 1440px; no clipped controls or inaccessible dialogs.
- Real protected account state and transaction outcomes accurately represented.
- Complete allowed and blocked transaction journeys with understandable explanations.
- No classical-only bypass presented in Quantum/Hybrid modes; no private key or witness leakage.
- Actual data source and freshness visible for security and oracle decisions.
- Unit/component tests for risk presentation, address comparison, policy validation, exact amounts and authorization state; end-to-end tests for primary flows where feasible.
- Provide screenshots of actual implemented pages, setup instructions, environment template, integration status and known limitations.
- Build and type-check successfully using repository scripts. Report actual results only.

Prioritize a small, convincing, working security product over a large mock dashboard. The flagship demo is a valid ML-DSA signature that cannot override an on-chain scam-blocking policy.
