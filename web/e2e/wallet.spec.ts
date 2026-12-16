import { expect, test, type Page } from "@playwright/test";
import { Keypair, Networks, TransactionBuilder } from "@stellar/stellar-sdk";
import { shot, VIEWPORTS } from "./helpers";

/**
 * External-wallet session through Stellar Wallets Kit, on the real Testnet.
 *
 * No real browser extension runs here. A TEST DOUBLE of the Varial (Freighter)
 * extension answers the `@stellar/freighter-api` window.postMessage protocol and
 * signs with a Friendbot-funded key held by this test. Everything else is real:
 * the kit's modal and Varial module, the network check, AegisQ's check that the
 * wallet returned the exact transaction, and submission to Testnet with the
 * wallet as fee payer and transaction source.
 */
test.skip(!!process.env.E2E_SKIP_TESTNET, "Testnet journeys disabled");
test.describe.configure({ mode: "serial" });

const SAFE = "GDP32EETVM2INPR3TKXPSPOU3DYXYB6VQ7ZBHDVR564UZ64453PSOGOA";
const CHAIN = 180_000;
const HORIZON = "https://horizon-testnet.stellar.org";

const wallet = Keypair.random();
const signed: string[] = [];
let page: Page;

async function balance(address: string): Promise<number> {
  const r = await fetch(`${HORIZON}/accounts/${address}`);
  const j = (await r.json()) as { balances: { asset_type: string; balance: string }[] };
  return Number(j.balances.find((b) => b.asset_type === "native")!.balance);
}

test.beforeAll(async ({ browser }) => {
  const r = await fetch(`https://friendbot.stellar.org/?addr=${wallet.publicKey()}`);
  expect(r.ok, "Friendbot funding of the test wallet").toBe(true);

  page = await browser.newPage({ viewport: VIEWPORTS.desktop, colorScheme: "dark" });
  await page.exposeFunction("__aegisTestWalletSign", (xdr: string, passphrase: string) => {
    if (passphrase !== Networks.TESTNET) throw new Error("test wallet only signs Testnet transactions");
    const tx = TransactionBuilder.fromXDR(xdr, passphrase);
    tx.sign(wallet);
    signed.push(Buffer.from(tx.hash()).toString("hex"));
    return tx.toXDR();
  });
  await page.addInitScript(
    ({ address, passphrase }) => {
      const w = window as unknown as { __aegisTestWalletSign: (x: string, p: string) => Promise<string> };
      window.addEventListener("message", async (ev) => {
        const d = ev.data as { source?: string; messageId?: number; type?: string; transactionXdr?: string; networkPassphrase?: string };
        if (ev.source !== window || d?.source !== "FREIGHTER_EXTERNAL_MSG_REQUEST") return;
        let body: Record<string, unknown>;
        switch (d.type) {
          case "REQUEST_CONNECTION_STATUS":
            body = { isConnected: true };
            break;
          case "REQUEST_ALLOWED_STATUS":
            body = { isAllowed: true };
            break;
          case "REQUEST_ACCESS":
          case "REQUEST_PUBLIC_KEY":
            body = { publicKey: address };
            break;
          case "REQUEST_NETWORK":
          case "REQUEST_NETWORK_DETAILS":
            body = {
              network: "TESTNET",
              networkPassphrase: passphrase,
              networkDetails: { network: "TESTNET", networkName: "Test Net", networkPassphrase: passphrase, networkUrl: "https://horizon-testnet.stellar.org" },
            };
            break;
          case "SUBMIT_TRANSACTION":
            body = { signedTransaction: await w.__aegisTestWalletSign(d.transactionXdr!, d.networkPassphrase ?? passphrase), signerAddress: address };
            break;
          default:
            body = { apiError: { code: -1, message: `test double does not implement ${d.type}` } };
        }
        window.postMessage({ source: "FREIGHTER_EXTERNAL_MSG_RESPONSE", messagedId: d.messageId, ...body }, window.location.origin);
      });
    },
    { address: wallet.publicKey(), passphrase: Networks.TESTNET },
  );
});

test.afterAll(async () => {
  await page?.close();
});

test("onboard with an external wallet as fee payer", async () => {
  test.setTimeout(8 * 60_000);
  const before = await balance(wallet.publicKey());

  await page.goto("/onboarding");
  await page.getByRole("radio", { name: /I've used crypto wallets before/ }).click();
  await page.getByRole("button", { name: "Continue", exact: true }).click();

  await page.getByRole("radio", { name: /External wallet/ }).click();
  await page.getByRole("button", { name: "Connect wallet" }).click();
  await page.getByText("Varial", { exact: true }).first().click();
  await expect(page.getByText(/Connected: Varial/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/Testnet balance: 10,?000/)).toBeVisible({ timeout: 30_000 });
  await shot(page, "onboarding-session-wallet", false);

  await page.locator("#pa").fill("e2e-testnet-passphrase");
  await page.locator("#pb").fill("e2e-testnet-passphrase");
  await page.getByRole("button", { name: "Create vault" }).click();
  await expect(page.getByText("Vault unlocked")).toBeVisible({ timeout: CHAIN });
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("button", { name: "Continue with Quantum" }).click();
  await page.getByRole("button", { name: "Generate key" }).click();
  await expect(page.getByText("Public-key fingerprint")).toBeVisible({ timeout: CHAIN });
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("radio", { name: /No recovery key/ }).click();
  await page.getByRole("checkbox").click();
  await page.getByRole("button", { name: "Continue", exact: true }).click();

  await page.getByRole("button", { name: "Deploy protected account" }).click();
  await expect(page.getByText(/Verified on-chain: code hash and ML-DSA key match/)).toBeVisible({ timeout: CHAIN });
  expect(signed.length, "wallet signed the deployment envelope").toBe(1);
  await page.getByRole("button", { name: "Continue to funding" }).click();

  await page.locator("#fund").fill("20");
  await page.getByRole("button", { name: "Fund account" }).click();
  await expect(page.getByText("confirmed", { exact: true })).toBeVisible({ timeout: CHAIN });
  expect(signed.length, "wallet signed the funding envelope").toBe(2);
  await page.getByRole("link", { name: "Open dashboard" }).click();
  await expect(page.getByText(/20(\.0+)? XLM/).first()).toBeVisible({ timeout: CHAIN });

  const after = await balance(wallet.publicKey());
  expect(before - after, "wallet paid 20 XLM funding plus fees").toBeGreaterThan(20);
  expect(before - after).toBeLessThan(21);
});

test("ML-DSA payment with the wallet paying the fee", async () => {
  test.setTimeout(5 * 60_000);
  await page.locator("aside").getByRole("link", { name: "Scan & send", exact: true }).click();
  await page.locator("#recipient").fill(SAFE);
  await page.getByLabel("Amount (XLM, up to 7 decimals)").fill("1");
  await page.getByRole("button", { name: "Scan transaction" }).click();
  await expect(page.getByText("Scan result")).toBeVisible({ timeout: CHAIN });
  await page.getByText("I confirmed this new recipient through a channel I trust.").click();
  await page.getByRole("button", { name: /Sign with ML-DSA and send/ }).click();
  // The stepper always lists "Confirmed on ledger"; these controls appear only once the ledger confirmed.
  await expect(page.getByRole("link", { name: "View balance" })).toBeVisible({ timeout: CHAIN });
  await expect(page.getByRole("button", { name: "Add to trusted recipients" })).toBeVisible();
  expect(signed.length, "wallet signed the payment envelope").toBe(3);
  await shot(page, "app-scanner-confirmed-wallet");
});
