/**
 * Cavos embedded wallet (Stellar Testnet) as an external, UNPROTECTED account.
 *
 * Cavos gives the user a classic G… account whose key lives in the Cavos vault
 * (an iframe on vault.cavos.xyz). AegisQ uses it like any external wallet: as
 * the transaction source / fee payer, as a Trustless Work role holder, and to
 * fund the protected account. It never has authority over protected funds,
 * which still need the protected account's ML-DSA signature.
 */
import { Keypair, TransactionBuilder, type Transaction } from "@stellar/stellar-sdk";
import { config } from "@/lib/config";
import type { TxSigner } from "@/lib/stellar/signer";

/** The part of `CavosStellar` AegisQ relies on (keeps the SDK out of non-Cavos bundles). */
export interface CavosStellarLike {
  readonly chain: "stellar";
  readonly address: string;
  readonly controlAddress?: string;
  readonly status: "undeployed" | "ready" | "needs-device-approval";
  readonly isDeployed: boolean;
  signXdr(unsignedXdr: string): Promise<string>;
  create(): Promise<void>;
}

/** Device-key slot and (for native Stellar accounts) HKDF salt. Never change it once users exist. */
export const CAVOS_APP_SALT = "aegisq-testnet-v1";

export const CAVOS_PREF_KEY = "aegisq:cavos-fee-payer:v1";

/**
 * Accepts the vault's output only if it is the exact transaction we built
 * (same hash: same operations, auth, fee and footprint) and carries a valid
 * signature from the account key or its Cavos control key.
 */
export function checkCavosSignature(original: Transaction, signedXdr: string, signers: string[]): Transaction {
  const parsed = TransactionBuilder.fromXDR(signedXdr, config.networkPassphrase);
  if (!("source" in parsed) || "innerTransaction" in parsed) throw new Error("Cavos returned a different kind of transaction");
  const signed = parsed as Transaction;
  const a = signed.hash();
  const b = original.hash();
  if (a.length !== b.length || !a.every((x, i) => x === b[i])) {
    throw new Error("Cavos returned a modified transaction; it was not submitted.");
  }
  const ok = signers.some((pk) => {
    const kp = Keypair.fromPublicKey(pk);
    const hint = kp.signatureHint();
    return signed.signatures.some((s) => {
      const h = s.hint.toBytes();
      return h.length === hint.length && h.every((x, i) => x === hint[i]) && kp.verify(signed.hash(), s.signature);
    });
  });
  if (!ok) throw new Error("Cavos did not sign with the connected account.");
  return signed;
}

export function cavosSigner(wallet: CavosStellarLike): TxSigner {
  const signers = [wallet.address, ...(wallet.controlAddress && wallet.controlAddress !== wallet.address ? [wallet.controlAddress] : [])];
  return {
    kind: "wallet",
    publicKey: wallet.address,
    label: `Cavos ${wallet.address.slice(0, 4)}…${wallet.address.slice(-4)}`,
    async sign(tx) {
      if (wallet.status !== "ready") throw new Error(`Cavos wallet is ${wallet.status}; it cannot sign yet.`);
      const signedXdr = await wallet.signXdr(tx.toXDR());
      return checkCavosSignature(tx, signedXdr, signers);
    },
  };
}
