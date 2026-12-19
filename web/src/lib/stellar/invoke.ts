/**
 * Submits contract invocations that require the protected account's ML-DSA
 * authorization (transfers, policy changes, unfreeze).
 *
 * Protocol 30 returns SOROBAN_CREDENTIALS_ADDRESS_V2 auth entries whose payload
 * is the address-bound preimage (CAP-71). `authorizeEntry` builds that preimage;
 * we sign `"AEGISQ-AUTH-V1" ‖ XDR(account) ‖ payload` with context
 * "AegisQ/v1/soroban-auth", matching contracts/protected-account.
 */
import {
  Address,
  authorizeEntry,
  Contract,
  Operation,
  rpc,
  SorobanDataBuilder,
  xdr,
  type Transaction,
} from "@stellar/stellar-sdk";
import { config } from "@/lib/config";
import { MSG_DOMAIN, signWithSeed } from "@/lib/keys/mldsa";
import { assertPasskey } from "@/lib/keys/passkey";
import { hasPasskey } from "@/lib/domain/policy";
import { codeVersionOf, readPasskey, wasmHashOf } from "./account";
import { buildTx, ChainError, contractErrorFrom, foreignErrorText, getServer, plain } from "./client";
import type { TxSigner } from "./signer";

export type Step = "simulate" | "sign" | "preflight" | "envelope" | "submit" | "pending";

export interface SubmittedTx {
  hash: string;
  status: "SUCCESS" | "FAILED";
  ledger: number;
  feeChargedStroops: string;
  envelopeBytes: number;
  contractError: number | null;
  /** Error raised by another contract in the call (e.g. the token), if any. */
  foreignError?: string | null;
  diagnostics: string[];
}

export type InvokeOutcome =
  | { kind: "confirmed"; tx: SubmittedTx; payloadHex: string; signMs: number }
  | { kind: "failed"; tx: SubmittedTx }
  | { kind: "preflight_rejected"; error: string; contractError: number | null; payloadHex: string };

export function authMessage(accountId: string, payload: Uint8Array): Uint8Array {
  const acct = new Address(accountId).toScVal().toXDR();
  const out = new Uint8Array(MSG_DOMAIN.length + acct.length + payload.length);
  out.set(MSG_DOMAIN, 0);
  out.set(acct, MSG_DOMAIN.length);
  out.set(payload, MSG_DOMAIN.length + acct.length);
  return out;
}

const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

interface Signed {
  op: xdr.Operation;
  recording: rpc.Api.SimulateTransactionSuccessResponse;
  payloadHex: string;
  signMs: number;
}

async function signForAccount(
  feePayer: TxSigner,
  accountId: string,
  seedHex: string,
  op: xdr.Operation,
  onStep?: (s: Step) => void,
): Promise<Signed> {
  const server = getServer();
  onStep?.("simulate");
  const unsigned = buildTx(await server.getAccount(feePayer.publicKey), op);
  const recording = await server.simulateTransaction(unsigned);
  if (rpc.Api.isSimulationError(recording)) {
    throw new ChainError(foreignErrorText(recording, accountId) ?? recording.error, contractErrorFrom(recording, accountId));
  }
  const entries = recording.result?.auth ?? [];
  const idx = entries.findIndex((e) => JSON.stringify(plain(e.credentials)).includes(accountId));
  if (idx < 0) throw new ChainError("No authorization entry for the protected account");

  // Signature layout depends on the account's reviewed code version; Hybrid accounts also need their passkey.
  const codeVersion = codeVersionOf(await wasmHashOf(accountId));
  if (codeVersion === null) throw new ChainError("Not a reviewed AegisQ protected account.");
  const passkey = hasPasskey(codeVersion) ? await readPasskey(accountId) : null;

  onStep?.("sign");
  let payloadHex = "";
  let signMs = 0;
  const signed = await authorizeEntry(
    entries[idx],
    async (_preimage, payload) => {
      payloadHex = toHex(payload);
      const t0 = performance.now();
      const sig = signWithSeed(seedHex, authMessage(accountId, payload));
      signMs = performance.now() - t0;
      const fields = [new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("ml_dsa"), val: xdr.ScVal.scvBytes(sig) })];
      if (hasPasskey(codeVersion)) {
        const proofs: xdr.ScVal[] = [];
        if (passkey) {
          // Same 32-byte payload as the WebAuthn challenge: both factors approve the same intent.
          const a = await assertPasskey(passkey.credentialId, payload);
          proofs.push(
            xdr.ScVal.scvMap([
              new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("authenticator_data"), val: xdr.ScVal.scvBytes(a.authenticatorData) }),
              new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("client_data_json"), val: xdr.ScVal.scvBytes(a.clientDataJSON) }),
              new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("signature"), val: xdr.ScVal.scvBytes(a.signature) }),
            ]),
          );
        }
        fields.push(new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("passkey"), val: xdr.ScVal.scvVec(proofs) }));
      }
      return { signatureScVal: xdr.ScVal.scvMap(fields), address: accountId };
    },
    recording.latestLedger + 60,
    config.networkPassphrase,
    accountId,
  );
  const auth = entries.map((e, i) => (i === idx ? signed : e));
  const func = (unsigned.operations[0] as unknown as { func: xdr.HostFunction }).func;
  return { op: Operation.invokeHostFunction({ func, auth }), recording, payloadHex, signMs };
}

/** How long to wait for an external fee payer (wallet extension or Cavos window) to sign. */
export const WALLET_SIGN_TIMEOUT_MS = 120_000;

/**
 * A wallet that never answers (approval window hidden, closed or blocked as a
 * pop-up) would otherwise leave the flow on "Fee payer signs…" forever.
 */
