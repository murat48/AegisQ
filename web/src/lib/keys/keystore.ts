/**
 * Encrypted local key vault (browser only).
 *
 * Secrets (ML-DSA seeds, the Testnet fee-payer key, guardian keys) are stored in
 * localStorage only as AES-256-GCM ciphertext under a key derived from the
 * user's passphrase with PBKDF2-SHA256 (600,000 iterations). While unlocked, the
 * plaintext lives in this module's memory only: never in React state, logs or
 * analytics. Locking or reloading the page drops it.
 *
 * Limitation: anyone with this browser profile and the passphrase can spend.
 * There is no server-side copy; losing the vault and its backup loses the key.
 */

const STORAGE_KEY = "aegisq:vault:v1";
const ITERATIONS = 600_000;
export const MIN_PASSPHRASE = 12;

export interface AccountSecrets {
  /** 32-byte ML-DSA-65 seed, hex. */
  mldsaSeed?: string;
  /** Guardian Ed25519 secret (freeze only), if this browser created it. */
  guardianSecret?: string;
  /** New ML-DSA seed proposed by `begin_recovery`; becomes `mldsaSeed` once the chain holds its key. */
  recoveredSeed?: string;
}

export interface VaultData {
  /** Testnet G-account that pays fees. It cannot authorize protected spending. */
  feePayerSecret?: string;
  /** Seed generated during onboarding before the account address is known. */
  pendingSeed?: string;
  pendingGuardianSecret?: string;
  /**
   * Recovery seed shown once during onboarding, kept only until deployment is
   * verified. The user stores it offline; it is then removed from the vault.
   */
  pendingRecoverySeed?: string;
  accounts: Record<string, AccountSecrets>;
  /** Testnet approver keys created in this browser for demos (real approvers use their own wallets). */
  approverKeys?: { label: string; secret: string }[];
  /**
   * Private-approver credentials (role gate). `secret` is the member's ZK secret
   * (hex); only `commitment` is ever shared. Testnet demo: in real use each member
   * creates their own credential on their own device.
   */
  zkCredentials?: { label: string; secret: string; commitment: string }[];
}

interface StoredVault {
  v: 1;
  kdf: "PBKDF2-SHA256";
  iterations: number;
  salt: string;
  iv: string;
  ct: string;
}

let unlocked: { key: CryptoKey; data: VaultData; salt: Uint8Array } | null = null;
const listeners = new Set<() => void>();
let snapshot = 0;

function emit() {
  snapshot++;
  listeners.forEach((l) => l());
}

export function subscribeVault(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
export const vaultSnapshot = () => snapshot;

const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function deriveKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase), "PBKDF2", false, [
    "deriveKey",
  ]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function persist(key: CryptoKey, salt: Uint8Array, data: VaultData) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(data))),
  );
  const stored: StoredVault = { v: 1, kdf: "PBKDF2-SHA256", iterations: ITERATIONS, salt: b64(salt), iv: b64(iv), ct: b64(ct) };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
}

export function vaultExists(): boolean {
  return typeof localStorage !== "undefined" && localStorage.getItem(STORAGE_KEY) !== null;
}

export function isUnlocked(): boolean {
  return unlocked !== null;
}

export async function createVault(passphrase: string): Promise<void> {
  if (passphrase.length < MIN_PASSPHRASE) throw new Error(`Use at least ${MIN_PASSPHRASE} characters`);
  if (vaultExists()) throw new Error("A vault already exists in this browser");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveKey(passphrase, salt, ITERATIONS);
  const data: VaultData = { accounts: {} };
  await persist(key, salt, data);
  unlocked = { key, data, salt };
  emit();
}

export async function unlockVault(passphrase: string): Promise<void> {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) throw new Error("No vault in this browser");
  const stored = JSON.parse(raw) as StoredVault;
  const salt = unb64(stored.salt);
  const key = await deriveKey(passphrase, salt, stored.iterations);
  let plain: ArrayBuffer;
  try {
    plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(stored.iv) as BufferSource }, key, unb64(stored.ct) as BufferSource);
  } catch {
    throw new Error("Wrong passphrase");
  }
  unlocked = { key, data: JSON.parse(new TextDecoder().decode(plain)) as VaultData, salt };
  emit();
}

export function lockVault(): void {
  unlocked = null;
  emit();
}

function requireUnlocked() {
  if (!unlocked) throw new Error("Vault is locked");
  return unlocked;
}

/** Read access for adapters. Callers must not log or render the result. */
export function readVault(): VaultData {
  return requireUnlocked().data;
}

export async function updateVault(mutate: (d: VaultData) => VaultData): Promise<void> {
  const u = requireUnlocked();
  const next = mutate(structuredClone(u.data));
  await persist(u.key, u.salt, next);
  u.data = next;
  emit();
}

/** Encrypted backup (ciphertext + KDF parameters). Useless without the passphrase. */
export function encryptedBackup(): string | null {
  return typeof localStorage === "undefined" ? null : localStorage.getItem(STORAGE_KEY);
}

export function destroyVault(): void {
  localStorage.removeItem(STORAGE_KEY);
  unlocked = null;
  emit();
}

/** Non-secret facts about the vault, safe to render. */
export function vaultSummary(): { hasFeePayer: boolean; keyAccounts: string[]; hasPending: boolean } | null {
  if (!unlocked) return null;
  const d = unlocked.data;
  return {
    hasFeePayer: Boolean(d.feePayerSecret),
    keyAccounts: Object.entries(d.accounts)
      .filter(([, s]) => Boolean(s.mldsaSeed))
      .map(([id]) => id),
    hasPending: Boolean(d.pendingSeed),
  };
}
