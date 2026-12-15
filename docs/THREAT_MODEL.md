# AegisQ threat model

Scope: the AegisQ protected account (contract code v5), the security registry, the ZK role gate and the web client, all on Stellar **Testnet**. This document was written by the project team. **It is not an independent audit.** The contracts have not been audited.

## 1. What AegisQ promises

> **Invariant Q (quantum boundary).** No funds leave a protected account, and no key, policy, passkey or recovery setting changes, unless an ML-DSA-65 key authorizes it. That is either the account key (every payment and admin change) or the offline recovery key (a key replacement, and only after the owner-chosen timelock).

Every classical component (Ed25519, P-256 passkeys, BN254 Groth16, oracle and registry publishers) can only do one of two things:

- **add** a requirement (approvals, the passkey second factor);
- **deny** an action (registry blocks, freeze, USD limit).

None of them can **authorize** spending on its own.

The invariant is enforced structurally:

1. **Fund movement.** A token `transfer` out of the account calls `account.require_auth()`. The host then runs `__check_auth`, which checks ML-DSA first (`ml_dsa_65_verify` traps on failure) and only afterwards applies the policy. The approval manager's `execute` needs the account's own auth (ML-DSA) as well.
2. **Administration.**
   - `set_policy`, `set_passkey`, `remove_passkey`, `rotate_pq_key`, `unfreeze`, `set_recovery`, `cancel_recovery`, `request_payment`, `cancel_request` and `execute` all call `current_contract_address().require_auth()`, which also goes through `__check_auth`, so ML-DSA is required.
   - Inside `__check_auth`, a self-call is the only context allowed without the transfer rules. Any other contract call except `transfer` is refused (`OperationNotAllowed`).
3. **Recovery.**
   - `begin_recovery` takes no account auth. Its proof is an ML-DSA-65 signature by the **recovery key** over `AEGISQ-RECOVER-V1 ‖ network id ‖ account ‖ nonce ‖ new key`, under the context `AegisQ/v1/recovery`.
   - `finish_recovery` only applies the stored result after the timelock.
4. **No escape hatch.** There is no upgrade entry point, no admin key, and no classical signer type in `__check_auth`.

Evidence:
- `cargo test` `quantum_boundary_classical_signers_cannot_reach_any_privileged_entry_point`:
  - every privileged entry point is called with auth granted to the guardian, all approvers and a fee payer, and each one fails with state unchanged;
  - positive controls show the same grants do work for `approve` and `freeze`.
- Demo F (section 4) on Testnet.

## 2. Assets, actors, trust

| Asset | Where |
| --- | --- |
| Funds (XLM, USDC SAC balances) | Protected account contract |
| Account ML-DSA seed | Browser vault (AES-256-GCM, PBKDF2 600k), in memory only while unlocked |
| Recovery ML-DSA seed | Offline (shown once at onboarding; never stored after deployment) |
| Policy, passkey, recovery config, approval requests | Contract instance/persistent storage |

| Actor | Key type | Can | Cannot |
| --- | --- | --- | --- |
| Owner | ML-DSA-65 | Pay within policy, change policy (higher version), keys, passkey, recovery, unfreeze, cancel a recovery | Pay blocked recipients, exceed limits, skip approvals above `max_per_tx` |
| Recovery key holder | ML-DSA-65 | Start a key replacement that takes effect after the timelock | Spend; change policy; skip or shorten the timelock; act after the owner cancels or replaces the recovery key |
| Passkey (Hybrid) | P-256 (classical) | Second factor next to ML-DSA | Authorize anything alone |
| Policy approvers / ZK role gate | Ed25519, passkey wallets, Groth16 (classical) | Approve a specific intent hash | Execute, spend, change anything |
| Guardian | Ed25519 (classical) | Freeze | Spend, unfreeze, change keys or policy |
| Fee payer / wallet / Cavos | Ed25519 (classical) | Submit and pay fees | Authorize anything on the account |
| Registry admin / publishers | Ed25519 (classical) | Add or revoke attestations | Authorize payments |
| Reflector oracle | External (classical) | Report prices | Authorize payments |
| Trustless Work API | Off-chain service | Build escrow transactions | Get them signed without the client's decode-and-check |

