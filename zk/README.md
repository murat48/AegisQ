# AegisQ private approver (ZK)

A member of an approver group proves "I am one of the group, and I approve this exact payment intent" without revealing which member they are. The proof is checked on-chain by the role gate contract (`contracts/role-gate`), which then approves on the protected account as a single policy approver once `k` distinct members have proved.

Testnet prototype. See "Trust and limits" before relying on it.

## Statement

Circuit `circuits/role.circom`, `RoleMembership(8)`, Groth16 on BN254 (circom 2.2.2, circomlib 2.0.5):

| Signal | Visibility | Meaning |
|---|---|---|
| `secret` | private | the member's credential secret |
| `pathElements[8]`, `pathIndices[8]` | private | Merkle path of `Poseidon(secret)` (indices constrained to bits) |
| `nullifierHash` | public (output) | `Poseidon(secret, ext)` |
| `root` | public | Poseidon Merkle root of the group (depth 8, up to 256 members, empty leaf 0) |
| `ext` | public | `sha256("AEGISQ-ROLE-V1" ‖ intent_hash)`, top 3 bits cleared |

Public signals, in order: `[nullifierHash, root, ext]`. About 2.4k non-linear and 2.7k linear constraints.

- `intent_hash` is the account's own hash of (account, request id, token, recipient, amount, policy version, expiry). The proof is therefore bound to one request on one account. The gate recomputes `ext` itself, so a proof for one intent cannot approve another.
- The nullifier is unique per member and intent. A member cannot count twice for one intent, and approvals of different intents cannot be linked to each other.

## Contract checks (`contracts/role-gate`)

`approve_private(request_id, intent_hash, nullifier, proof)` runs these checks in order:

1. Refuses a nullifier that is not canonical (≥ r, error #1).
2. Refuses a used nullifier (#2) and an intent the gate has already approved (#5).
3. Verifies the proof with the native BN254 host functions: `g1_msm` and `g1_add` for `vk_x`, then one 4-pair `pairing_check`. On failure it returns #3.
4. Stores the nullifier and increments the member count for the intent.
5. At the threshold, calls `account.approve(request_id, gate, intent_hash)`. The account still checks that the request is open, the intent hash matches, the gate is a listed approver, and that the gate has approved only once.

The verification key is compiled into the wasm (`src/vk.rs`, generated). The gate's wasm hash therefore pins both the circuit and the setup. The gate has no admin. A new group needs a new gate, which the owner swaps in with an ML-DSA-signed `set_policy`.

## Build

```sh
npm install
bash scripts/build.sh                                   # circuit, setup, keys, vk.rs, web/public/zk/*
node scripts/fixture.mjs ../contracts/role-gate/src/fixture.rs   # real proofs for the contract tests
```

## Trust and limits

- **Phase 1:** PSE Perpetual Powers of Tau (`ppot_0080_13.ptau`, 80 contributions), downloaded from the PSE bucket. `snarkjs powersoftau verify` on it passed ("Powers of Tau Ok!"). The check is single-threaded and took well over an hour, and it finished after the Testnet keys were made. `snarkjs zkey verify` (the zkey matches the r1cs and this ptau) also passed.
- **Phase 2** (`scripts/phase2.sh`):
  - Three contributions, each with fresh entropy that is not stored.
  - Then a beacon: the hash of a Stellar Testnet ledger chosen before it closed (ledger 6,251,451, `13d69cc5…f5ff`, 2^10 iterations).
  - The transcript is in [ceremony/transcript.json](ceremony/transcript.json); `snarkjs zkey verify` lists all four steps and "ZKey Ok!".
  - **Honest scope:** every contribution ran on one machine, by the AegisQ team. That is not a public multi-party ceremony: someone who kept all three entropies could forge proofs. The beacon only stops the final contributor from steering the result.
  - Outside contributors can add rounds with `scripts/contribute.sh in.zkey out.zkey "name"` before the beacon. The setup is safe if one honest contributor destroyed their entropy.
  - A new ceremony changes the verification key, and with it the gate wasm hash.
- **Linkability:** the proof hides which member approved. By default the app submits each proof from a new Friendbot-funded one-time account, so the fee payer does not link approvals. What can still be seen: timing, and the Friendbot request (it carries your IP). On Mainnet, use a relayer.
- **Member list:** commitments are public within the group, because members need them to build their path. The browser checks that the list matches the gate's on-chain root before it proves.
- **Credentials:** in the demo, credentials are created in the same browser vault. In real use, each member generates their own and shares only the commitment.
- **Scope:** a proof never replaces ML-DSA. It can only add one approver's approval. The owner still executes with ML-DSA, and freeze, registry, expiry and limits are checked again at that point.
