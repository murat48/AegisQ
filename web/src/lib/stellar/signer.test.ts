import { Account, Keypair, Networks, Operation, TransactionBuilder, type Transaction } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { checkWalletSignature, localSigner, walletSigner } from "./signer";

const wallet = Keypair.random();
const other = Keypair.random();

function tx(fee = "100"): Transaction {
  return new TransactionBuilder(new Account(wallet.publicKey(), "1"), { fee, networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.bumpSequence({ bumpTo: "5" }))
    .setTimeout(60)
    .build();
}

function signedXdr(t: Transaction, kp: Keypair): string {
  const copy = TransactionBuilder.fromXDR(t.toXDR(), Networks.TESTNET) as Transaction;
  copy.sign(kp);
  return copy.toXDR();
}

describe("wallet signature check", () => {
  it("accepts the exact transaction signed by the connected address", () => {
    const t = tx();
    const out = checkWalletSignature(t, signedXdr(t, wallet), wallet.publicKey());
    expect(out.signatures).toHaveLength(1);
  });

  it("refuses a transaction the wallet modified", () => {
    const t = tx();
    const changed = new TransactionBuilder(new Account(wallet.publicKey(), "1"), { fee: "5000", networkPassphrase: Networks.TESTNET, timebounds: t.timeBounds! })
      .addOperation(Operation.bumpSequence({ bumpTo: "5" }))
      .build();
    expect(() => checkWalletSignature(t, signedXdr(changed, wallet), wallet.publicKey())).toThrow(/modified/);
  });

  it("refuses a signature from a different key", () => {
    const t = tx();
    expect(() => checkWalletSignature(t, signedXdr(t, other), wallet.publicKey())).toThrow(/did not sign.*another account/);
  });

  it("names the network when the connected key signed for another network", () => {
    const t = tx();
    const onMainnet = TransactionBuilder.fromXDR(t.toXDR(), Networks.PUBLIC) as Transaction;
    onMainnet.sign(wallet);
    expect(() => checkWalletSignature(t, onMainnet.toXDR(), wallet.publicKey())).toThrow(/did not sign.*Switch the wallet to Stellar Testnet/);
  });

  it("refuses an unsigned return", () => {
    const t = tx();
    expect(() => checkWalletSignature(t, t.toXDR(), wallet.publicKey())).toThrow(/did not sign/);
  });

  it("walletSigner passes Testnet passphrase and address to the wallet", async () => {
    let seen: { networkPassphrase: string; address: string } | null = null;
    const s = walletSigner(wallet.publicKey(), "Test wallet", async (xdr, opts) => {
      seen = opts;
      const t = TransactionBuilder.fromXDR(xdr, Networks.TESTNET) as Transaction;
      t.sign(wallet);
      return t.toXDR();
    });
    const out = await s.sign(tx());
    expect(seen).toEqual({ networkPassphrase: Networks.TESTNET, address: wallet.publicKey() });
    expect(out.signatures).toHaveLength(1);
  });

  it("localSigner signs in place", async () => {
    const t = tx();
    const out = await localSigner(wallet).sign(t);
    expect(checkWalletSignature(t, out.toXDR(), wallet.publicKey())).toBeTruthy();
  });
});
