// Picks a Stellar Testnet ledger that has NOT closed yet (latest + AHEAD), waits
// for it, and prints {sequence, hash, closeTime, committedAtLedger} as JSON.
// Its hash is unpredictable when chosen, so it serves as the phase 2 beacon.
const RPC = 'https://soroban-testnet.stellar.org';
const AHEAD = Number(process.env.BEACON_AHEAD ?? 12);
async function call(method, params) {
  const r = await fetch(RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'user-agent': 'aegisq-zk-ceremony' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const j = await r.json();
  if (j.error) throw new Error(JSON.stringify(j.error));
  return j.result;
}
const latest = await call('getLatestLedger');
const target = latest.sequence + AHEAD;
console.error(`latest ${latest.sequence}; beacon ledger ${target} (not closed yet)`);
for (;;) {
  await new Promise((r) => setTimeout(r, 5000));
  const now = await call('getLatestLedger');
  if (now.sequence < target) continue;
  const res = await call('getLedgers', { startLedger: target, pagination: { limit: 1 } });
  const l = res.ledgers[0];
  if (l.sequence !== target) throw new Error(`unexpected ledger ${l.sequence}`);
  console.log(JSON.stringify({ network: 'Test SDF Network ; September 2015', committedAtLedger: latest.sequence, sequence: l.sequence, hash: l.hash, closeTime: l.ledgerCloseTime }));
  break;
}
