import { expect, test } from "@playwright/test";
import { VIEWPORTS } from "./helpers";

/**
 * One browser, one vault, two protected accounts (real Testnet deployments).
 * Regression: finishing onboarding used to reset only the step, so the second
 * run showed the first account as "verified" and never offered a deployment.
 */
test.skip(!!process.env.E2E_SKIP_TESTNET, "Testnet journeys disabled");

const CHAIN = 180_000;

test("personal workspace: create a second protected account in the same browser", async ({ browser }) => {
  test.setTimeout(10 * 60_000);
  const page = await browser.newPage({ viewport: VIEWPORTS.desktop, colorScheme: "dark" });
  const continueBtn = () => page.getByRole("button", { name: "Continue", exact: true });

  async function keyPolicyRecoveryDeploy(): Promise<string> {
    await page.getByRole("button", { name: "Continue with Quantum" }).click();
    await page.getByRole("button", { name: "Generate key" }).click();
    await expect(page.getByText("Public-key fingerprint")).toBeVisible({ timeout: CHAIN });
    await continueBtn().click();
    await continueBtn().click();
    await page.getByRole("radio", { name: /No recovery key/ }).click();
    await page.getByRole("checkbox").click();
    await continueBtn().click();
    await expect(page.getByRole("button", { name: "Deploy protected account" })).toBeVisible();
    await page.getByRole("button", { name: "Deploy protected account" }).click();
    await expect(page.getByText(/Verified on-chain: code hash and ML-DSA key match/)).toBeVisible({ timeout: CHAIN });
    return (await page.locator('code[aria-label^="Address C"]').first().getAttribute("aria-label"))!.replace("Address ", "");
  }

  // First account.
  await page.goto("/onboarding");
  await page.getByRole("radio", { name: /I'm new to blockchain/ }).click();
  await continueBtn().click();
  await page.getByRole("radio", { name: /Local Testnet session/ }).click();
  await page.locator("#pa").fill("e2e-testnet-passphrase");
  await page.locator("#pb").fill("e2e-testnet-passphrase");
  await page.getByRole("button", { name: "Create vault" }).click();
  await expect(page.getByText("Vault unlocked")).toBeVisible({ timeout: CHAIN });
  await expect(continueBtn()).toBeEnabled({ timeout: CHAIN });
  await continueBtn().click();
  const first = await keyPolicyRecoveryDeploy();
  console.log("first account", first);
  await page.getByRole("button", { name: "Continue to funding" }).click();
  await page.getByRole("link", { name: "Skip for now" }).click();
  await expect(page).toHaveURL(/\/app$/);

  // Second account, reached the way a user would: the account menu (client-side, vault stays unlocked).
  await page.getByRole("button", { name: /Personal/ }).first().click();
  await page.getByRole("menuitem", { name: "Add or create account" }).click();
  await expect(page.getByText(/Step 1 of 8/)).toBeVisible();
  await continueBtn().click();
  await expect(page.getByText("Vault unlocked")).toBeVisible();
  await continueBtn().click();
  await expect(page.getByText(/Verified on-chain/)).toHaveCount(0);
  const second = await keyPolicyRecoveryDeploy();
  console.log("second account", second);
  expect(second).not.toBe(first);

  // Both are listed, both with their key in this browser.
  await page.getByRole("button", { name: "Continue to funding" }).click();
  await page.getByRole("link", { name: "Skip for now" }).click();
  await expect(page).toHaveURL(/\/app$/);
  await page.getByRole("button", { name: /Personal/ }).first().click();
  for (const id of [first, second]) {
    const item = page.getByRole("menuitem").filter({ hasText: `${id.slice(0, 4)}…${id.slice(-4)}` });
    await expect(item.first()).toBeVisible();
    await expect(item.first()).not.toContainText("watch-only");
  }
  await page.close();
});
