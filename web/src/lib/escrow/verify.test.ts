// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Account, Address, Contract, Keypair, nativeToScVal, Networks, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { escrowPhase, releaseNet } from "./types";
import { checkEscrowTx, EscrowTxRejected, MAX_TW_FEE_STROOPS, type Expectation } from "./verify";

/** Unsigned deploy transaction returned by the Trustless Work Testnet API (public addresses only; never signed). */
const DEPLOY_XDR = readFileSync(join(__dirname, "__fixtures__/tw-deploy.xdr.txt"), "utf8").trim();
const G = "GBQWHMBBBURUPMPB7T6MRDYUVUTH5ZBZGY2Y645V3VEGG6EWYJMK3FZA";
const RC = "GAJVVYOTTMMQL6VANTGSUAAXNH6RQD52L6DHGYW4CZAHCTT5WK64B4BQ";
const DEPLOYER = "CDHBR6AFWLSLZGAQSXGYRBUEMZHV4AYHH7EAXVOU5VKOV3P5LSERR37D";
const USDC_SAC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

const deployExp: Extract<Expectation, { action: "deploy" }> = {
  action: "deploy",
  source: G,
  deployer: DEPLOYER,
  amountUnits: 15_000_000n,
  token: USDC_SAC,
  platformFeeBps: 0,
  milestones: 1,
  roles: { approver: G, service_provider: G, platform: G, release_signer: G, dispute_resolver: RC, receiver: RC },
};

describe("checkEscrowTx: real Trustless Work deploy transaction", () => {
  it("accepts it when every term matches what we asked for", () => {
    const c = checkEscrowTx(DEPLOY_XDR, deployExp);
    expect(c.contract).toBe(DEPLOYER);
    expect(c.fn).toBe("tw_new_single_release_escrow");
    expect(c.feeStroops).toBeLessThanOrEqual(MAX_TW_FEE_STROOPS);
  });

  it.each([
    ["amount", { amountUnits: 15_000_001n }, /amount/],
    ["receiver", { roles: { ...deployExp.roles, receiver: G } }, /role receiver/],
    ["dispute resolver", { roles: { ...deployExp.roles, dispute_resolver: G } }, /role dispute_resolver/],
    ["source", { source: RC }, /source/],
    ["deployer contract", { deployer: USDC_SAC }, /expected CBIELT/],
    ["asset", { token: DEPLOYER }, /asset/],
    ["milestones", { milestones: 2 }, /milestone/],
  ])("refuses a different %s", (_n, patch, msg) => {
    expect(() => checkEscrowTx(DEPLOY_XDR, { ...deployExp, ...patch } as Expectation)).toThrow(msg);
  });

  it("refuses an already-signed envelope and other networks", () => {
    const tx = TransactionBuilder.fromXDR(DEPLOY_XDR, Networks.TESTNET);
    tx.sign(Keypair.random());
    expect(() => checkEscrowTx(tx.toXDR(), deployExp)).toThrow(/signatures/);
    expect(() => checkEscrowTx("not-xdr", deployExp)).toThrow(EscrowTxRejected);
  });
});

function call(source: string, contractId: string, fn: string, args: xdr.ScVal[], fee = "200000") {
  return new TransactionBuilder(new Account(source, "1"), { fee, networkPassphrase: Networks.TESTNET })
    .addOperation(new Contract(contractId).call(fn, ...args))
    .setTimeout(60)
    .build()
    .toXDR();
}

const ESCROW = "CACNLRKVKZH4LUCANYEOZH3O4NVUFLVSTBI5VQBGLAR5IUVWVEAPDFHJ";
const ACCOUNT = "CDOEL4JIZ3GX4TEX7WH5RTONYG2VTOQMXWXWE7DTCMBSBWL3VWHWLEBA";
const a = (s: string) => new Address(s).toScVal();

