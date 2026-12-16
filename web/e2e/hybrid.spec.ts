import { expect, test, type CDPSession, type Page } from "@playwright/test";
import { shot, VIEWPORTS } from "./helpers";

/**
 * Hybrid mode on real Stellar Testnet: the account requires a WebAuthn
 * passkey assertion AND an ML-DSA-65 signature for every authorization.
 * The passkey comes from Chromium's CDP virtual authenticator (software, not
 * hardware); the contract verifies it with secp256r1_verify all the same.
 * WebAuthn needs a hostname, so the suite runs on http://localhost.
 */
test.skip(!!process.env.E2E_SKIP_TESTNET, "Testnet journeys disabled");
test.describe.configure({ mode: "serial" });

const SAFE = "GDP32EETVM2INPR3TKXPSPOU3DYXYB6VQ7ZBHDVR564UZ64453PSOGOA";
const CHAIN = 180_000;

let page: Page;
let cdp: CDPSession;
let authenticatorId: string;

test.beforeAll(async ({ browser, browserName }) => {
  test.skip(browserName !== "chromium", "virtual authenticator needs CDP");
  page = await browser.newPage({ viewport: VIEWPORTS.desktop, colorScheme: "dark" });
  cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  ({ authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  }));
});
test.afterAll(async () => {
  await page?.close();
});

async function txHashes(): Promise<string[]> {
  const hrefs = await page.locator('a[href*="/tx/"]').evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href));
  return [...new Set(hrefs.map((h) => h.split("/tx/")[1]))];
}

test("hybrid journey: onboard with passkey, deploy, verify, fund", async () => {
  test.setTimeout(8 * 60_000);
  await page.goto("/onboarding");
  // The experienced path: every session option, no plain-language boxes.
  await page.getByRole("radio", { name: /I've used crypto wallets before/ }).click();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByRole("radio", { name: /External wallet/ })).toBeVisible();
  await expect(page.getByTestId("newcomer-tip")).toHaveCount(0);

  await page.getByRole("radio", { name: /Local Testnet session/ }).click();
  await page.locator("#pa").fill("e2e-hybrid-passphrase");
  await page.locator("#pb").fill("e2e-hybrid-passphrase");
  await page.getByRole("button", { name: "Create vault" }).click();
  await expect(page.getByText("Vault unlocked")).toBeVisible({ timeout: CHAIN });
  await expect(page.getByRole("button", { name: "Continue", exact: true })).toBeEnabled({ timeout: CHAIN });
  await page.getByRole("button", { name: "Continue", exact: true }).click();

  await page.getByRole("radio", { name: /^Hybrid/ }).click();
  await shot(page, "onboarding-security-mode-hybrid", false);
  await page.getByRole("button", { name: "Continue with Hybrid" }).click();

  await page.getByRole("button", { name: "Generate key" }).click();
  await expect(page.getByText("Public-key fingerprint")).toBeVisible({ timeout: CHAIN });
  await expect(page.getByRole("button", { name: "Continue", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Create passkey" }).click();
  await expect(page.getByText(/Passkey created for localhost/)).toBeVisible({ timeout: 30_000 });
  const { credentials } = await cdp.send("WebAuthn.getCredentials", { authenticatorId });
  expect(credentials).toHaveLength(1);
  await shot(page, "onboarding-passkey", false);
  await page.getByRole("button", { name: "Continue", exact: true }).click();

  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("radio", { name: /No recovery key/ }).click();
  await page.getByRole("checkbox").click();
  await page.getByRole("button", { name: "Continue", exact: true }).click();

  await page.getByRole("button", { name: "Deploy protected account" }).click();
  await expect(page.getByText(/Verified on-chain: code hash and ML-DSA key match, passkey registered/)).toBeVisible({ timeout: CHAIN });
  console.log("hybrid deploy txs", await txHashes());
  await shot(page, "onboarding-deployed-hybrid", false);
  await page.getByRole("button", { name: "Continue to funding" }).click();

  await page.locator("#fund").fill("50");
  await page.getByRole("button", { name: "Fund account" }).click();
  await expect(page.getByText("confirmed", { exact: true })).toBeVisible({ timeout: CHAIN });
  await page.getByRole("link", { name: "Open dashboard" }).click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByText("Hybrid · Passkey AND ML-DSA").first()).toBeVisible({ timeout: CHAIN });
});

test("hybrid journey: payment needs passkey AND ML-DSA, verified on-chain", async () => {
  test.setTimeout(5 * 60_000);
  const before = (await cdp.send("WebAuthn.getCredentials", { authenticatorId })).credentials[0].signCount;
  await page.locator("aside").getByRole("link", { name: "Scan & send", exact: true }).click();
  await page.locator("#recipient").fill(SAFE);
  await page.getByLabel("Amount (XLM, up to 7 decimals)").fill("5");
  await page.getByRole("button", { name: "Scan transaction" }).click();
  await expect(page.getByText("Scan result")).toBeVisible({ timeout: CHAIN });
  await page.getByText("I confirmed this new recipient through a channel I trust.").click();
  await page.getByRole("button", { name: /Sign with ML-DSA and send/ }).click();
  await expect(page.getByRole("link", { name: "View balance" })).toBeVisible({ timeout: CHAIN });
  const after = (await cdp.send("WebAuthn.getCredentials", { authenticatorId })).credentials[0].signCount;
  expect(after).toBeGreaterThan(before);
  const size = await page.getByText("Envelope size").locator("xpath=following-sibling::dd[1]").innerText();
  console.log("hybrid payment txs", await txHashes(), "envelope", size);
  await shot(page, "app-scanner-confirmed-hybrid");
});

test("hybrid journey: without the passkey the account refuses to authorize", async () => {
  test.setTimeout(6 * 60_000);
  await cdp.send("WebAuthn.removeVirtualAuthenticator", { authenticatorId });
  await page.getByRole("button", { name: "Edit and rescan" }).click();
  await page.getByLabel("Amount (XLM, up to 7 decimals)").fill("1");
  await page.getByRole("button", { name: "Scan transaction" }).click();
  await expect(page.getByText("Scan result")).toBeVisible({ timeout: CHAIN });
  const box = page.getByText("I confirmed this new recipient through a channel I trust.");
  if (await box.isVisible()) await box.click();
  await page.getByRole("button", { name: /Sign with ML-DSA and send/ }).click();
  // No authenticator holds the credential: WebAuthn fails, nothing is submitted.
  await expect(page.getByRole("link", { name: "View balance" })).toHaveCount(0);
  await expect(page.getByText(/Passkey signature failed, nothing was submitted/).first()).toBeVisible({ timeout: 180_000 });
  await shot(page, "app-scanner-hybrid-no-passkey");
});