## 3. Threats and mitigations (STRIDE-style)

| # | Threat | Attacker | Mitigation | Residual risk |
| --- | --- | --- | --- | --- |
| T1 | Forge an account signature | Classical or quantum | ML-DSA-65 (FIPS 204), verified natively on-chain | Depends on ML-DSA security and on the host implementation |
| T2 | Change a signed intent (amount, recipient, token) | Network or relayer | Signature covers the Soroban payload hash, which binds network id, nonce, expiry and the whole invocation tree | — |
| T3 | Replay a signed authorization | Anyone | Soroban nonces (consumed on use); recovery messages carry their own nonce | — |
| T4 | Call owner functions with classical keys only | Fee payer, guardian, approvers | Self-auth on every privileged function (§1) | — |
| T5 | Downgrade the policy with an old or relaxed version | Owner key thief replaying, buggy client | `version` must strictly increase; approvals die on any policy change | A stolen account key can publish a relaxed *higher* version. This is inherent: the key is the authority |
| T6 | Pay a known scam address | Phishing | Registry HIGH/CRITICAL → `RecipientBlocked`, enforced inside `__check_auth` | Unknown or new scam addresses are not in the registry |
| T7 | Drain via many small payments | Key thief | Daily cumulative limit per token, accounted atomically in `__check_auth` | A thief can still take up to the daily limit per token per day |
| T8 | Large payment with a stolen key | Key thief | Above `max_per_tx` or the USD limit, k-of-N approvals of the exact intent hash are needed | Collusion of the thief with the approvers |
| T9 | Oracle manipulation (low price) | Feed operator | USD limit is *additive*: the token-unit `max_per_tx` still applies. Stale or missing prices fail closed | A wrong low price can let a direct payment pass the USD check, but not the token limit |
| T10 | Registry abuse (false attestation or revocation) | Registry admin or publisher (classical) | Attestations only *block*. Revocation re-enables payments that still need ML-DSA | Denial of service on a legitimate recipient; a revoked scam attestation removes a warning |
| T11 | Guardian griefing (freeze loop) | Guardian key thief (classical or quantum) | Freeze cannot move funds; owner unfreezes with ML-DSA | Guardian can re-freeze repeatedly, so the owner must rotate the guardian; v5 has no `set_guardian`, so this needs a new account |
| T12 | Lost account key | User | v5 recovery key with timelock | If the recovery key is also lost, or was not set, funds are locked |
| T13 | Stolen recovery key | Thief | Timelock (2 min to 30 days, owner-chosen; 72 h recommended); owner can `cancel_recovery`; `set_recovery` and `rotate_pq_key` both discard any pending recovery; domain-separated signature context; nonce stops replays of cancelled requests | Owner must notice within the timelock. There is no push notification service; the account page and the on-chain `recovery` events show it. A thief who also has the account key wins anyway |
| T14 | Recovery-key holder griefing (start, owner cancels, start again) | Recovery key thief | Owner replaces the recovery key (`set_recovery`), which invalidates the thief's key | Needs owner action |
| T15 | Passkey lost in Hybrid mode | User | A finished recovery removes the passkey | — |
| T16 | Forged ZK proof (quantum attacker breaks BN254) | Quantum | The gate is one *approver*: it only adds approvals; `execute` still needs owner ML-DSA | Approvals become forgeable, so the approval factor degrades to the owner key alone |
| T17 | ZK trusted setup | Setup participant | Phase 1: PSE perpetual powers of tau (verified). Phase 2: see zk/README.md | A dishonest phase 2 lets someone forge membership proofs (same impact as T16) |
| T18 | Linking a private approver to a proof | Observer | Nullifier hides the member within the group | The fee payer that submits a proof is visible on-chain |
| T19 | Malicious API transaction (escrow) | Trustless Work API compromise | The client decodes every API-built transaction and checks the contract, function and arguments before signing; funding goes through the policy | Logic bugs in that check |
| T20 | Browser compromise (XSS, malware) | Local attacker | Vault encrypted at rest; keys only in memory while unlocked; no third-party scripts that can read the vault | A compromised browser while unlocked can sign; policy limits cap the damage |
| T21 | Wallet substitution of a transaction | Malicious wallet | Wallet-signed tx accepted only if its hash equals the built tx and the signer is the connected address | — |
| T22 | ML-DSA transaction size or resource exhaustion | Anyone | Measured: about 4.7–5 KB per payment, under 7.3% of instructions (testnet-results.md) | Network limit changes |
| T23 | Cross-network replay | Anyone | Soroban payload includes the network id; the recovery message includes it explicitly | — |

