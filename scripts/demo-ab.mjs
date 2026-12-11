// AegisQ Testnet demo A (valid quantum transfer) and B (valid ML-DSA signature,
// malicious recipient). TESTNET ONLY.
//
// Usage (the deployer secret is passed via env at runtime and never written to disk):
//   DEPLOYER_SECRET=$(stellar keys show aegisq-deployer) \
//   ACCOUNT=C... XLM_SAC=C... REGISTRY=C... RECIPIENT=G... MALICIOUS=G... \
//   node scripts/demo-ab.mjs > results.json
//
// Protocol 30 note: simulation returns SOROBAN_CREDENTIALS_ADDRESS_V2 entries whose
// payload is the address-bound HashIdPreimage (CAP-71). We let the SDK's
// authorizeEntry build that preimage and only supply the ML-DSA signature.
import {
  rpc, TransactionBuilder, Networks, Contract, Address, nativeToScVal, scValToNative,
  xdr, Keypair, Operation, SorobanDataBuilder, authorizeEntry,
} from '@stellar/stellar-sdk';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { loadKeys } from './keygen.mjs';

const RPC_URL = 'https://soroban-testnet.stellar.org';
const PASSPHRASE = Networks.TESTNET;
if (PASSPHRASE !== 'Test SDF Network ; September 2015') throw new Error('refusing: not testnet');

const env = (k) => { const v = process.env[k]; if (!v) throw new Error(`missing ${k}`); return v; };
const ACCOUNT = env('ACCOUNT'), XLM_SAC = env('XLM_SAC'), REGISTRY = env('REGISTRY');
const RECIPIENT = env('RECIPIENT'), MALICIOUS = env('MALICIOUS');
const deployer = Keypair.fromSecret(env('DEPLOYER_SECRET'));
const server = new rpc.Server(RPC_URL);

const ML_DSA_CONTEXT = Buffer.from('AegisQ/v1/soroban-auth');
const MSG_DOMAIN = Buffer.from('AEGISQ-AUTH-V1');
const ERRORS = { 1: 'Frozen', 2: 'OperationNotAllowed', 3: 'TokenNotAllowed', 4: 'RecipientBlocked',
  5: 'ApprovalRequired', 6: 'DailyLimitExceeded', 7: 'InvalidAmount', 8: 'BadArguments', 9: 'PolicyDowngrade' };
const LIMITS = { txMaxSizeBytes: 132096, txMaxInstructions: 400000000, txMemoryLimit: 41943040,
  txMaxDiskReadBytes: 200000, txMaxWriteBytes: 132096, txMaxReadEntries: 200, txMaxWriteEntries: 200 };
const log = (...a) => console.error(...a);
const plain = (o) => JSON.parse(JSON.stringify(o, (_, v) =>
  (typeof v === 'bigint' ? v.toString() : v instanceof Uint8Array ? Buffer.from(v).toString('hex') : v)));
const { secretKey } = loadKeys();

async function buildTx(op, opts = {}) {
  const src = await server.getAccount(deployer.publicKey());
  const b = new TransactionBuilder(src, { fee: opts.fee ?? '100', networkPassphrase: PASSPHRASE })
    .addOperation(op).setTimeout(300);
  if (opts.sorobanData) b.setSorobanData(opts.sorobanData);
  return b.build();
}

const authMessage = (payload) =>
  Buffer.concat([MSG_DOMAIN, Buffer.from(new Address(ACCOUNT).toScVal().toXDR()), Buffer.from(payload)]);

async function checkAuthMsgEncoding() {
  const payload = Buffer.alloc(32, 0xab);
  const sim = await server.simulateTransaction(
    await buildTx(new Contract(ACCOUNT).call('auth_msg', xdr.ScVal.scvBytes(payload))));
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
  return Buffer.from(scValToNative(sim.result.retval)).equals(authMessage(payload));
}

