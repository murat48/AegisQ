// @vitest-environment node
import { Account, Asset, Keypair, Networks, Operation, TransactionBuilder, type Transaction } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { cavosSigner, checkCavosSignature, type CavosStellarLike } from "./cavos";

const account = Keypair.random();
const control = Keypair.random();
const stranger = Keypair.random();

function tx(amount = "5"): Transaction {
  return new TransactionBuilder(new Account(account.publicKey(), "1"), { fee: "100", networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.payment({ destination: stranger.publicKey(), asset: Asset.native(), amount }))
    .setTimeout(60)
    .build();
}

function signedBy(t: Transaction, kp: Keypair): string {
  const c = TransactionBuilder.fromXDR(t.toXDR(), Networks.TESTNET) as Transaction;
  c.sign(kp);
  return c.toXDR();
}

describe("checkCavosSignature", () => {
  it("accepts the same transaction signed by the account key or the Cavos control key", () => {
    const t = tx();
    expect(checkCavosSignature(t, signedBy(t, account), [account.publicKey()]).signatures).toHaveLength(1);
    expect(checkCavosSignature(t, signedBy(t, control), [account.publicKey(), control.publicKey()]).signatures).toHaveLength(1);
  });

  it("refuses a modified transaction even if validly signed", () => {
    expect(() => checkCavosSignature(tx("5"), signedBy(tx("6"), account), [account.publicKey()])).toThrow(/modified/);
  });

  it("refuses a signature from any other key", () => {
    const t = tx();
    expect(() => checkCavosSignature(t, signedBy(t, stranger), [account.publicKey(), control.publicKey()])).toThrow(/did not sign/);
  });
});

describe("cavosSigner", () => {
  const wallet = (status: CavosStellarLike["status"], signWith: Keypair): CavosStellarLike => ({
    chain: "stellar",
    address: account.publicKey(),
    status,
    isDeployed: status !== "undeployed",
    create: async () => {},
    signXdr: async (x) => {
      const c = TransactionBuilder.fromXDR(x, Networks.TESTNET) as Transaction;
      c.sign(signWith);
      return c.toXDR();
    },
  });

  it("signs through the vault only when the wallet is ready", async () => {
    await expect(cavosSigner(wallet("ready", account)).sign(tx())).resolves.toBeDefined();
    await expect(cavosSigner(wallet("needs-device-approval", account)).sign(tx())).rejects.toThrow(/cannot sign/);
  });

  it("rejects a vault that signs with the wrong key", async () => {
    await expect(cavosSigner(wallet("ready", stranger)).sign(tx())).rejects.toThrow(/did not sign/);
  });
});