## 4. Demo F: attacks on Testnet

`scripts/demo-f.mjs` deploys a fresh v5 account with throwaway in-memory keys and runs each attack.

- **How the attacks are recorded.** Most attacks fail in simulation (preflight). The script then submits each one anyway, with the footprint of a matching valid simulation, so the network itself executes and rejects it. Each attack therefore has a transaction hash.
- **Results.** The results and hashes are in [testnet-results.md](testnet-results.md#demo-f-attacks-on-testnet).

| Case | Attack | Expected |
| --- | --- | --- |
| F1 | Valid ML-DSA signature from another key | Rejected (ML-DSA verify) |
| F2 | Owner signature with one byte flipped | Rejected (ML-DSA verify) |
| F3 | Owner signed 1 XLM; amount rewritten to 9 XLM | Rejected (payload differs) |
| F4 | Replay of an already used signed authorization | Rejected (nonce exists) |
| F5a/b/c | `set_policy`, `rotate_pq_key`, `transfer` with only the classical fee payer | Rejected (missing account auth) |
| F6 | Owner-signed `set_policy` with a non-increasing version | `PolicyDowngrade (#9)` |
| F7 | Owner-signed 15 XLM, above the 10 XLM per-tx limit | `ApprovalRequired (#5)` |
| F8 | `begin_recovery` signed by an attacker key | Rejected (ML-DSA verify) |
| F9 | `begin_recovery` signed by the account key under the auth context | Rejected (context separation) |
| R | Legit recovery: begin, then early finish | `RecoveryLocked (#27)` |
| F10 | Old key after a finished recovery | Rejected |

Earlier on-chain demos: B (`RecipientBlocked #4`), D (USD limit `#5`), the ZK nullifier reuse (`NullifierUsed`), the escrow over-limit funding (`#5`).

## 5. Tests that back this model

All in `contracts/protected-account/src/test.rs` unless noted.

- **Boundary:** `quantum_boundary_classical_signers_cannot_reach_any_privileged_entry_point`.
- **Fuzzing (deterministic, seeded):**
  - `fuzz_any_single_bit_flip_in_signature_or_payload_is_refused` (48 random bit flips each);
  - `fuzz_approvals_bind_the_exact_intent_hash`.
- **Operation allow-list:** `every_non_transfer_call_with_a_valid_signature_is_refused` covers 10 token functions, a wrong `from`, malformed arguments, and a mixed batch.
- **Limits:** `split_payments_cannot_bypass_the_daily_limit`.
- **Recovery:** 8 tests:
  - timelock;
  - key and nonce binding;
  - cancel and replay;
  - `set_recovery` auth and validation;
  - passkey drop;
  - key rotation discards a pending recovery;
  - constructor validation;
  - freeze still applies.
- **Earlier suites:** approvals, Hybrid, USD limit and registry tests. Role gate: `contracts/role-gate/src/test.rs`.

## 6. Out of scope and known limits

- **Classical transaction envelope.** The envelope signature and fee payment are Ed25519. A quantum attacker could spend the fee payer's XLM, but not protected funds.
- **No independent audit.** No formal verification. The fuzzing is seeded and bounded, not coverage-guided.
- **Testnet only.** Nothing here is deployed to Mainnet.
- **Instance storage TTL.** Pending recoveries live in instance storage. During a very long timelock, the instance can expire if nobody touches the account; it must then be restored before `finish_recovery`.
- **First v5 build.** Accounts on the first v5 build (`5c589910…`) do not discard a pending recovery on key rotation. Their owners should cancel it explicitly.
- **Accounts on code v1–v4** cannot migrate (no upgrade entry point) and have no recovery key.
- **The registry** holds fixture data generated by AegisQ, not a real threat feed.
