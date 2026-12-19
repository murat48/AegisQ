<p align="center">
  <img src="logo.png" alt="AegisQ logo" width="480">
</p>

# AegisQ — a quantum-ready transaction firewall for Stellar

**AegisQ is a Soroban smart account that a classical key cannot drain.** It is a custom account whose only spending authority is an **ML-DSA-65** (FIPS 204) key. The key is verified on-chain with the native host function that Stellar **Protocol 30** introduced (CAP-0087). Every payment then passes an on-chain firewall:
- a scam registry;
- per-transaction, daily and USD (Reflector) limits;
- k-of-N approvals, which can be anonymous with ZK proofs.

A post-quantum recovery key protects against losing the account key.

**Live demo (Stellar Testnet):** https://aegis-three-ashy.vercel.app. Keys are generated in your browser and stay there, in an encrypted vault.

> **Stellar Testnet only.** Nothing is deployed to Mainnet. The contracts are **not audited**. See the [threat model](docs/THREAT_MODEL.md) for what is and isn't protected.

![Dashboard](docs/screenshots/app-dashboard.png)

**Contents:** [Try it in five minutes](#try-it-in-five-minutes) · [How it works](#how-it-works) · [Use cases](#use-cases) · [What is verified](#what-is-built-and-verified-on-testnet) · [Protected payments](#protected-payments-powered-by-trustless-work) · [Ecosystem integrations](#ecosystem-integrations) · [FAQ](#faq) · [Architecture](#architecture) · [Run it locally](#run-it) · [Honest limits](#honest-limits)

## Try it in five minutes

Everything runs on Stellar Testnet, where coins are free and worth nothing. You need a desktop browser; no wallet extension is required.

1. **Open** https://aegis-three-ashy.vercel.app and choose **Launch app**.
2. **Answer the first question.** *I'm new to blockchain* gives you Google or email sign-in (Cavos), sensible defaults and a plain-language note on every step. *I've used crypto wallets before* shows every option, including Freighter, xBull and other Stellar wallets. Protection is the same either way.
3. **Set up the account** (about two minutes). Newcomers get four steps: *Start*, *Sign in* (session and vault passphrase), *Create account* and *Fund*. **Create my keys** makes the ML-DSA key and a recovery key with recommended settings; download the recovery key, confirm, then **Deploy protected account**. *Customize settings* (and the experienced path) shows every option in eight steps: security mode, key, policy and recovery timelock. The app reads the account back from the ledger and checks its code hash and key before it calls it protected. Fund it with Testnet XLM in the last step.
4. **Follow "Getting started" on the dashboard.** It ticks off each step from the account's live state.
   - *Send a normal payment:* 1 XLM to a prepared test recipient. It goes through, signed with ML-DSA.
   - *Watch a scam payment get blocked:* 1 XLM to a prepared "malicious" test address. The scanner warns you first. **Record on-chain rejection** then submits it anyway with a valid ML-DSA signature, and the account contract refuses it on-chain with `RecipientBlocked (#4)`.
   - *Set your own limits* and *make sure you can get back in* (recovery key).
   - Also try a payment above the per-payment limit (100 XLM on Personal): the contract refuses it directly (`ApprovalRequired (#5)`); with approvers set, it becomes a request instead.
5. **Optional:** add approvers on **Policies**, open a request from **Scan & send**, and approve it from a second browser. The approver finds the request under **Approvals → Waiting for your approval** without the contract ID.

![Choosing an experience level](docs/screenshots/onboarding-experience.png)

## How it works

In plain words:

- **Your account is a small program on Stellar.** Instead of an ordinary account guarded by one classical key, AegisQ deploys a smart account for you. It accepts a payment only when an **ML-DSA-65** signature checks out on-chain. ML-DSA is the NIST post-quantum signature standard; Stellar Protocol 30 verifies it natively.
- **A valid signature is necessary but not enough.** Before any transfer, the account itself checks its rules: the asset is allowed, the recipient is not on the scam registry, and the amount is within the per-payment, daily and USD limits. Above the per-payment limit, a set of approvers must approve that exact payment first. These checks run on-chain, so they hold even if someone bypasses this app.
- **Your keys stay with you.** The ML-DSA key is created in your browser and stored encrypted with your passphrase. The session wallet (Cavos, Freighter or a local Testnet key) only pays network fees and cannot move protected funds.
- **Losing a device is survivable.** An optional offline recovery key can take over after a waiting period of your choice, during which your current key can cancel.

## Use cases

**Personal: a payment that cannot go to a scammer.** The scanner explains every risk before you sign. The decisive check happens in the contract: this payment carries a valid ML-DSA signature and is still refused on-chain.

![Scan & send refusing a payment to an attested malicious address](docs/screenshots/app-scanner-blocked.png)

**Business: large payments need several people.** Set approvers and a threshold (for example 2 of 3) on Policies. A payment above the limit becomes a request. Each approver signs the request's intent hash with their own wallet, and the owner executes it with ML-DSA; at that moment the contract re-checks the registry, freeze, expiry and the daily limit. Approvers see what waits for them in the Approval center, found from the chain. With ZK private approvals, a group can approve without revealing which member signed.

![Approval center: the approver inbox and a request ready to execute](docs/screenshots/app-approvals-ready.png)

**Protected payments: pay a supplier on delivery.** A Trustless Work escrow holds USDC until the work is approved. Funding is an ML-DSA-signed transfer from the protected account, so every limit applies. After funding, release or dispute and refund follow the escrow's roles. Each payment has its own escrow; only that amount is locked. A 5 USDC escrow was funded, delivered, approved and released on the live site ([transactions](#trustless-work-escrow-on-chain-evidence)).

**Recovery: a lost browser is not lost money.** The recovery key starts a timelocked key replacement. If the recovery key was stolen instead, the owner sees the pending recovery on Account security and cancels it with the current key.

## What is built and verified on Testnet

| Feature | How it works | Evidence |
| --- | --- | --- |
| **ML-DSA-65 account** | `__check_auth` calls `env.crypto().ml_dsa_65_verify` over `"AEGISQ-AUTH-V1" ‖ account ‖ Soroban payload`; signatures are made in the browser (`@noble/post-quantum`) | Demo A [6064d943…](https://stellar.expert/explorer/testnet/tx/6064d943f0ca23e08eddf6a15b4cd063aaaa711e9ad2b28fadf954afd488d5c8): 4.6 KB tx, 4.1M instructions (1% of limit), fee 0.0027 XLM |
| **Scam firewall** | On-chain security registry, checked inside `__check_auth`; a valid signature cannot override it | Demo B [dc0651dd…](https://stellar.expert/explorer/testnet/tx/dc0651dddcbd80245efdf46210fd4853846a5478616ab2fc977d75318f2b588b): rejected on-chain, `RecipientBlocked (#4)` |
| **Approval manager** | Above `max_per_tx`: request (ML-DSA), then distinct approvers sign the intent hash, then execute (ML-DSA). Approvers find their requests without the contract ID | Manual 200 XLM run and web E2E, [every tx linked](#approvals-k-of-n-on-chain-evidence) |
| **Hybrid mode** | Passkey (WebAuthn P-256) **AND** ML-DSA over the same payload; the passkey never replaces ML-DSA | [d18767a0…](https://stellar.expert/explorer/testnet/tx/d18767a08549b4ce03b80e27b7c7acddb36a9121aa8911ed4d9d27eed3c1d15b) |
| **Reflector USD limit** | `__check_auth` reads the live Reflector price; above the USD threshold, approval is required. A missing or stale price fails closed | Demo D [641cd6ba…](https://stellar.expert/explorer/testnet/tx/641cd6ba996d85c7573b42c3b09567a21ec7dbddf3a55e7c1c22b641bab7470a) |
| **Recovery key** (v5) | Offline ML-DSA recovery key and an owner-chosen timelock; the current key can cancel during it | Two-browser E2E: begin, owner cancel, begin, finish, pay with the recovered key ([results](docs/testnet-results.md#recovery-key-account-code-v5)) |
| **ZK private approvals** | Groth16/BN254 role gate: k of N members approve anonymously (Poseidon Merkle membership, a nullifier per intent). Each proof is sent from a one-time account | 2-of-3 E2E; nullifier reuse refused ([transactions](#approvals-k-of-n-on-chain-evidence)) |
| **Trustless Work escrow** | USDC escrows funded by ML-DSA under policy; every API-built tx is decoded and checked before signing | Release, over-limit refusal and dispute→refund, with every tx linked [below](#trustless-work-escrow-on-chain-evidence) |
| **Wallets** | Stellar Wallets Kit and Cavos as session/fee payers (they cannot move protected funds); USDC trustline and XLM→USDC swap | Web E2E and a manual Cavos run |
| **Attack suite (Demo F)** | 12 attacks submitted on-chain with forced footprints: wrong key, tampered signature, modified intent, replay, classical-only calls, policy downgrade, over-limit, forged recovery | **All 12 failed on-chain**, no funds moved ([table](docs/testnet-results.md#demo-f-attacks-on-testnet)) |

### Approvals (k-of-N): on-chain evidence

A payment above the per-transaction limit becomes a request. Approvers sign it, either openly with their own wallet or anonymously through a ZK role gate, and the owner then executes it with ML-DSA. At execution the contract checks the registry, freeze, expiry and daily limit again. Approvals alone can never move funds.

```mermaid
sequenceDiagram
  participant O as Owner (ML-DSA key)
  participant A as Protected account
  participant W as Approver wallet
  participant M as ZK group members
  participant G as Role gate
  O->>A: request_payment (ML-DSA)
  W->>A: approve (wallet signature)
  M->>G: approve_private (Groth16 proof, one nullifier each)
  G->>A: approve, once k members have proved
  O->>A: execute (ML-DSA)
  A->>A: re-check registry, freeze, expiry, daily limit
  A-->>A: transfer
```

| | Standard approval (manual, hosted site) | ZK private approval, 2 of 3 (E2E) |
| --- | --- | --- |
| Protected account | [`CD3BBK64…UU2T`](https://stellar.expert/explorer/testnet/contract/CD3BBK64OB43YYPJYQ7A6S4EVJB7AMFNQ5TCER4GI7ZJJ2I5MKORUU2T) | [`CDZKR5N6…LFHJ`](https://stellar.expert/explorer/testnet/contract/CDZKR5N6XPERGPSMGEU3Y6RBSKLA5USZPJYB2WC6XGJGD5Y77PWQLFHJ) |
| Approvers set (ML-DSA `set_policy`) | [6119c4ff…](https://stellar.expert/explorer/testnet/tx/6119c4ff90455cee6d0c2bd66ee5516eb14636b9d949535a7ebd7e7029809302) | A 2-of-3 role gate counted as one approver |
| Request (ML-DSA) | [dedf7bb9…](https://stellar.expert/explorer/testnet/tx/dedf7bb9114f37374c52ed396f22d5cca2b97ef3532ed39d6bfa5b7fc427c515), 200 XLM | 12 XLM |
| Approvals | [1301a8aa…](https://stellar.expert/explorer/testnet/tx/1301a8aa6b91550d715edf2e49b9e9e3316b16037643a74a50990c589187e332) signed by the approver's own wallet [`GALDPLQ6…S7SA`](https://stellar.expert/explorer/testnet/account/GALDPLQ62RAX3V7RJE73D3C2F4SKHGCJ3MIYJ4MLU2EAIUXBDSUVS7SA) | Member 1 [8010a2f7…](https://stellar.expert/explorer/testnet/tx/8010a2f76405414fb5aceca8e1607bb865163abe3b012a5d60fc843e169a3444), member 2 [1c95c39b…](https://stellar.expert/explorer/testnet/tx/1c95c39bb6aa7953bac56208289932092e02c3fc57763f664528b24e083d324c); each from a one-time account |
| Replay | A distinct-approver check in the contract | Same proof again refused: `NullifierUsed (#2)` |
| Execute (ML-DSA) | [e2e4970e…](https://stellar.expert/explorer/testnet/tx/e2e4970edbf1f1757752bf9c155338917209e1bbc6eeace4280c11fd322a3ba2): 200 XLM transferred | [a679e3a0…](https://stellar.expert/explorer/testnet/tx/a679e3a08e0f2dc501d7bead34281dfaa299bed77bf40d987c7f2ccd85016c75): 12 XLM transferred |

In the standard run, the owner's transactions were paid by a **Cavos** account ([`GBPCTDKR…2T3L`](https://stellar.expert/explorer/testnet/account/GBPCTDKRZYJDYNK7CP3U3IXPHT62LQUYWISJOAJH7TFV5IKEYY6B2T3L)), and the approver used a separate wallet connected through Stellar Wallets Kit. The approver found the request under **Approvals → Waiting for your approval**, without the contract ID. On-chain, the ZK approvals show only the gate as the approver, plus a nullifier and the group root: not which members approved. More ZK runs and costs: [testnet-results](docs/testnet-results.md#zk-private-approver-role-gate).

**Not post-quantum, by design.** Wallet signatures (Ed25519) and Groth16 on BN254 are classical and would not resist a quantum attacker. They can only add a requirement; they cannot spend. Every request and every execution still needs the account's ML-DSA-65 signature.

### The quantum boundary

> No funds leave the account, and no key, policy, passkey or recovery setting changes, without an ML-DSA-65 authorization.

Classical parts (guardian, approvers, fee payer, passkey, ZK proofs, oracle, registry) can only **add** requirements or **deny** actions. They can never authorize spending on their own. A unit test grants every classical party auth and calls each privileged entry point; every call fails and the state is unchanged. Details: [THREAT_MODEL.md](docs/THREAT_MODEL.md).

## Protected payments, powered by Trustless Work

**Pay a supplier only when the work is delivered, from an account that a classical key cannot drain.** AegisQ creates a [Trustless Work](https://docs.trustlesswork.com/) single-release escrow for each payment and funds it from the protected account. The USDC waits in the escrow until the milestone is approved, then goes to the receiver; if there is a dispute, the dispute resolver can refund it.

![Who controls the money: AegisQ until funding, the Trustless Work escrow after](docs/screenshots/protected-payments-control.png)

```mermaid
flowchart LR
  PA[Protected account] -->|USDC transfer, ML-DSA signed| FW{"Firewall: registry, allowlist, per-tx, daily and USD limits, freeze"}
  FW -->|passes| ES[Trustless Work escrow]
  FW -->|fails| NO[refused by the account contract, nothing locked]
  ES -->|delivered, approved| REL[Release to receiver]
  ES -->|dispute| RES["Dispute resolver settles, e.g. refund"]
```

**How it differs from an ordinary escrow**
- **The funding passes the account firewall.** It is a plain USDC `transfer` out of the protected account, so it needs the ML-DSA-65 signature and every policy rule applies: scam registry, asset allowlist, per-transaction, daily and Reflector USD limits, freeze. High- and critical-risk receivers are refused before an escrow is even created.
- **AegisQ checks what Trustless Work asks it to sign.** The API key stays on the server (`/api/escrow/<action>`). The API returns unsigned transactions, and AegisQ decodes each one before signing: one call to the expected contract and function, the agreed amount, roles and asset, auth only for that call, and a fee of at most 1 XLM. Every hash is then confirmed on Stellar RPC.
- **Only the payment is locked.** Each payment gets its own escrow; the rest of the balance stays in the protected account under its policy.

**The security boundary after funding.** Once the USDC is in the escrow, Trustless Work's contract and roles control it: release needs the approver's and release signer's signatures, and the dispute resolver settles disputes. AegisQ's policies and ML-DSA no longer apply to that money, and these role keys are classical (Ed25519). In the runs below, the session fee key held the approver and release-signer roles and the account's guardian key was the dispute resolver. Trustless Work keeps 0.3% on release and on resolution.

### Trustless Work escrow: on-chain evidence

Every link opens the transaction on Stellar Expert (Testnet); all are successful, and the amounts were checked on Horizon.

| Step | Release, 5 USDC (hosted site) | Release, 0.5 USDC (E2E) | Dispute → refund, 0.5 USDC (E2E) |
| --- | --- | --- | --- |
| Escrow contract | [`CAWBDAR7…ZXLS`](https://stellar.expert/explorer/testnet/contract/CAWBDAR7P4E5ZRMNZ2ZAEMXKM3OHANSBQZLCHLUR7Z7S26QQYANIZXLS) | [`CC73HQKT…Q5AK`](https://stellar.expert/explorer/testnet/contract/CC73HQKTK7TYGRKMX2OKNU6XT7IDB6IXGKX5IU2A47ZHEG6PZRIFQ5AK) | [`CCH3HJTI…RQS4`](https://stellar.expert/explorer/testnet/contract/CCH3HJTIWWVKMPVPRZXVOTAAK5ZZA6FE2YEVKEVCTFHLH3UUVQX4RQS4) |
| Protected account (funder) | [`CCAYRWVN…QHRI`](https://stellar.expert/explorer/testnet/contract/CCAYRWVNZGVHC7PO4PEM7XYJSDS6LGKHTJTOJXX3HVN3UDZDPNJHQHRI) | [`CCW5CUIF…43TB`](https://stellar.expert/explorer/testnet/contract/CCW5CUIFUVGHRIKT2N3XMZG4A5RHUNNOOBTNAZEGAWAKJLVDL7DW43TB) | [`CCW5CUIF…43TB`](https://stellar.expert/explorer/testnet/contract/CCW5CUIFUVGHRIKT2N3XMZG4A5RHUNNOOBTNAZEGAWAKJLVDL7DW43TB) |
| Deploy escrow | [ed653491…](https://stellar.expert/explorer/testnet/tx/ed653491e7d0867bc84997fae2b12dd6e2128c49aeaaf0544780117cc31cf7ef) | [c8a79ced…](https://stellar.expert/explorer/testnet/tx/c8a79ced967111d6e87395efa9cf08b4c688db04ed43d205a6a12d57258ed799) | [d36ea5ef…](https://stellar.expert/explorer/testnet/tx/d36ea5ef3b6ff5a4948e33d4d3b5579af6e176d6cf72e79d2215dce4c16f73c5) |
| Fund (ML-DSA) | [cb6155ef…](https://stellar.expert/explorer/testnet/tx/cb6155ef769e21bd3b24fab55e53242cb81040cd0ed8ed3ed83bca53acb93618) | [7a650a2d…](https://stellar.expert/explorer/testnet/tx/7a650a2dab5d4313a0d14f43331eacc34e6c0397ab63bbf54ca1bb7683f6e58c) | [762a2756…](https://stellar.expert/explorer/testnet/tx/762a275648cb77eee4b949cc9d430e3708073bf74255781c7147caa27f19f056) |
| Milestone delivered | [e9d83074…](https://stellar.expert/explorer/testnet/tx/e9d830749d291db6d9c8789fb19af778ac9a19eda18d3232e75089635f3378f6) | [51ca2b29…](https://stellar.expert/explorer/testnet/tx/51ca2b2932ff9ac0893962d5c7c8a3c4c39da99ed2b4871b8996794ace6bf9f6) | |
| Approve | [9734d2a8…](https://stellar.expert/explorer/testnet/tx/9734d2a8c7a4b1b95a80aee2669252bac39589cd3b3287833191625df4ff7aa3) | [626c0e31…](https://stellar.expert/explorer/testnet/tx/626c0e31885dffa974bb259bae28e165995b4e9ab5b98242aa72c0c98a4f690a) | |
| Dispute | | | [75e529e2…](https://stellar.expert/explorer/testnet/tx/75e529e201eab4b917c13d78219ad72be69c542c652d9b89d185f934f5c7b7e0) |
| Release / refund | Release [5ab3695b…](https://stellar.expert/explorer/testnet/tx/5ab3695bb3302af99e2b40f1844481b5933c4ffd48106aaf5100c04cce1c68a7) | Release [a17830f6…](https://stellar.expert/explorer/testnet/tx/a17830f6f6f409c2ad336285f92d47de2a10601ab0c13eec4a27a5c4e8a3d31e) | Resolve (refund) [52570898…](https://stellar.expert/explorer/testnet/tx/525708988a4c785cf2b4c6d21c86e6e2591651a4510002667aa52e2bf169ffc7) |
| Result | Receiver got 4.985 USDC | Receiver got 0.4985 USDC | 0.4985 USDC back in the protected account |

**Over the limit.** A 2 USDC escrow (≈ $2) from the account with a $1 USD limit was refused by the account contract with `ApprovalRequired (#5)` during simulation, so no funding transaction exists for it and the escrow stayed unfunded. Full run notes: [testnet-results](docs/testnet-results.md#trustless-work-escrow-protected-payments).

![A released escrow in the app, with its evidence](docs/screenshots/protected-payments-released.png)

*A released escrow in the app, from another automated Testnet run: every step links to its transaction.*

**Limits.** Native XLM cannot be escrowed through the API, so escrows use Circle Testnet USDC. The over-limit case was refused in simulation, not by a submitted transaction. Trustless Work's API is a hosted service: AegisQ checks what it signs, but depends on the API to build transactions and index escrows.

## Ecosystem integrations

AegisQ uses three of the hackathon's bonus tools (Reflector, Trustless Work, ZK on Soroban), a passkey smart-wallet mode, and two more ecosystem tools (Cavos, Stellar Wallets Kit). None of them can spend from the protected account: that always takes an ML-DSA-65 signature ([the quantum boundary](#the-quantum-boundary)).

| Tool | Used for | Code | Testnet evidence |
| --- | --- | --- | --- |
| [Reflector](https://reflector.network/) | USD limit checked on-chain | [contracts/protected-account](contracts/protected-account/src/lib.rs) | Demo D [641cd6ba…](https://stellar.expert/explorer/testnet/tx/641cd6ba996d85c7573b42c3b09567a21ec7dbddf3a55e7c1c22b641bab7470a) |
| [Trustless Work](https://docs.trustlesswork.com/) | Escrow for pay-on-delivery | [web/src/lib/escrow](web/src/lib/escrow) | [three runs, every tx linked](#trustless-work-escrow-on-chain-evidence) |
| ZK on Soroban | Anonymous k-of-N approvers | [contracts/role-gate](contracts/role-gate), [zk](zk) | [d2b23a0b…](https://stellar.expert/explorer/testnet/tx/d2b23a0b7c363cc5e0136110ee63fd356ad1f3f6be88e02bec0a6edfd721e415) |
| Passkey (smart wallet) | Hybrid mode: passkey **and** ML-DSA | [web/src/lib/keys/passkey.ts](web/src/lib/keys/passkey.ts) | [d18767a0…](https://stellar.expert/explorer/testnet/tx/d18767a08549b4ce03b80e27b7c7acddb36a9121aa8911ed4d9d27eed3c1d15b) |
| [Cavos](https://docs.cavos.xyz/) | Google or email sign-in; fee payer | [web/src/lib/wallet/cavos.ts](web/src/lib/wallet/cavos.ts) | [5d162630…](https://stellar.expert/explorer/testnet/tx/5d162630d8e4c73e1b7a186b3ee1990a476408faa492a5c789615e9c0fd55ceb), [d1fe7e72…](https://stellar.expert/explorer/testnet/tx/d1fe7e72100c3d4ed235348859125251bf25b3074a52ddea614dd636333ae84d) |
| [Stellar Wallets Kit](https://github.com/Creit-Tech/Stellar-Wallets-Kit) | Freighter, xBull, Lobstr and others as fee payer | [web/src/lib/wallet/wallets-kit.ts](web/src/lib/wallet/wallets-kit.ts) | Wallet E2E ([STATUS](docs/STATUS.md)) |

### Reflector: a limit in dollars

A token-amount limit drifts with the price; users think in dollars. With a USD limit in the policy, `__check_auth` reads `lastprice` from Reflector's Pulse CEX/DEX feed ([`CCYOZJCO…RN63`](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63)) for each direct transfer. Above the threshold the payment must go through approvals (`ApprovalRequired #5`). If the price is missing (`#22`) or older than 300 s (`#23`), the direct transfer is refused: an oracle outage never removes the limit. Scan & send shows the same USD value before signing (`quote_usd`), and USDC is valued through the feed's USDC price. The USD limit is optional and set on **Policies**.

### Trustless Work: pay on delivery

Single-release USDC escrows, funded with ML-DSA through the account firewall. See [Protected payments](#protected-payments-powered-by-trustless-work).

### ZK on Soroban: anonymous approvers

Members of an approver group prove membership in a Poseidon Merkle tree without revealing which member they are. Proofs are Groth16, made in the browser with circom and snarkjs; the **role gate** contract ([`CBLEG4XC…NDO2`](https://stellar.expert/explorer/testnet/contract/CBLEG4XCWUM7KY7AG7JYOHFIB27EIB2O6E5QM7XHYL2U442WHRMENDO2)) verifies them on-chain with Soroban's BN254 host functions (`g1_msm`, `g1_add`, `pairing_check`) and burns each nullifier. After `k` distinct proofs it approves the payment as one policy approver. One verification costs about 28.7M instructions (7% of the limit). Details: [zk/README.md](zk/README.md).

### Passkey: Hybrid mode

The protected account is a Soroban smart wallet. In Hybrid mode it stores a WebAuthn P-256 passkey and requires **both** the passkey and the ML-DSA signature over the same payload, verified with `secp256r1_verify`. The passkey never replaces ML-DSA. AegisQ calls the browser's WebAuthn API directly; it does not use the Passkey Kit library.

### Cavos: sign in without a wallet

Newcomers sign in with Google or an emailed code. Cavos maps the login to a classic Stellar Testnet account whose key stays in the Cavos vault (an iframe on `vault.cavos.xyz`), never in AegisQ.

```mermaid
flowchart LR
  U[User] -->|Google or email| CV[Cavos vault]
  A[AegisQ] -->|unsigned tx| CV
  CV -->|signed tx| CHK{same hash and valid signature?}
  CHK -->|yes| RPC[Stellar Testnet]
  CHK -->|no| X[refused]
```

- **What it does:** pays network fees (deploy, requests, approvals, escrow steps), funds the protected account, and can hold Trustless Work roles.
- **What it cannot do:** move protected funds. The protected account accepts only ML-DSA.
- **Check before submitting:** AegisQ accepts the vault's output only if it is the exact transaction it built (same hash: operations, auth, fee and footprint) with a valid signature from the account or its Cavos control key (`checkCavosSignature`, unit-tested).
- **Configuration:** only the public app id (`NEXT_PUBLIC_CAVOS_APP_ID`); no Cavos secret is used.

Manual run with a Google login, Cavos account [`GBPCTDKR…2T3L`](https://stellar.expert/explorer/testnet/account/GBPCTDKRZYJDYNK7CP3U3IXPHT62LQUYWISJOAJH7TFV5IKEYY6B2T3L):

| Step | Transaction |
| --- | --- |
| Account created, reserves sponsored by Cavos | [5d162630…](https://stellar.expert/explorer/testnet/tx/5d162630d8e4c73e1b7a186b3ee1990a476408faa492a5c789615e9c0fd55ceb) |
| Cavos-signed 5 XLM transfer into a protected account | [d1fe7e72…](https://stellar.expert/explorer/testnet/tx/d1fe7e72100c3d4ed235348859125251bf25b3074a52ddea614dd636333ae84d) |

Limits: Cavos sign-in is not in the automated E2E suite (it needs a real login). Holding escrow roles with a Cavos account uses the same signer path but has not been run on Testnet. The Cavos device key is tied to the site's origin, so a device approved on one origin asks again on another.

### Stellar Wallets Kit

Experienced users connect Freighter, xBull, Lobstr or another Stellar wallet as the fee payer. As with Cavos, AegisQ checks that the wallet signed the exact transaction with the connected address and on Testnet before submitting.

## FAQ

**Is this real money?** No. Everything runs on Stellar Testnet, and the app refuses any other network.

**Why does the app ask for my passphrase again after a reload?** The decrypted key lives only in memory. A reload, a closed tab or a new deployment of the site locks the vault again. This is deliberate.

**Where is my key?** In this browser's storage, encrypted with your passphrase (AES-256-GCM, key derived with PBKDF2-SHA256). Each site address has its own storage, so an account created on `localhost` is not available on the hosted site, and the reverse. From another browser you can add the account by its contract ID as watch-only, or take it over with the recovery key.

**What is the contract ID?** The address of your protected account. It starts with `C` and is shown on the Dashboard and the Wallet page. Your session wallet's address starts with `G`; it pays fees and is not protected by AegisQ.

**Why can't I execute an approved payment?** Only the owner's ML-DSA key can execute, so use the browser that created the account and unlock the vault. Under the request, the Approval center says which condition is missing.

**"Wallet did not sign with the connected address"?** The wallet signed with a different account than the one connected in AegisQ, or on another network. Select the connected account in the wallet (or disconnect and reconnect in Settings), and keep the wallet on Testnet.

**Does Cavos protect my funds?** No. Cavos gives you a Stellar wallet through Google or email sign-in. AegisQ uses it as the fee payer and to fund the protected account; it can also hold escrow roles. See [Cavos](#cavos-sign-in-without-a-wallet). Protected funds are the ones held by the protected account.

**Why is "Standard" (passkey only) mode off?** A passkey is a classical signature (secp256r1), so a passkey-only account would lose its quantum protection. Hybrid mode requires a passkey **and** ML-DSA.

## Architecture

```mermaid
flowchart LR
  U[Browser: vault with ML-DSA key, snarkjs prover] -->|signed auth entry + fee-payer envelope| RPC[Stellar RPC]
  RPC --> PA[Protected account<br/>__check_auth]
  PA -->|ml_dsa_65_verify| H[Protocol 30 host]
  PA -->|get recipient| REG[Security registry]
  PA -->|lastprice| REF[Reflector feed]
  PA -->|transfer| SAC[XLM / USDC SAC]
  G[Role gate<br/>Groth16 BN254] -->|approve intent| PA
  U -->|proof from a one-time account| G
  TW[Trustless Work API] -.->|unsigned tx, decoded and checked| U
```

| Component | Path |
| --- | --- |
| Protected account (v5) | [contracts/protected-account](contracts/protected-account) |
| Security registry | [contracts/security-registry](contracts/security-registry) |
| ZK role gate | [contracts/role-gate](contracts/role-gate) |
| Circuit and setup | [zk/](zk) ([ceremony transcript](zk/ceremony/transcript.json)) |
| Web app (Next.js) | [web/](web) |
| Testnet scripts (Demo A/B, Demo F) | [scripts/](scripts) |

## Testnet deployment

**There is no single AegisQ contract that holds everyone's money.** Each user deploys their own protected account during onboarding, from the same reviewed wasm. The app checks the wasm hash and the key fingerprint on-chain before it calls the account protected. The contracts below are shared by all accounts.

**Shared contracts and code**

| Item | Contract ID or wasm hash |
| --- | --- |
| Protected account wasm (v5, used for new accounts) | `1b4fa4c259f4a35cc8f7b596648d4b6bb5f5044f1d923cdb6141321bfaa7b9a6`, upload tx [8259f716…](https://stellar.expert/explorer/testnet/tx/8259f716c7705293a9d9887ce3266468c0e9146618e684a651f8301dace9f923) |
| Security registry (scam list) | [`CCDNWDHFAAOUPTRH2PNCJBSVFDZRK4HSVMFZ3WHRAPOOT4AKE2SMUVJQ`](https://stellar.expert/explorer/testnet/contract/CCDNWDHFAAOUPTRH2PNCJBSVFDZRK4HSVMFZ3WHRAPOOT4AKE2SMUVJQ) |
| Role gate wasm (ZK approvals) | `d83f2af70afb07a4babd3441bccde678078da95551f2069e9c1ae7cdba40b5b0`, upload tx [ad91a31c…](https://stellar.expert/explorer/testnet/tx/ad91a31c1fcfb13fa317b8f346e5ed808b14251b2fe6488bcfcff04ae7615ccd) |
| Reflector feed (USD) | [`CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63`](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63) |
| Trustless Work escrow deployer | [`CDHBR6AFWLSLZGAQSXGYRBUEMZHV4AYHH7EAXVOU5VKOV3P5LSERR37D`](https://stellar.expert/explorer/testnet/contract/CDHBR6AFWLSLZGAQSXGYRBUEMZHV4AYHH7EAXVOU5VKOV3P5LSERR37D) |
| XLM SAC | [`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`](https://stellar.expert/explorer/testnet/contract/CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC) |
| USDC SAC (Circle Testnet) | [`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) |

Older code versions (v1–v4) are still recognized; their hashes are in [web/src/lib/config.ts](web/src/lib/config.ts).

**Accounts and contracts behind the evidence in this README**

| Used for | Contract ID |
| --- | --- |
| Demo A (ML-DSA payment) and Demo B (scam blocked on-chain) | [`CDWLOTBOANB5AMAFNDXLNFV4TG63KHOKPXMAPGRRUWQMXRLQ3LBLD6EZ`](https://stellar.expert/explorer/testnet/contract/CDWLOTBOANB5AMAFNDXLNFV4TG63KHOKPXMAPGRRUWQMXRLQ3LBLD6EZ) |
| Demo D (Reflector USD limit) | [`CDOEL4JIZ3GX4TEX7WH5RTONYG2VTOQMXWXWE7DTCMBSBWL3VWHWLEBA`](https://stellar.expert/explorer/testnet/contract/CDOEL4JIZ3GX4TEX7WH5RTONYG2VTOQMXWXWE7DTCMBSBWL3VWHWLEBA) |
| Hybrid mode (passkey and ML-DSA) | [`CAO3RGHJ5PGQZ5675TUCK5LHVN3R2NU3EFQQ6MZM3KQUMU6L326DMKQR`](https://stellar.expert/explorer/testnet/contract/CAO3RGHJ5PGQZ5675TUCK5LHVN3R2NU3EFQQ6MZM3KQUMU6L326DMKQR) |
| Protected payments, 5 USDC on the hosted site | [`CCAYRWVNZGVHC7PO4PEM7XYJSDS6LGKHTJTOJXX3HVN3UDZDPNJHQHRI`](https://stellar.expert/explorer/testnet/contract/CCAYRWVNZGVHC7PO4PEM7XYJSDS6LGKHTJTOJXX3HVN3UDZDPNJHQHRI) |
| Protected payments, E2E release, over-limit and refund | [`CCW5CUIFUVGHRIKT2N3XMZG4A5RHUNNOOBTNAZEGAWAKJLVDL7DW43TB`](https://stellar.expert/explorer/testnet/contract/CCW5CUIFUVGHRIKT2N3XMZG4A5RHUNNOOBTNAZEGAWAKJLVDL7DW43TB) |
| Standard approval, 200 XLM on the hosted site | [`CD3BBK64OB43YYPJYQ7A6S4EVJB7AMFNQ5TCER4GI7ZJJ2I5MKORUU2T`](https://stellar.expert/explorer/testnet/contract/CD3BBK64OB43YYPJYQ7A6S4EVJB7AMFNQ5TCER4GI7ZJJ2I5MKORUU2T) |
| ZK approval, 2 of 3 | [`CDZKR5N6XPERGPSMGEU3Y6RBSKLA5USZPJYB2WC6XGJGD5Y77PWQLFHJ`](https://stellar.expert/explorer/testnet/contract/CDZKR5N6XPERGPSMGEU3Y6RBSKLA5USZPJYB2WC6XGJGD5Y77PWQLFHJ) |
| ZK role gate (CLI run) | [`CBLEG4XCWUM7KY7AG7JYOHFIB27EIB2O6E5QM7XHYL2U442WHRMENDO2`](https://stellar.expert/explorer/testnet/contract/CBLEG4XCWUM7KY7AG7JYOHFIB27EIB2O6E5QM7XHYL2U442WHRMENDO2) |

Escrow contracts are listed with their transactions under [Protected payments](#trustless-work-escrow-on-chain-evidence). Every run, with more accounts: [docs/testnet-results.md](docs/testnet-results.md).

## Run it

To run your own copy instead of the hosted demo:


Requirements:
- Node 24;
- for the contracts: Rust 1.96 with `wasm32v1-none` and stellar CLI 30.

```bash
# Web app (Testnet defaults built in)
cd web
npm install
cp .env.example .env.local      # optional; add a Trustless Work Testnet API key for escrow
npm run dev                     # http://localhost:3000 → "Launch app" → set up an account
```

Onboarding:
1. Asks whether you are new to crypto wallets. This changes defaults, explanations and the number of steps (four for newcomers, eight with every option), not the protection.
2. Creates an encrypted vault and a session: Cavos, a wallet, or a Friendbot-funded local fee key.
3. Generates an ML-DSA-65 key and an offline recovery key.
4. Deploys your protected account and verifies it on-chain.
5. Funds it.

Then you can use Scan & send, Policies, Approvals and Protected payments. Details: [web/README.md](web/README.md).

```bash
# Contracts
cargo test                      # 58 tests: account 49, role gate 8, registry 1
stellar contract build

# Attack suite on Testnet (throwaway in-memory keys, Friendbot-funded)
cd scripts && npm install && node demo-f.mjs > demo-f.json
```

## Tests

| Suite | Result |
| --- | --- |
| `cargo test` | 58 passed. Covers real ML-DSA-signed auth entries, real P-256 WebAuthn assertions, real snarkjs proofs, the quantum-boundary invariant and seeded fuzzing |
| Vitest (`web`) | 117 passed |
| Playwright on live Testnet | 23 tests; last full run 22 passed, the one failure (a recovery timing race) fixed and its 11 journeys re-run green. The journeys cover onboarding, scan & send, scam block, approvals, Reflector limit, escrow, USDC, ZK approval, recovery and layout |

## Measured costs (Testnet)

| | Size | CPU | Fee |
| --- | --- | --- | --- |
| ML-DSA payment | 4.6 KB of the 132 KB limit (3.5%); 3,309 B signature | 4.1M of 400M (1%) | ~0.0027 XLM |
| ZK private approval | ~1 KB | 28.7M (7%) | ~0.009 XLM |

ML-DSA signatures fit Soroban comfortably. Full numbers: [testnet-results.md](docs/testnet-results.md#measurements-actual-testnet-values).

## Honest limits

- **Not end-to-end quantum-safe.** ML-DSA protects the account's authorization path. Transaction envelopes and fee payers are still Ed25519, so a quantum attacker could spend fee money, but not protected funds. Passkeys, ZK (BN254) and external services are classical too.
- **ZK setup.**
  - Phase 2 has three contributions and a Stellar-ledger beacon, but all ran on one machine, by our team. That is not a public ceremony.
  - A broken setup or a quantum attacker could forge *approvals*. Execution still needs the owner's ML-DSA.
- **Recovery** works only if the user set a recovery key and keeps it offline. A stolen recovery key must be noticed within the timelock (no push notifications).
- **Guardian.** A compromised guardian can keep freezing the account, and v5 cannot rotate the guardian.
- **The registry** holds AegisQ-generated fixture data, not a live threat feed.
- **No independent audit.** The threat model and attack suite were written by the team.

## Documentation

- [docs/STATUS.md](docs/STATUS.md): integration matrix and test status
- [docs/testnet-results.md](docs/testnet-results.md): every Testnet run with transaction links and measurements
- [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md): invariants, threats, Demo F
- [zk/README.md](zk/README.md): circuit, trusted setup, privacy limits
- [web/README.md](web/README.md): app setup and key handling
- [docs/BRIEF.md](docs/BRIEF.md): the original hackathon brief

## License

MIT. See [LICENSE](LICENSE).
