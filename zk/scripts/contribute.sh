#!/usr/bin/env bash
# For an external contributor: adds one phase 2 round to a zkey you were given.
#   scripts/contribute.sh in.zkey out.zkey "Your name"
# Prints the contribution hash: publish it and send back out.zkey.
# The entropy below is never written to disk.
set -euo pipefail
cd "$(dirname "$0")/.."
ENTROPY=$(head -c 64 /dev/urandom | od -An -tx1 | tr -d ' \n')
node_modules/.bin/snarkjs zkey contribute "$1" "$2" --name="$3" -e="$ENTROPY"
unset ENTROPY