async function withSignTimeout<T>(p: Promise<T>, label: string, ms = WALLET_SIGN_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () =>
        reject(
          new ChainError(
            `${label} did not sign the network fee within ${ms / 60_000} minutes. Look for its approval window (it can open behind this window, or be blocked as a pop-up), then try again. Nothing was submitted.`,
          ),
        ),
      ms,
    );
  });
  try {
    return await Promise.race([p, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export async function submitAndWait(
  unsignedTx: Transaction,
  signer: TxSigner,
  onStep?: (s: Step) => void,
  /** Only this contract's error codes are reported as `contractError`. */
  errorContract?: string,
): Promise<SubmittedTx> {
  const server = getServer();
  onStep?.("envelope");
  const tx = signer.kind === "wallet" ? await withSignTimeout(signer.sign(unsignedTx), signer.label) : await signer.sign(unsignedTx);
  const envelopeBytes = tx.toEnvelope().toXDR().length;
  onStep?.("submit");
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR" || sent.status === "TRY_AGAIN_LATER") {
    throw new ChainError(`Submission refused: ${sent.status} ${JSON.stringify(plain(sent.errorResult)).slice(0, 300)}`);
  }
  onStep?.("pending");
  for (let i = 0; i < 60; i++) {
    const res = await server.getTransaction(sent.hash);
    if (res.status !== "NOT_FOUND") {
      const diag = (res as { diagnosticEventsXdr?: unknown[] }).diagnosticEventsXdr ?? [];
      const result = plain(res.resultXdr) as { fee_charged?: string } | null;
      return {
        hash: sent.hash,
        status: res.status === "SUCCESS" ? "SUCCESS" : "FAILED",
        ledger: res.ledger,
        feeChargedStroops: result?.fee_charged ?? "?",
        envelopeBytes,
        contractError: res.status === "SUCCESS" ? null : contractErrorFrom(diag, errorContract),
        foreignError: res.status === "SUCCESS" || !errorContract ? null : foreignErrorText(diag, errorContract),
        diagnostics: diag.map((d) => JSON.stringify(plain(d))).filter((s) => s.includes('"error"')),
      };
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new ChainError(`Transaction ${sent.hash} not confirmed after 90 s; check the explorer before retrying.`);
}

/** Sign with ML-DSA, run the enforcing simulation, then submit if it passes. */
export async function invokeWithMlDsa(params: {
  feePayer: TxSigner;
  accountId: string;
  seedHex: string;
  op: xdr.Operation;
  onStep?: (s: Step) => void;
}): Promise<InvokeOutcome> {
  const { feePayer, accountId, seedHex, op, onStep } = params;
  const server = getServer();
  const signed = await signForAccount(feePayer, accountId, seedHex, op, onStep);
  onStep?.("preflight");
  const tx2 = buildTx(await server.getAccount(feePayer.publicKey), signed.op);
  const enforcing = await server.simulateTransaction(tx2);
  if (rpc.Api.isSimulationError(enforcing)) {
    return {
      kind: "preflight_rejected",
      error: foreignErrorText(enforcing, accountId) ?? enforcing.error,
      contractError: contractErrorFrom(enforcing, accountId),
      payloadHex: signed.payloadHex,
    };
  }
  const prepared = rpc.assembleTransaction(tx2, enforcing).build();
  const tx = await submitAndWait(prepared, feePayer, onStep, accountId);
  return tx.status === "SUCCESS"
    ? { kind: "confirmed", tx, payloadHex: signed.payloadHex, signMs: signed.signMs }
    : { kind: "failed", tx };
}

/**
 * Testnet demonstration: submit a transfer the enforcing simulation already
 * rejected, so the account's refusal is recorded on the ledger. It cannot move
 * funds. A failed simulation returns no footprint, so we take the union of the
 * unsigned transfer's recording footprint and the registry keys read by
 * `get(recipient)` (everything __check_auth touches before refusing a blocked
 * recipient), and declare fixed, generous resources.
 */
export async function recordOnchainRejection(params: {
  feePayer: TxSigner;
  accountId: string;
  seedHex: string;
  op: xdr.Operation;
  recipient: string;
  onStep?: (s: Step) => void;
}): Promise<SubmittedTx> {
  const { feePayer, accountId, seedHex, op, recipient, onStep } = params;
  const server = getServer();
  const signed = await signForAccount(feePayer, accountId, seedHex, op, onStep);
  const regSim = await server.simulateTransaction(
    buildTx(await server.getAccount(feePayer.publicKey), new Contract(config.registryId).call("get", new Address(recipient).toScVal())),
  );
  if (rpc.Api.isSimulationError(regSim)) throw new ChainError(regSim.error);
  const rec = signed.recording.transactionData.build().resources.footprint;
  const reg = regSim.transactionData.build().resources.footprint;
  const key = (k: xdr.LedgerKey) => toHex(k.toXDR());
  const rw = new Map<string, xdr.LedgerKey>();
  const ro = new Map<string, xdr.LedgerKey>();
  for (const k of rec.readWrite) rw.set(key(k), k);
  for (const k of [...rec.readOnly, ...reg.readOnly]) if (!rw.has(key(k))) ro.set(key(k), k);
  const resourceFee = 150_000n;
  const data = new SorobanDataBuilder()
    .setFootprint([...ro.values()], [...rw.values()])
    .setResources(10_000_000, 8_192, 4_096)
    .setResourceFee(resourceFee)
    .build();
  onStep?.("preflight");
  const tx = buildTx(await server.getAccount(feePayer.publicKey), signed.op, {
    fee: (resourceFee + 100n).toString(),
    sorobanData: data,
  });
  return submitAndWait(tx, feePayer, onStep, accountId);
}
