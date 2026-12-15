/**
 * Who signs the transaction envelope and pays fees. This is never the authority
 * over protected funds: spending from a protected account additionally needs the
 * account's ML-DSA authorization entry, which only the local vault can produce.
 */
import { Keypair, TransactionBuilder, type Transaction } from "@stellar/stellar-sdk";
import { config } from "@/lib/config";

export interface TxSigner {
  readonly kind: "local" | "wallet";
  /** G… address of the transaction source / fee payer. */
  readonly publicKey: string;
  readonly label: string;
  sign(tx: Transaction): Promise<Transaction>;
}

export function localSigner(kp: Keypair, label = "Local Testnet fee key"): TxSigner {
  return {
    kind: "local",
    publicKey: kp.publicKey(),
    label,
    async sign(tx) {
      tx.sign(kp);
      return tx;
    },
  };
}

/** Signs with an external wallet through a `signXdr` callback (Stellar Wallets Kit in the app). */
export function walletSigner(
  publicKey: string,
  label: string,
  signXdr: (xdr: string, opts: { networkPassphrase: string; address: string }) => Promise<string>,
): TxSigner {
  return {
    kind: "wallet",
    publicKey,
    label,
    async sign(tx) {
      const signedXdr = await signXdr(tx.toXDR(), { networkPassphrase: config.networkPassphrase, address: publicKey });
      return checkWalletSignature(tx, signedXdr, publicKey);
    },
  };
}

/**
 * A wallet returns XDR; we accept it only if it is the exact transaction we sent
 * (same hash, so same operations, auth entries, fees and footprint) and carries a
 * valid signature from the connected address.
 */
export function checkWalletSignature(original: Transaction, signedXdr: string, publicKey: string): Transaction {
  const parsed = TransactionBuilder.fromXDR(signedXdr, config.networkPassphrase);
  if (!("source" in parsed) || "innerTransaction" in parsed) throw new Error("Wallet returned a different kind of transaction");
  const signed = parsed as Transaction;
  if (!sameBytes(signed.hash(), original.hash())) {
    throw new Error("Wallet returned a modified transaction; it was not submitted.");
  }
  const kp = Keypair.fromPublicKey(publicKey);
  const ok = signed.signatures.some((s) => sameBytes(s.hint.toBytes(), kp.signatureHint()) && kp.verify(signed.hash(), s.signature));
  if (!ok) throw new Error("Wallet did not sign with the connected address.");
  return signed;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}
