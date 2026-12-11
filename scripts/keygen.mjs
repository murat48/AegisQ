// Creates (once) a 32-byte ML-DSA-65 seed OUTSIDE the repo and prints the public key.
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const SEED_PATH = process.env.AEGISQ_MLDSA_SEED ?? join(homedir(), '.config', 'aegisq', 'mldsa65-demo.seed');

export function loadKeys() {
  if (!existsSync(SEED_PATH)) {
    mkdirSync(join(SEED_PATH, '..'), { recursive: true, mode: 0o700 });
    writeFileSync(SEED_PATH, randomBytes(32).toString('hex'), { mode: 0o600 });
    chmodSync(SEED_PATH, 0o600);
  }
  const seed = Buffer.from(readFileSync(SEED_PATH, 'utf8').trim(), 'hex');
  return ml_dsa65.keygen(seed);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { publicKey } = loadKeys();
  process.stdout.write(Buffer.from(publicKey).toString('hex'));
}
