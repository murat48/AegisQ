# AegisQ web

The frontend for AegisQ, a quantum-ready transaction firewall on Stellar **Testnet**. It deploys and drives the
protected-account and security-registry contracts in [`../contracts`](../contracts).

Stack: Next.js 16 (App Router), React 19, strict TypeScript, Tailwind 4, shadcn/ui (Base UI), Lucide,
`@stellar/stellar-sdk` 17.5, `@noble/post-quantum` 0.8 (ML-DSA-65).

## Setup

```bash
cd web
npm install
cp .env.example .env.local   # optional: every value has a Testnet default
npm run dev                  # http://localhost:3000
```

The escrow page needs one server-side secret: a **Trustless Work Testnet API key** from the Trustless Work BackOffice
(API Keys → Testnet → Request an API Key). Put it in `web/.env.local`, which git ignores:

```bash
TRUSTLESS_WORK_API_KEY=<id>.<secret>
```

For Cavos add the public app id (dashboard → project → "Production context" id) and register `http://localhost:3000` and
`http://localhost:3100` as allowed web origins and `http://localhost:3000/app/settings`, `http://localhost:3100/app/settings` as callback URLs:

```bash
NEXT_PUBLIC_CAVOS_APP_ID=cav_…
# NEXT_PUBLIC_CAVOS_ENVIRONMENT=production   # default; "development" only if that console environment is set up
```

Do not use a key from Cavos's "Create API key" page: those are secret server credentials and the wallet SDK does not need them.

The Trustless Work key never reaches the browser: the browser calls `/api/escrow/<action>`, which forwards only the allowlisted single-release endpoints to
`https://dev.api.trustlesswork.com`. Without the key the rest of the app works and the escrow page says what is missing.

Requirements: Node 24 and network access to `soroban-testnet.stellar.org`, `horizon-testnet.stellar.org`,
`friendbot.stellar.org`, `api.stellar.expert` (server-side, for the directory lookup) and `dev.api.trustlesswork.com` (server-side, escrow).

| Command | What it does |
| --- | --- |
| `npm run build` / `npm start` | Production build / server |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint |
| `npm test` | Vitest unit and component tests (domain logic, ML-DSA, security components) |
| `npm run test:e2e` | Playwright against the production build (run `npm run build` first). Install the browser once with `npx playwright install chromium` |

`e2e/journeys.spec.ts` runs on the real Testnet. It creates a vault, gets Friendbot-funded keys, deploys a new
protected account, sends 5 XLM, then tries the attested malicious fixture. That takes about 1–2 minutes and
depends on the public Testnet services. Set `E2E_SKIP_TESTNET=1` to run only the offline-safe specs.
It also runs the approval journey: two distinct approvers approve a 150 XLM request, then the owner executes it with ML-DSA.

`e2e/wallet.spec.ts` covers the external-wallet session. **No real wallet extension runs in CI.** A test double of the Varial (Freighter)
extension answers the `@stellar/freighter-api` message protocol and signs with a Friendbot-funded key held by the test. The kit's modal,
the Varial module, the network check, AegisQ's transaction-hash check and the Testnet submissions are real.
`e2e/hybrid.spec.ts` onboards a Hybrid account on Testnet with Chromium's **CDP virtual authenticator** (software, not
hardware), sends 5 XLM signed with both factors, then removes the authenticator and checks that nothing is submitted.
WebAuthn refuses IP-address origins, so the suite runs on `http://localhost:3100`.

Screenshots are written to [`../docs/screenshots`](../docs/screenshots).

## How keys are handled

- When you first sign up, the browser creates a vault in `localStorage`. It is encrypted with AES-GCM, using a key derived
  from your passphrase with PBKDF2-SHA256 at 600k iterations. The unlocked key exists **only in memory**, so a reload locks the vault again.
- The vault holds the **ML-DSA-65 seed**, the **guardian** key (which can only freeze the account), and, for a local session,
  a Friendbot-funded **fee key** (an Ed25519 key that only pays fees and cannot move protected funds). With an external wallet
  connected, the wallet pays fees instead. Testnet approver keys created on the Approvals page for demos are kept here too.
