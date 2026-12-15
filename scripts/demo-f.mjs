// AegisQ Testnet Demo F: attack attempts against a code v5 protected account,
// each recorded on-chain with a transaction hash. TESTNET ONLY.
//
//   node scripts/demo-f.mjs > demo-f.json
//
// Every key is created in memory for this run (owner ML-DSA, recovery ML-DSA,
// attacker ML-DSA, a Friendbot-funded fee payer) and never written to disk.
//
// Most attacks fail in simulation, which returns no footprint. To record the
// failure on-chain, each attack is submitted with the footprint of a matching
// *valid* simulation (same keys touched), so the network itself runs
// `__check_auth` / the contract and rejects the transaction.
import {
  rpc, TransactionBuilder, Networks, Contract, Address, nativeToScVal, scValToNative,
  xdr, Keypair, Operation, SorobanDataBuilder, authorizeEntry, hash,
} from '@stellar/stellar-sdk';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { randomBytes } from 'node:crypto';

const RPC_URL = 'https://soroban-testnet.stellar.org';
const PASSPHRASE = Networks.TESTNET;
if (PASSPHRASE !== 'Test SDF Network ; September 2015') throw new Error('refusing: not testnet');
const WASM_HASH = process.env.WASM_HASH ?? '1b4fa4c259f4a35cc8f7b596648d4b6bb5f5044f1d923cdb6141321bfaa7b9a6';
const REGISTRY = process.env.REGISTRY ?? 'CCDNWDHFAAOUPTRH2PNCJBSVFDZRK4HSVMFZ3WHRAPOOT4AKE2SMUVJQ';
const XLM_SAC = process.env.XLM_SAC ?? 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const RECOVERY_DELAY = 120;

const server = new rpc.Server(RPC_URL);
const log = (...a) => console.error(...a);
const plain = (o) => JSON.parse(JSON.stringify(o, (_, v) =>
  (typeof v === 'bigint' ? v.toString() : v instanceof Uint8Array ? Buffer.from(v).toString('hex') : v)));
const ERRORS = { 1: 'Frozen', 2: 'OperationNotAllowed', 3: 'TokenNotAllowed', 4: 'RecipientBlocked', 5: 'ApprovalRequired',
  6: 'DailyLimitExceeded', 7: 'InvalidAmount', 8: 'BadArguments', 9: 'PolicyDowngrade', 24: 'RecoveryNotConfigured',
  25: 'RecoveryPending', 26: 'NoPendingRecovery', 27: 'RecoveryLocked', 28: 'InvalidRecovery' };

const AUTH_CTX = Buffer.from('AegisQ/v1/soroban-auth');
const RECOVERY_CTX = Buffer.from('AegisQ/v1/recovery');
const MSG_DOMAIN = Buffer.from('AEGISQ-AUTH-V1');

const owner = ml_dsa65.keygen(randomBytes(32));
const recovery = ml_dsa65.keygen(randomBytes(32));
const attacker = ml_dsa65.keygen(randomBytes(32));
const newOwner = ml_dsa65.keygen(randomBytes(32));
const feePayer = Keypair.random();
const guardian = Keypair.random();
const RECIPIENT = Keypair.random().publicKey();
let ACCOUNT;

const i128 = (n) => nativeToScVal(n, { type: 'i128' });
const addr = (a) => new Address(a).toScVal();
const sym = (s) => xdr.ScVal.scvSymbol(s);
const entry = (k, v) => new xdr.ScMapEntry({ key: sym(k), val: v });

function policyScVal(version, maxPerTx, daily) {
  return xdr.ScVal.scvMap([
    entry('allowed_tokens', xdr.ScVal.scvVec([addr(XLM_SAC)])),
    entry('approval_threshold', nativeToScVal(0, { type: 'u32' })),
    entry('approvers', xdr.ScVal.scvVec([])),
    entry('daily_limit', i128(daily)),
    entry('max_per_tx', i128(maxPerTx)),
    entry('usd_limit', xdr.ScVal.scvVec([])),
    entry('version', nativeToScVal(version, { type: 'u32' })),
  ]);
}

