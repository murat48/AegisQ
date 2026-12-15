#!/usr/bin/env bash
# Builds the AegisQ private-approver circuit and its Groth16 keys (BN254).
#
# Phase 1: PSE Perpetual Powers of Tau (80 contributions), truncated to 2^13, verified with snarkjs.
# Phase 2: scripts/phase2.sh — 3 local contributions with fresh entropy, then a
#   beacon from a Stellar Testnet ledger chosen before it closed. Transcript in
#   ceremony/transcript.json. Still one machine, one team: not a public ceremony.
set -euo pipefail
cd "$(dirname "$0")/.."
SNARKJS=node_modules/.bin/snarkjs
mkdir -p build
PTAU=build/ppot_0080_13.ptau

circom circuits/role.circom --r1cs --wasm --sym -o build

if [ ! -f "$PTAU" ]; then
  curl -fL --retry 3 -o "$PTAU" https://pse-trusted-setup-ppot.s3.eu-central-1.amazonaws.com/pot28_0080/ppot_0080_13.ptau
fi
# Slow (single-threaded, 80 contributions; well over an hour here). SKIP_PTAU_VERIFY=1 skips it on rebuilds.
if [ -z "${SKIP_PTAU_VERIFY:-}" ]; then
  $SNARKJS powersoftau verify "$PTAU" > build/ptau-verify.log 2>&1
fi

# Phase 2: independent contributions plus a Stellar ledger beacon (see phase2.sh).
scripts/phase2.sh

# Artifacts for the browser prover and the Soroban verifier.
mkdir -p ../web/public/zk
cp build/role_js/role.wasm ../web/public/zk/role.wasm
cp build/role_final.zkey ../web/public/zk/role_final.zkey
cp build/verification_key.json ../web/public/zk/verification_key.json
node scripts/vk-to-rust.mjs build/verification_key.json ../contracts/role-gate/src/vk.rs
node scripts/fixture.mjs ../contracts/role-gate/src/fixture.rs
sha256sum ../web/public/zk/role.wasm ../web/public/zk/role_final.zkey ../web/public/zk/verification_key.json
