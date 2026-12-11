# AegisQ — Status & Compatibility Matrix

Last updated: 2026-12-11. Only items marked **Verified** have been checked against the real network/tooling.

## Environment (verified)

| Item | Value | Evidence |
| --- | --- | --- |
| Testnet protocol | 30 | `getVersionInfo` on soroban-testnet.stellar.org → stellar-core 30.0.0, RPC 30.0.1 |
| Network passphrase | `Test SDF Network ; September 2015` | `getNetwork` |
| stellar CLI | 30.0.1 | local |
| Rust | 1.96.0, targets `wasm32v1-none` | local |
| soroban-sdk | 30.0.0 (2026-11-24) | crates.io |
| Node | 24.17.0 | local |

## Integration matrix

| Integration | Status | Notes |
| --- | --- | --- |
| Protocol 30 / CAP-0087 ML-DSA | **Verified (unit tests, native host fn)** | `env.crypto().ml_dsa_65_verify(pk: BytesN<1952>, msg, sig: BytesN<3309>, ctx)`; pure FIPS 204 `ML-DSA.Verify` with context. Off-chain signer: RustCrypto `ml-dsa` 0.1.1 `sign_deterministic(msg, ctx)` — interop confirmed in tests. **Not yet on Testnet.** |
| Security registry (on-chain) | Implemented, unit-tested | Not deployed yet. |
| Smart Account Kit | Not started | ML-DSA support to be investigated; current account is a minimal custom account. |
| Passkey Kit / Hybrid mode | Not started | |
| Cavos | Not started | |
| Stellar Wallets Kit | Not started | |
| Reflector | Not started | Limits are currently in token base units, not USD. |
| Trustless Work | Not started | |
| ZK verifier | Not started | |
| StellarExpert | Not started | |

## Protected account — authorization message

```
msg = "AEGISQ-AUTH-V1" || XDR(ScVal::Address(account)) || soroban_auth_payload_hash(32)
ctx = "AegisQ/v1/soroban-auth"          (FIPS 204 context string)
sig = ML-DSA-65(msg, ctx)               (3309 bytes)
```

The Soroban payload hash binds network id, nonce, signature expiration ledger and the invocation tree (token, `transfer`, from, to, amount). Clients can check their encoding with the `auth_msg(payload)` view.

## Enforced in `__check_auth` (unit-tested)

- ML-DSA-65 signature required for every authorization (no classical signer exists).
- Only `transfer` on allow-listed tokens; `approve`, other functions, contract creation are refused.
- Live HIGH/CRITICAL registry attestation on the recipient → `RecipientBlocked` (expired/revoked attestations don't block).
- Per-tx limit → `ApprovalRequired` (approval flow not yet implemented); daily cumulative limit.
- Guardian can freeze but not unfreeze/spend; policy version must strictly increase; no upgrade entry point.

## Test results

`cargo test` (2026-12-11): 12 passed, 0 failed (11 protected-account, 1 registry).

Wasm sizes (release, optimized): protected account 11,543 B; registry 5,620 B.

## Next steps

1. Deploy both contracts to Testnet; build a client signer (Rust CLI using `ml-dsa`) that signs a real auth entry → Demo A on-chain, Demo B failed invocation. Measure tx size, fees, resources.
2. Approval manager + Hybrid (secp256r1 passkey AND ML-DSA).
3. Reflector USD valuation; risk scanner + StellarExpert; UI.