describe("checkEscrowTx: escrow actions", () => {
  it("accepts release_funds by our release signer", () => {
    const x = call(G, ESCROW, "release_funds", [a(G), a(RC)]);
    expect(checkEscrowTx(x, { action: "release", source: G, escrow: ESCROW }).fn).toBe("release_funds");
  });

  it("refuses a different function, contract, role address or an excessive fee", () => {
    expect(() => checkEscrowTx(call(G, ESCROW, "dispute_escrow", [a(G)]), { action: "release", source: G, escrow: ESCROW })).toThrow(/expected release_funds/);
    expect(() => checkEscrowTx(call(G, USDC_SAC, "release_funds", [a(G), a(RC)]), { action: "release", source: G, escrow: ESCROW })).toThrow(/expected CACN/);
    expect(() => checkEscrowTx(call(G, ESCROW, "release_funds", [a(RC), a(RC)]), { action: "release", source: G, escrow: ESCROW })).toThrow(/role address/);
    expect(() => checkEscrowTx(call(G, ESCROW, "release_funds", [a(G), a(RC)], "20000000"), { action: "release", source: G, escrow: ESCROW })).toThrow(/ceiling/);
  });

  it("checks the dispute distribution exactly", () => {
    const dist = (to: string, amt: bigint) =>
      xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: a(to), val: nativeToScVal(amt, { type: "i128" }) })]);
    const exp = { action: "resolve" as const, source: RC, escrow: ESCROW, distributions: { [ACCOUNT]: 20_000_000n } };
    expect(checkEscrowTx(call(RC, ESCROW, "resolve_dispute", [a(RC), a(G), dist(ACCOUNT, 20_000_000n)]), exp).fn).toBe("resolve_dispute");
    expect(() => checkEscrowTx(call(RC, ESCROW, "resolve_dispute", [a(RC), a(G), dist(G, 20_000_000n)]), exp)).toThrow(/distribution/);
    expect(() => checkEscrowTx(call(RC, ESCROW, "resolve_dispute", [a(RC), a(G), dist(ACCOUNT, 19_000_000n)]), exp)).toThrow(/distribution/);
  });

  it("accepts approve_milestone and change_milestone_status naming our address", () => {
    const ap = call(G, ESCROW, "approve_milestone", [nativeToScVal(0, { type: "u32" }), a(G)]);
    expect(checkEscrowTx(ap, { action: "approve", source: G, escrow: ESCROW }).fn).toBe("approve_milestone");
    const st = call(G, ESCROW, "change_milestone_status", [nativeToScVal(0, { type: "u32" }), nativeToScVal("completed"), nativeToScVal("x"), a(G)]);
    expect(checkEscrowTx(st, { action: "status", source: G, escrow: ESCROW }).fn).toBe("change_milestone_status");
    const other = call(G, ESCROW, "approve_milestone", [nativeToScVal(0, { type: "u32" }), a(RC)]);
    expect(() => checkEscrowTx(other, { action: "approve", source: G, escrow: ESCROW })).toThrow(/role address/);
  });
});

describe("escrow phase and amounts", () => {
  it("derives the phase from flags and the on-chain balance only", () => {
    expect(escrowPhase(undefined, 0n, 20n)).toBe("requested");
    expect(escrowPhase({ disputed: false, released: false, resolved: false }, 5n, 20n)).toBe("partially_funded");
    expect(escrowPhase({ disputed: false, released: false, resolved: false }, 20n, 20n)).toBe("funded");
    expect(escrowPhase({ disputed: true, released: false, resolved: false }, 20n, 20n)).toBe("disputed");
    expect(escrowPhase({ disputed: false, released: true, resolved: false }, 0n, 20n)).toBe("released");
    expect(escrowPhase({ disputed: false, released: false, resolved: true }, 0n, 20n)).toBe("resolved");
  });

  it("matches the receiver amount measured on Testnet (2 USDC → 1.994 USDC)", () => {
    expect(releaseNet(20_000_000n, 0n)).toBe(19_940_000n);
  });
});