async function signEntry(entry, latestLedger) {
  const info = {};
  const signed = await authorizeEntry(entry, async (preimage, payload) => {
    info.preimageType = preimage.type ?? Object.keys(plain(preimage))[0];
    info.payloadHex = Buffer.from(payload).toString('hex');
    const t0 = performance.now();
    const sig = ml_dsa65.sign(authMessage(payload), secretKey, { context: ML_DSA_CONTEXT });
    info.signMs = +(performance.now() - t0).toFixed(2);
    info.signatureBytes = sig.length;
    return {
      signatureScVal: xdr.ScVal.scvMap([
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('ml_dsa'), val: xdr.ScVal.scvBytes(Buffer.from(sig)) }),
      ]),
      address: ACCOUNT,
    };
  }, latestLedger + 100, PASSPHRASE, ACCOUNT);
  info.credentialType = entry.credentials.type;
  info.signatureExpirationLedger = latestLedger + 100;
  return { signed, info };
}

function resourcesOf(td) {
  const r = td.resources;
  return {
    instructions: r.instructions, diskReadBytes: r.diskReadBytes, writeBytes: r.writeBytes,
    readOnlyEntries: r.footprint.readOnly.length, readWriteEntries: r.footprint.readWrite.length,
    resourceFee: td.resourceFee.toString(),
  };
}