- No key is ever sent to a server. The only server route is `/api/intel`, a cached StellarExpert directory lookup
  that receives public addresses.
- Before any account is shown as quantum-protected, it is checked on-chain: its wasm hash must equal
  `NEXT_PUBLIC_AEGISQ_ACCOUNT_WASM_HASH`, and its stored ML-DSA public key must match the local key's fingerprint.

## Integration status

| Integration | Status in the UI |
| --- | --- |
| Protocol 30 ML-DSA-65 (CAP-0087) | **Live on Testnet**: every payment and admin change is signed in the browser and verified in `__check_auth` |
| AegisQ security registry | **Live on Testnet**: HIGH/CRITICAL attestations are enforced by the account contract (error #4) |
| StellarExpert directory | **Off-chain, advisory**: these are mainnet labels, shown as context only and never enforced |
| Horizon account age / first-time recipient / look-alike detection | Off-chain, advisory |
| Scan & send assets | XLM and Testnet USDC (USDC must be allowed on Policies). For USDC the scanner checks the recipient's USDC trustline, simulates the USDC transfer, values it with Reflector's USDC feed and reads the USDC daily spend. Limits in the policy are in asset units, and the daily limit counts per asset. Dashboard, Wallet, transfer history and the fee-payer, Cavos and wallet cards show USDC next to XLM; a classic account without a USDC trustline is labelled so, and its card offers "Add USDC trustline". The fee-key, wallet and Cavos cards can also swap XLM → USDC on the Testnet DEX into that same unprotected account (quote shown, at least 95% of it or the swap fails, trustline added first if missing) and move XLM or USDC into the protected account (asset selector, balance and trustline checked before signing) |
| Reflector (USD valuation) | **Live on Testnet (account code v4)**: the policy can set a USD threshold per direct payment. The contract reads Reflector's XLM/USD price in `__check_auth`; above the threshold the payment needs approval, and a missing or stale price fails closed (#22/#23). The scanner shows the source, price, timestamp, age and the account's own on-chain valuation. Older accounts show the quote for information only |
| Stellar Wallets Kit 2.8 | **Live**: an external wallet (Varial/Freighter, xBull, Lobstr, Albedo, …) can be the session and fee payer. AegisQ submits a wallet-signed transaction only if its hash equals the one it built and the signature is from the connected address. The wallet's own balance is not protected. MetaMask is left out: its Stellar adapter only opens Pubnet sessions, and loading it made the page try to connect to the MetaMask extension |
| Approval manager | **Live on Testnet (account code v2)**: payments above the per-transaction limit go through request → distinct approvals of the exact intent hash → ML-DSA execution, with all conditions re-checked at execution |
| Cavos (`@cavos/kit` 0.7.1) | **Live on Testnet (manual sign-in)**: onboarding step 2 (session: Cavos) or Settings → "Sign in with Cavos"; Google sign-in returns to the page it started from (`@cavos/kit` 0.7.1 ignores the configured redirect URI), so both `/onboarding` and `/app/settings` must be in the Cavos dashboard's Callback URLs for each origin (Google, or an emailed code for Gmail/Outlook/Proton-type domains). The Cavos account is a classic G… account whose key stays in the Cavos vault; it can be the session fee payer, hold escrow roles and fund the protected account. AegisQ submits only the exact transaction it built, with a valid signature from that account. Shown as **unprotected** |
| Hybrid mode (passkey AND ML-DSA) | **Live on Testnet (account code v3)**: chosen at onboarding, or added and removed later on Account security. Every authorization needs a WebAuthn assertion and the ML-DSA signature over the same payload, both verified on-chain. Uses the browser WebAuthn API directly |
| Standard mode (passkey only), Passkey Kit, Smart Account Kit | Not offered: a passkey alone is classical and would remove quantum protection |
| Trustless Work (escrow) | **Live on Testnet**: single-release escrows in Circle Testnet USDC. The API builds each transaction; AegisQ decodes and checks it (source, contract, function, role address, amount, roles, asset, auth entries, fee ceiling) before signing, and confirms every hash on Stellar RPC. Funding is a USDC transfer from the protected account, so ML-DSA and all policy rules (including the USD limit) apply. Release, dispute and refund follow Trustless Work's roles. High/critical-risk receivers are refused |
| ZK private approver (role gate) | **Live on Testnet (prototype)**: on Approvals, create member credentials (secret kept in the vault, only the commitment is shared), deploy a k-of-N role gate and add it to the policy with ML-DSA. On a request, "Approve privately" generates a Groth16 proof in the browser (snarkjs, about 1 s) and submits it to the gate, which verifies it on-chain and approves as one policy approver once k distinct members have proved. The proof hides which member approved. The submitting fee payer is public, and the setup's phase 2 is single-party, so it is not production-grade |

Every rule the UI calls "enforced on-chain" is enforced by the deployed contract. Rules it cannot enforce yet are
labelled advisory or unavailable. Fixtures are labelled as fixtures.

## Known limitations

- **Testnet only.** `src/lib/config.ts` throws if pointed at another network, and Friendbot is assumed to be available.
- **ZK private approver is a prototype.** Its Groth16 phase 2 has one contributor (AegisQ, entropy discarded); a production gate needs a multi-party ceremony and a new gate wasm. The fee payer that submits a proof is visible on-chain and links submissions made with the same key. The group's member list (commitments) is kept in this browser; members need it to prove.
- **Single-browser keys.** New accounts (code v5) can have an offline ML-DSA recovery key with a timelock (Account security → Recovery key). Without one, or on older accounts, losing both the vault and its encrypted backup locks the funds permanently.
- **Event history is limited to RPC retention (about 7 days).** The activity, first-time-recipient and spam checks only see that window.
- **Lists are local to this browser.** Trusted recipients, the team list and user reports live in `localStorage`. Reports are not
  published to the registry; only allow-listed publishers can attest.
- **The on-chain rejection demo is bounded.** "Record on-chain rejection" builds the footprint by hand because a failing simulation
  returns none. It is offered only for errors #1, #4 and #5.
- **The ML-DSA signature is large (3309 B), so an auth entry is about 4.5 KB per transaction.** This is well within Testnet's 132 KB limit
  (see [`../docs/testnet-results.md`](../docs/testnet-results.md)).
- **Hybrid mode has two single points of failure.** Losing either the passkey or the ML-DSA key locks the account. Removing the passkey
  itself needs both. The passkey is bound to the site's hostname (rpId), so an account created on `localhost` cannot be used from another
  domain. Some browsers (notably Safari) only allow WebAuthn directly after a user gesture. If the passkey prompt does not appear, retry the action.
- **The USD limit covers single direct payments only.** The daily limit is still counted in token units. A Reflector price is at most one
  update (5 minutes) old plus the policy's age bound, and it can move between the scan and the transaction. The contract decides with the
  price it reads at that moment. The UI maps XLM and USDC (both priced by Reflector; USDC is not assumed to be $1).
- **Escrow custody leaves AegisQ at funding.** After the USDC transfer, the escrow contract holds it: release needs the approver and the
  release signer, disputes are settled by the dispute resolver, and AegisQ limits and ML-DSA no longer apply. In this MVP the fee key (or
  connected wallet) holds the approver, service-provider, release-signer and platform roles, and the account's guardian key is the dispute
  resolver (Trustless Work forbids the resolver from opening a dispute). The escrow list is kept in this browser; the escrow state shown
  comes from Trustless Work's on-chain-validated record and our own read of the escrow's USDC balance.
- **Escrows are funded by a plain token transfer, not Trustless Work's `fund_escrow`.** The escrow contract tracks funding only through its
  token balance (verified in its source and on Testnet), so the result is the same. But no `FundEsc` event is emitted, and the transfer
  goes through the protected account's policy instead of Trustless Work's call. Only USDC (an issued asset) is supported: the API rejects
  native XLM.
- **Cavos accounts are not protected.** Their key is in the Cavos vault and spends without ML-DSA or AegisQ policy. Cavos sign-in
  needs a real Google or email login, so it is verified manually, not in the E2E suite. Email codes only reach domains that publish
  MTA-STS (Gmail, Outlook, Proton, …).
- **Not audited.** This is a prototype.