async function buildTx(op, opts = {}) {
  const src = await server.getAccount(feePayer.publicKey());
  const b = new TransactionBuilder(src, { fee: opts.fee ?? '100', networkPassphrase: PASSPHRASE }).addOperation(op).setTimeout(300);
  if (opts.sorobanData) b.setSorobanData(opts.sorobanData);
  return b.build();
}

function decodeError(text) {
  const m = /Error\(Contract, #(\d+)\)/.exec(text ?? '');
  if (m) return { code: Number(m[1]), name: ERRORS[m[1]] ?? 'unknown' };
  const a = /Error\((Auth|Crypto|Storage|Context|Value|Object), (\w+)\)/.exec(text ?? '');
  return a ? { host: `${a[1]}/${a[2]}` } : null;
}

async function submit(tx, label) {
  tx.sign(feePayer);
  const envelopeBytes = tx.toEnvelope().toXDR().length;
  const sent = await server.sendTransaction(tx);
  const out = { hash: sent.hash, envelopeBytes, explorer: `https://stellar.expert/explorer/testnet/tx/${sent.hash}` };
  if (sent.status === 'ERROR') {
    out.status = 'REJECTED_AT_SUBMISSION';
    out.error = plain(sent.errorResult);
    log(`[${label}] rejected at submission`);
    return out;
  }
  let res;
  for (let i = 0; i < 60; i++) {
    res = await server.getTransaction(sent.hash);
    if (res.status !== 'NOT_FOUND') break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  out.status = res.status;
  out.ledger = res.ledger;
  const result = plain(res.resultXdr);
  out.feeChargedStroops = result.fee_charged ?? result.feeCharged;
  const diag = (res.diagnosticEventsXdr ?? res.events?.diagnosticEventsXdr ?? []).map(plain);
  const text = JSON.stringify(diag);
  out.decodedError = decodeError(text.replace(/\\"/g, '"'));
  if (!out.decodedError) {
    const m = /"contract":(\d+)/.exec(text) ?? /contract_error\D+(\d+)/i.exec(text);
    if (m) out.decodedError = { code: Number(m[1]), name: ERRORS[m[1]] ?? 'unknown' };
  }
  log(`[${label}] ${out.status} ${sent.hash}${out.decodedError ? ' ' + JSON.stringify(out.decodedError) : ''}`);
  return out;
}

/** Simulates and submits a valid transaction. */
async function submitValid(op, label) {
  const tx = await buildTx(op);
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`[${label}] simulation failed: ${sim.error}`);
  const res = await submit(rpc.assembleTransaction(tx, sim).build(), label);
  return { res, sim };
}

/** Submits `op` with the footprint and (padded) resources of a valid simulation. */
async function submitForced(op, validSim, label, extraRw = []) {
  const td = validSim.transactionData.build();
  const r = td.resources;
  const fp = r.footprint;
  const resourceFee = td.resourceFee * 2n + 100_000n;
  const data = new SorobanDataBuilder()
    .setFootprint(fp.readOnly, [...fp.readWrite, ...extraRw])
    .setResources(Math.ceil(r.instructions * 1.5), r.diskReadBytes + 4096, r.writeBytes + 4096)
    .setResourceFee(resourceFee)
    .build();
  return submit(await buildTx(op, { sorobanData: data, fee: (resourceFee + 100n).toString() }), label);
}

const authMessage = (payload) => Buffer.concat([MSG_DOMAIN, Buffer.from(addr(ACCOUNT).toXDR()), Buffer.from(payload)]);

/** ML-DSA account signature for an auth entry. `mutate(sig)` lets an attack corrupt it. */
async function signEntry(e, latestLedger, keys, mutate) {
  return authorizeEntry(e, async (_preimage, payload) => {
    let sig = Buffer.from(ml_dsa65.sign(authMessage(payload), keys.secretKey, { context: AUTH_CTX }));
    if (mutate) sig = mutate(sig);
    return { signatureScVal: xdr.ScVal.scvMap([entry('ml_dsa', xdr.ScVal.scvBytes(sig)), entry('passkey', xdr.ScVal.scvVec([]))]), address: ACCOUNT };
  }, latestLedger + 100, PASSPHRASE, ACCOUNT);
}

/** Recording simulation → auth entries for the account, signed by `keys`. Returns the op and the recording sim. */
async function accountOp(call, keys, mutate) {
  const unsigned = await buildTx(call);
  const rec = await server.simulateTransaction(unsigned);
  if (rpc.Api.isSimulationError(rec)) throw new Error(`recording sim failed: ${rec.error}`);
  const auth = await Promise.all(rec.result.auth.map((e) =>
    JSON.stringify(plain(e.credentials)).includes(ACCOUNT) ? signEntry(e, rec.latestLedger, keys, mutate) : e));
  return { op: Operation.invokeHostFunction({ func: unsigned.operations[0].func, auth }), rec, auth };
}

const funcOf = async (call) => (await buildTx(call)).operations[0].func;
const transfer = (to, amount) => new Contract(XLM_SAC).call('transfer', addr(ACCOUNT), addr(to), i128(amount));

/** A valid signed op and its enforcing simulation (the footprint template). */
async function validSigned(call, keys = owner) {
  const v = await accountOp(call, keys);
  const sim = await server.simulateTransaction(await buildTx(v.op));
  if (rpc.Api.isSimulationError(sim)) throw new Error(`valid sim failed: ${sim.error}`);
  return { ...v, sim };
}

async function expectSimFailure(op) {
  const sim = await server.simulateTransaction(await buildTx(op));
  return rpc.Api.isSimulationError(sim) ? { simulationRejected: true, error: decodeError(sim.error) ?? sim.error.slice(0, 200) } : { simulationRejected: false };
}

async function attack(name, description, op, template, extra = {}) {
  const pre = await expectSimFailure(op);
  const tx = await submitForced(op, template, name, extra.extraRw);
  return { name, description, preflight: pre, tx };
}

const report = { network: PASSPHRASE, generatedAt: new Date().toISOString(), wasmHash: WASM_HASH, attacks: [] };

// ---- setup -------------------------------------------------------------------
log('funding fee payer with Friendbot');
const fb = await fetch(`https://friendbot.stellar.org?addr=${feePayer.publicKey()}`);
if (!fb.ok) throw new Error(`friendbot ${fb.status}`);
await new Promise((r) => setTimeout(r, 4000));

const deploy = Operation.createCustomContract({
  address: new Address(feePayer.publicKey()),
  wasmHash: Buffer.from(WASM_HASH, 'hex'),
  salt: randomBytes(32),
  constructorArgs: [
    xdr.ScVal.scvBytes(Buffer.from(owner.publicKey)),
    addr(REGISTRY),
    addr(guardian.publicKey()),
    policyScVal(1, 10_0000000n, 50_0000000n),
    xdr.ScVal.scvVoid(),
    xdr.ScVal.scvMap([entry('delay', nativeToScVal(BigInt(RECOVERY_DELAY), { type: 'u64' })), entry('key', xdr.ScVal.scvBytes(Buffer.from(recovery.publicKey)))]),
  ],
});
{
  const tx = await buildTx(deploy);
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
  ACCOUNT = scValToNative(sim.result.retval);
  report.account = ACCOUNT;
  report.deploy = await submit(rpc.assembleTransaction(tx, sim).build(), 'deploy');
}
report.fund = (await submitValid(new Contract(XLM_SAC).call('transfer', addr(feePayer.publicKey()), addr(ACCOUNT), i128(30_0000000n)), 'fund')).res;
// Recipient must exist for XLM SAC transfers to a G address.
await fetch(`https://friendbot.stellar.org?addr=${RECIPIENT}`);

// ---- baseline ----------------------------------------------------------------
const base = await validSigned(transfer(RECIPIENT, 1_0000000n));
report.baseline = { name: 'A0', description: 'valid ML-DSA transfer of 1 XLM', tx: await submit(rpc.assembleTransaction(await buildTx(base.op), base.sim).build(), 'A0') };

// F1 wrong key: an attacker's valid ML-DSA signature over the right payload.
{
  const t = await validSigned(transfer(RECIPIENT, 1_0000000n));
  const bad = await accountOp(transfer(RECIPIENT, 1_0000000n), attacker);
  report.attacks.push(await attack('F1', 'ML-DSA signature from a different key (attacker), correct payload', bad.op, t.sim));
}
// F2 tampered signature: one byte of a valid signature flipped.
{
  const t = await validSigned(transfer(RECIPIENT, 1_0000000n));
  const bad = await accountOp(transfer(RECIPIENT, 1_0000000n), owner, (s) => { s[1000] ^= 0x01; return s; });
  report.attacks.push(await attack('F2', 'valid owner signature with one byte flipped', bad.op, t.sim));
}
// F3 modified intent: the owner signed 1 XLM; the attacker rewrites the amount to 9 XLM.
{
  const t = await validSigned(transfer(RECIPIENT, 1_0000000n));
  const a = t.auth[0];
  const fn = a.rootInvocation.function.contractFn;
  fn.args = [fn.args[0], fn.args[1], i128(9_0000000n)];
  const op = Operation.invokeHostFunction({ func: await funcOf(transfer(RECIPIENT, 9_0000000n)), auth: [a] });
  report.attacks.push(await attack('F3', 'owner signed 1 XLM; amount rewritten to 9 XLM in the call and the auth entry', op, t.sim));
}
// F4 replay: resubmit the exact baseline transaction's signed authorization.
report.attacks.push(await attack('F4', 'replay of the baseline (A0) signed authorization entry', base.op, base.sim));
// F5 classical bypass: owner functions called with the fee payer only (no ML-DSA auth entry).
{
  const t = await validSigned(new Contract(ACCOUNT).call('set_policy', policyScVal(2, 1_000_000_0000000n, 1_000_000_0000000n)));
  const op = Operation.invokeHostFunction({ func: await funcOf(new Contract(ACCOUNT).call('set_policy', policyScVal(2, 1_000_000_0000000n, 1_000_000_0000000n))), auth: [] });
  report.attacks.push(await attack('F5a', 'set_policy (limits raised) with only the classical fee-payer signature', op, t.sim));
  const r = await validSigned(new Contract(ACCOUNT).call('rotate_pq_key', xdr.ScVal.scvBytes(Buffer.from(attacker.publicKey))));
  const op2 = Operation.invokeHostFunction({ func: await funcOf(new Contract(ACCOUNT).call('rotate_pq_key', xdr.ScVal.scvBytes(Buffer.from(attacker.publicKey)))), auth: [] });
  report.attacks.push(await attack('F5b', 'rotate_pq_key to the attacker key with only the classical fee-payer signature', op2, r.sim));
  const g = await validSigned(transfer(RECIPIENT, 1_0000000n));
  const op3 = Operation.invokeHostFunction({ func: await funcOf(transfer(RECIPIENT, 1_0000000n)), auth: [] });
  report.attacks.push(await attack('F5c', 'token transfer out of the account with only the classical fee-payer signature', op3, g.sim));
}
// F6 policy downgrade: a valid ML-DSA signature over set_policy with a non-increasing version.
{
  const t = await validSigned(new Contract(ACCOUNT).call('set_policy', policyScVal(2, 20_0000000n, 50_0000000n)));
  const unsigned = new Contract(ACCOUNT).call('set_policy', policyScVal(1, 1_000_000_0000000n, 1_000_000_0000000n));
  const e = t.rec.result.auth[0];
  e.rootInvocation.function.contractFn.args = [policyScVal(1, 1_000_000_0000000n, 1_000_000_0000000n)];
  const latest = (await server.getLatestLedger()).sequence;
  const signed = await signEntry(e, latest, owner);
  const op = Operation.invokeHostFunction({ func: await funcOf(unsigned), auth: [signed] });
  report.attacks.push(await attack('F6', 'owner-signed set_policy with version 1 (not higher) and unlimited limits', op, t.sim));
}
// F7 over the per-tx limit: valid ML-DSA, 15 XLM > max_per_tx 10 XLM.
{
  const t = await validSigned(transfer(RECIPIENT, 1_0000000n));
  const v = await (async () => {
    const unsigned = await buildTx(transfer(RECIPIENT, 15_0000000n));
    const rec = await server.simulateTransaction(unsigned);
    const auth = await Promise.all(rec.result.auth.map((e) => signEntry(e, rec.latestLedger, owner)));
    return Operation.invokeHostFunction({ func: unsigned.operations[0].func, auth });
  })();
  report.attacks.push(await attack('F7', 'valid owner signature, 15 XLM above the 10 XLM per-transaction limit', v, t.sim));
}

// ---- recovery (code v5) --------------------------------------------------------
const recoveryMsg = async (newKey) => {
  const sim = await server.simulateTransaction(await buildTx(new Contract(ACCOUNT).call('recovery_msg', xdr.ScVal.scvBytes(Buffer.from(newKey)))));
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
  return Buffer.from(scValToNative(sim.result.retval));
};
const beginOp = (newKey, sig) => new Contract(ACCOUNT).call('begin_recovery', xdr.ScVal.scvBytes(Buffer.from(newKey)), xdr.ScVal.scvBytes(Buffer.from(sig)));
{
  const msg = await recoveryMsg(newOwner.publicKey);
  const goodSig = ml_dsa65.sign(msg, recovery.secretKey, { context: RECOVERY_CTX });
  const tmpl = await server.simulateTransaction(await buildTx(beginOp(newOwner.publicKey, goodSig)));
  if (rpc.Api.isSimulationError(tmpl)) throw new Error(tmpl.error);
  // F8: the attacker signs a recovery to their own key with their own ML-DSA key.
  const attackerMsg = await recoveryMsg(attacker.publicKey);
  const badSig = ml_dsa65.sign(attackerMsg, attacker.secretKey, { context: RECOVERY_CTX });
  report.attacks.push(await attack('F8', 'begin_recovery to the attacker key, signed by the attacker (not the recovery key)', beginOp(attacker.publicKey, badSig), tmpl));
  // F9: the account key signing a recovery under the account-auth context (domain separation).
  const ctxSig = ml_dsa65.sign(msg, owner.secretKey, { context: AUTH_CTX });
  report.attacks.push(await attack('F9', 'begin_recovery signed by the account key under the auth context', beginOp(newOwner.publicKey, ctxSig), tmpl));

  // Legit recovery: begin, early finish refused, finish after the timelock.
  const begin = await submit(rpc.assembleTransaction(await buildTx(beginOp(newOwner.publicKey, goodSig)), tmpl).build(), 'R1 begin');
  const finishCall = new Contract(ACCOUNT).call('finish_recovery');
  const early = await expectSimFailure(finishCall);
  // Template for finish: the same instance entry; a view-style sim of finish fails, so reuse begin's footprint.
  const earlyTx = await submitForced(finishCall, tmpl, 'R2 early finish');
  log(`waiting ${RECOVERY_DELAY + 10}s for the timelock`);
  await new Promise((r) => setTimeout(r, (RECOVERY_DELAY + 10) * 1000));
  const fin = (await submitValid(finishCall, 'R3 finish')).res;
  // Old key is dead, new key pays.
  const tOld = await validSigned(transfer(RECIPIENT, 1_0000000n), newOwner);
  const oldOp = (await accountOp(transfer(RECIPIENT, 1_0000000n), owner)).op;
  const oldTx = await attack('F10', 'old account key after a finished recovery', oldOp, tOld.sim);
  report.attacks.push(oldTx);
  const newPay = await submit(rpc.assembleTransaction(await buildTx(tOld.op), tOld.sim).build(), 'R4 new key pays');
  report.recovery = { delaySeconds: RECOVERY_DELAY, begin, earlyFinish: { preflight: early, tx: earlyTx }, finish: fin, newKeyPayment: newPay };
}

report.summary = report.attacks.map((a) => ({ name: a.name, status: a.tx.status, error: a.tx.decodedError, hash: a.tx.hash }));
console.log(JSON.stringify(report, (_, v) => (typeof v === 'bigint' ? v.toString() : v), 2));