function decodeError(text) {
  const m = /Error\(Contract, #(\d+)\)/.exec(text ?? '');
  return m ? { code: Number(m[1]), name: ERRORS[m[1]] ?? 'unknown' } : null;
}

const transferOp = (to, amount) => new Contract(XLM_SAC).call('transfer',
  new Address(ACCOUNT).toScVal(), new Address(to).toScVal(), nativeToScVal(amount, { type: 'i128' }));

async function signedTransferOp(to, amount, label) {
  const unsigned = await buildTx(transferOp(to, amount));
  const sim1 = await server.simulateTransaction(unsigned);
  if (rpc.Api.isSimulationError(sim1)) throw new Error(`[${label}] recording sim failed: ${sim1.error}`);
  const entries = sim1.result.auth;
  const idx = entries.findIndex((e) => JSON.stringify(plain(e.credentials)).includes(ACCOUNT));
  if (idx < 0) throw new Error('no auth entry for protected account');
  const { signed, info } = await signEntry(entries[idx], sim1.latestLedger);
  const auth = entries.map((e, i) => (i === idx ? signed : e));
  const op = Operation.invokeHostFunction({ func: unsigned.operations[0].func, auth });
  return { op, sim1, signing: info };
}

function simReport(sim) {
  if (rpc.Api.isSimulationError(sim)) {
    return { ok: false, error: sim.error, decodedContractError: decodeError(sim.error) };
  }
  return { ok: true, minResourceFee: sim.minResourceFee, resources: resourcesOf(sim.transactionData.build()) };
}

function limitCheck(envelopeBytes, res) {
  return {
    envelopeBytes: `${envelopeBytes} / ${LIMITS.txMaxSizeBytes} (${(100 * envelopeBytes / LIMITS.txMaxSizeBytes).toFixed(2)}%)`,
    instructions: `${res.instructions} / ${LIMITS.txMaxInstructions} (${(100 * res.instructions / LIMITS.txMaxInstructions).toFixed(2)}%)`,
    diskReadBytes: `${res.diskReadBytes} / ${LIMITS.txMaxDiskReadBytes}`,
    writeBytes: `${res.writeBytes} / ${LIMITS.txMaxWriteBytes}`,
    entries: `ro ${res.readOnlyEntries} + rw ${res.readWriteEntries} / ${LIMITS.txMaxReadEntries}`,
  };
}

async function submit(tx, label) {
  tx.sign(deployer);
  const envelopeBytes = tx.toEnvelope().toXDR().length;
  const sent = await server.sendTransaction(tx);
  log(`[${label}] send status=${sent.status} hash=${sent.hash}`);
  const out = { hash: sent.hash, envelopeBytes, sendStatus: sent.status,
    explorer: `https://stellar.expert/explorer/testnet/tx/${sent.hash}` };
  if (sent.status === 'ERROR') { out.sendError = plain(sent.errorResult); return out; }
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
  out.result = result.result;
  const meta = plain(res.resultMetaXdr);
  out.sorobanMetaFees = meta?.v4?.soroban_meta?.ext?.v1 ?? meta?.v4?.sorobanMeta?.ext?.v1 ?? null;
  const diag = res.diagnosticEventsXdr ?? res.events?.diagnosticEventsXdr ?? [];
  out.diagnosticEvents = diag.map(plain);
  return out;
}

async function demoA() {
  const amount = 50_0000000n; // 50 XLM < 100 XLM per-tx limit
  const { op, signing } = await signedTransferOp(RECIPIENT, amount, 'A');
  const tx2 = await buildTx(op);
  const sim2 = await server.simulateTransaction(tx2); // enforcing: runs __check_auth
  const sim = simReport(sim2);
  log('[A] enforcing simulation:', JSON.stringify(sim));
  const result = { demo: 'A', recipient: RECIPIENT, amountStroops: amount.toString(), signing, simulation: sim };
  if (!sim.ok) return { result };
  const prepared = rpc.assembleTransaction(tx2, sim2).build();
  result.tx = await submit(prepared, 'A');
  result.limits = limitCheck(result.tx.envelopeBytes, sim.resources);
  return { result, template: sim2.transactionData.build() };
}

async function demoB(template) {
  const amount = 10_0000000n; // 10 XLM: inside all limits, so only the registry rule can block
  const { op, sim1, signing } = await signedTransferOp(MALICIOUS, amount, 'B');
  const sim2 = await server.simulateTransaction(await buildTx(op));
  const sim = simReport(sim2);
  log('[B] enforcing simulation:', JSON.stringify(sim));
  const result = { demo: 'B', recipient: MALICIOUS, amountStroops: amount.toString(), signing, simulation: sim };
  if (sim.ok) {
    result.UNEXPECTED = 'simulation succeeded: registry rule did not block';
    return result;
  }
  // Record the rejection on-chain. The failing simulation yields no footprint, so
  // derive one: demo A's enforcing footprint without recipient-A / nonce keys,
  // plus B's recording footprint, plus the registry keys read by get(MALICIOUS).
  const regSim = await server.simulateTransaction(
    await buildTx(new Contract(REGISTRY).call('get', new Address(MALICIOUS).toScVal())));
  if (rpc.Api.isSimulationError(regSim)) throw new Error(regSim.error);
  const regFp = regSim.transactionData.build().resources.footprint;
  const recFp = sim1.transactionData.build().resources.footprint;
  const tFp = template.resources.footprint;
  const skip = (k) => { const s = JSON.stringify(plain(k)); return s.includes(RECIPIENT) || s.includes('nonce'); };
  const id = (k) => Buffer.from(k.toXDR()).toString('base64');
  const rw = new Map(), ro = new Map();
  for (const k of recFp.readWrite) rw.set(id(k), k);
  for (const k of tFp.readWrite) if (!skip(k)) rw.set(id(k), k);
  for (const k of [...recFp.readOnly, ...tFp.readOnly, ...regFp.readOnly]) {
    if (skip(k) && !recFp.readOnly.includes(k)) continue;
    if (!rw.has(id(k))) ro.set(id(k), k);
  }
  const tr = template.resources;
  const resourceFee = template.resourceFee * 2n;
  const data = new SorobanDataBuilder()
    .setFootprint([...ro.values()], [...rw.values()])
    .setResources(tr.instructions * 2, tr.diskReadBytes + 4096, tr.writeBytes + 1024)
    .setResourceFee(resourceFee)
    .build();
  const tx = await buildTx(op, { sorobanData: data, fee: (resourceFee + 100n).toString() });
  result.forcedSubmission = {
    note: 'enforcing simulation failed as expected; submitted with a derived footprint so the rejection is recorded on-chain',
    resources: resourcesOf(data),
    footprintKeys: { readOnly: [...ro.values()].map(plain), readWrite: [...rw.values()].map(plain) },
  };
  result.tx = await submit(tx, 'B');
  return result;
}

const report = { network: PASSPHRASE, rpc: RPC_URL, generatedAt: new Date().toISOString(),
  limits: LIMITS, contracts: { account: ACCOUNT, registry: REGISTRY, xlmSac: XLM_SAC } };
report.authMsgEncodingMatchesContract = await checkAuthMsgEncoding();
log('auth_msg encoding matches contract:', report.authMsgEncodingMatchesContract);
const { result: a, template } = await demoA();
report.demoA = a;
report.demoB = (template && a.tx?.status === 'SUCCESS')
  ? await demoB(template)
  : { skipped: 'demo A did not succeed; no resource template for forced submission' };
console.log(JSON.stringify(report, (_, v) => (typeof v === 'bigint' ? v.toString() : v), 2));
