# AegisQ — a quantum-ready transaction firewall for Stellar

**AegisQ is a Soroban smart account that a classical key cannot drain.** It is a custom account whose only spending authority is an **ML-DSA-65** (FIPS 204) key. The key is verified on-chain with the native host function that Stellar **Protocol 30** introduced (CAP-0087). Every payment then passes an on-chain firewall:
- a scam registry;
- per-transaction, daily and USD (Reflector) limits;
- k-of-N approvals, which can be anonymous with ZK proofs.

A post-quantum recovery key protects against losing the account key.

**Live demo (Stellar Testnet):** https://aegis-three-ashy.vercel.app. Keys are generated in your browser and stay there, in an encrypted vault.

> **Stellar Testnet only.** Nothing is deployed to Mainnet. The contracts are **not audited**. See the [threat model](docs/THREAT_MODEL.md) for what is and isn't protected.

![Dashboard](docs/screenshots/app-dashboard.png)

## Why

Stellar accounts are secured by Ed25519 keys. A large enough quantum computer would break Ed25519. Separately, a valid signature from a phished user still sends money to a scammer.

AegisQ addresses both:

1. **Post-quantum authorization.** Funds move only with an ML-DSA-65 signature. No classical signer exists that could take over: no admin key and no upgrade path.
2. **A signature is necessary but not sufficient.** After the signature verifies, `__check_auth` enforces policy:
   - only allow-listed token transfers;
   - no recipient with a live HIGH/CRITICAL attestation;
   - per-transaction, daily and USD limits;
   - above the per-transaction limit, approvals of the exact intent hash.

## What is built and verified on Testnet

| Feature | How it works | Evidence |
| --- | --- | --- |
| **ML-DSA-65 account** | `__check_auth` calls `env.crypto().ml_dsa_65_verify` over `"AEGISQ-AUTH-V1" ‖ account ‖ Soroban payload`; signatures are made in the browser (`@noble/post-quantum`) | Demo A [6064d943…](https://stellar.expert/explorer/testnet/tx/6064d943f0ca23e08eddf6a15b4cd063aaaa711e9ad2b28fadf954afd488d5c8): 4.6 KB tx, 4.1M instructions (1% of limit), fee 0.0027 XLM |
| **Scam firewall** | On-chain security registry, checked inside `__check_auth`; a valid signature cannot override it | Demo B [dc0651dd…](https://stellar.expert/explorer/testnet/tx/dc0651dddcbd80245efdf46210fd4853846a5478616ab2fc977d75318f2b588b): rejected on-chain, `RecipientBlocked (#4)` |
| **Approval manager** | Above `max_per_tx`: request (ML-DSA), then distinct approvers sign the intent hash, then execute (ML-DSA). Approvers find their requests without the contract ID | Web E2E; see [STATUS](docs/STATUS.md) |
| **Hybrid mode** | Passkey (WebAuthn P-256) **AND** ML-DSA over the same payload; the passkey never replaces ML-DSA | [d18767a0…](https://stellar.expert/explorer/testnet/tx/d18767a08549b4ce03b80e27b7c7acddb36a9121aa8911ed4d9d27eed3c1d15b) |
| **Reflector USD limit** | `__check_auth` reads the live Reflector price; above the USD threshold, approval is required. A missing or stale price fails closed | Demo D [641cd6ba…](https://stellar.expert/explorer/testnet/tx/641cd6ba996d85c7573b42c3b09567a21ec7dbddf3a55e7c1c22b641bab7470a) |
| **Recovery key** (v5) | Offline ML-DSA recovery key and an owner-chosen timelock; the current key can cancel during it | Two-browser E2E: begin, owner cancel, begin, finish, pay with the recovered key ([results](docs/testnet-results.md#recovery-key-account-code-v5)) |
| **ZK private approvals** | Groth16/BN254 role gate: k of N members approve anonymously (Poseidon Merkle membership, a nullifier per intent). Each proof is sent from a one-time account | 2-of-3 E2E; nullifier reuse refused ([results](docs/testnet-results.md#zk-private-approver-role-gate)) |
| **Trustless Work escrow** | USDC escrows funded by ML-DSA under policy; every API-built tx is decoded and checked before signing | Release, over-limit refusal and dispute→refund ([results](docs/testnet-results.md#trustless-work-escrow-protected-payments)) |
| **Wallets** | Stellar Wallets Kit and Cavos as session/fee payers (they cannot move protected funds); USDC trustline and XLM→USDC swap | Web E2E and a manual Cavos run |
| **Attack suite (Demo F)** | 12 attacks submitted on-chain with forced footprints: wrong key, tampered signature, modified intent, replay, classical-only calls, policy downgrade, over-limit, forged recovery | **All 12 failed on-chain**, no funds moved ([table](docs/testnet-results.md#demo-f-attacks-on-testnet)) |

### The quantum boundary

> No funds leave the account, and no key, policy, passkey or recovery setting changes, without an ML-DSA-65 authorization.

Classical parts (guardian, approvers, fee payer, passkey, ZK proofs, oracle, registry) can only **add** requirements or **deny** actions. They can never authorize spending on their own. A unit test grants every classical party auth and calls each privileged entry point; every call fails and the state is unchanged. Details: [THREAT_MODEL.md](docs/THREAT_MODEL.md).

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

| Item | Value |
| --- | --- |
| Protected account wasm (v5, current) | `1b4fa4c259f4a35cc8f7b596648d4b6bb5f5044f1d923cdb6141321bfaa7b9a6` |
| Role gate wasm | `d83f2af70afb07a4babd3441bccde678078da95551f2069e9c1ae7cdba40b5b0` |
| Security registry | [`CCDNWDHF…MUVJQ`](https://stellar.expert/explorer/testnet/contract/CCDNWDHFAAOUPTRH2PNCJBSVFDZRK4HSVMFZ3WHRAPOOT4AKE2SMUVJQ) |
| Reflector feed (USD) | [`CCYOZJCO…RN63`](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63) |
| XLM SAC / USDC SAC | `CDLZFC3S…CYSC` / `CBIELTK6…DAMA` |

Each user deploys their own protected account from the reviewed wasm hash during onboarding. The app checks the hash and the key fingerprint on-chain before marking the account as protected. Older code versions (v1–v4) are still recognized; their hashes are in [web/src/lib/config.ts](web/src/lib/config.ts).

## Run it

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
1. Creates an encrypted vault and a Friendbot-funded fee key, or connects a wallet.
2. Generates an ML-DSA-65 key and an offline recovery key.
3. Deploys your protected account and verifies it on-chain.
4. Funds it.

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
