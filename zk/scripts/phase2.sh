#!/usr/bin/env bash
# Groth16 phase 2 for the role circuit: N independent contributions, then a
# public random beacon taken from a Stellar Testnet ledger that had not closed
# when it was chosen. Writes ceremony/transcript.json (public) and build/role_final.zkey.
#
# Honest scope: all contributions below are made on one machine by the AegisQ
# team, each with its own fresh entropy that is not stored. That is NOT a
# multi-party ceremony. The beacon makes the final key depend on a value nobody
# knew in advance. External contributors can add rounds with
# scripts/contribute.sh before the beacon; the toxic waste is safe if at least
# one contributor deleted theirs.
set -euo pipefail
cd "$(dirname "$0")/.."
SNARKJS=node_modules/.bin/snarkjs
PTAU=build/ppot_0080_13.ptau
N=${CONTRIBUTIONS:-3}
mkdir -p ceremony
$SNARKJS groth16 setup build/role.r1cs "$PTAU" build/role_0000.zkey > build/setup.log 2>&1
prev=build/role_0000.zkey
contribs="[]"
for i in $(seq 1 "$N"); do
  out=build/role_$(printf %04d "$i").zkey
  ENTROPY=$(head -c 64 /dev/urandom | od -An -tx1 | tr -d ' \n')
  log=$($SNARKJS zkey contribute "$prev" "$out" --name="AegisQ contributor $i (local, fresh entropy)" -e="$ENTROPY" 2>&1)
  unset ENTROPY
  hash=$(printf '%s\n' "$log" | sed 's/\x1b\[[0-9;]*m//g' | awk '/Contribution Hash:/{f=1;next} f&&NF{printf "%s", $0}' | tr -d ' \t')
  contribs=$(node -e 'const a=JSON.parse(process.argv[1]);a.push({round:+process.argv[2],name:process.argv[3],contributionHash:process.argv[4]});console.log(JSON.stringify(a))' "$contribs" "$i" "AegisQ contributor $i (local, fresh entropy)" "$hash")
  [ "$prev" != build/role_0000.zkey ] && rm -f "$prev"
  prev=$out
done
rm -f build/role_0000.zkey
BEACON=$(node scripts/stellar-beacon.mjs)
BHASH=$(node -e 'console.log(JSON.parse(process.argv[1]).hash)' "$BEACON")
$SNARKJS zkey beacon "$prev" build/role_final.zkey "$BHASH" 10 -n="Stellar Testnet ledger beacon" > build/beacon.log 2>&1
rm -f "$prev"
$SNARKJS zkey verify build/role.r1cs "$PTAU" build/role_final.zkey > build/zkey-verify.log 2>&1
grep -q "ZKey Ok!" build/zkey-verify.log
$SNARKJS zkey export verificationkey build/role_final.zkey build/verification_key.json
node -e '
const fs=require("fs");
const [contribs,beacon,verify]=process.argv.slice(1);
const t={
  circuit:"circuits/role.circom",
  phase1:{source:"PSE perpetual powers of tau, ppot_0080_13.ptau (80 contributions, truncated to 2^13)", verified:"snarkjs powersoftau verify: Powers of Tau Ok!"},
  phase2:{contributions:JSON.parse(contribs), beacon:{...JSON.parse(beacon), iterationsExp:10, source:"hash of the Stellar Testnet ledger chosen before it closed"}},
  verification:verify.replace(/\x1b\[[0-9;]*m/g,"").split("\n").filter(l=>/ZKey Ok|Contribution|Beacon|\[INFO\]/.test(l)).slice(-40),
  verificationKeySha256:require("crypto").createHash("sha256").update(fs.readFileSync("build/verification_key.json")).digest("hex"),
  zkeySha256:require("crypto").createHash("sha256").update(fs.readFileSync("build/role_final.zkey")).digest("hex"),
  scope:"All phase 2 contributions were made on one machine by the AegisQ team. Not a public multi-party ceremony. Testnet prototype."
};
fs.writeFileSync("ceremony/transcript.json", JSON.stringify(t,null,2)+"\n");
' "$contribs" "$BEACON" "$(cat build/zkey-verify.log)"
echo "phase 2 done: $(node -e 'const t=require("./ceremony/transcript.json");console.log(t.phase2.contributions.length+" contributions, beacon ledger "+t.phase2.beacon.sequence)')"
