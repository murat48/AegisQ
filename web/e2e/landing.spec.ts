import { expect, test } from "@playwright/test";
import { expectHeaderItemsDoNotOverlap, expectNoHorizontalOverflow, shot, VIEWPORTS } from "./helpers";

test.describe("landing", () => {
  for (const [name, size] of Object.entries(VIEWPORTS)) {
    test(`renders without horizontal overflow at ${size.width}px`, async ({ page }) => {
      await page.setViewportSize(size);
      await page.goto("/");
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page.getByText(/testnet/i).first()).toBeVisible();
      await expectNoHorizontalOverflow(page, `/ @${size.width}`);
      await shot(page, `landing-${name}`);
    });
  }

  test("light theme renders", async ({ browser }) => {
    const ctx = await browser.newContext({ colorScheme: "light", viewport: VIEWPORTS.desktop });
    const page = await ctx.newPage();
    await page.addInitScript(() => localStorage.setItem("theme", "light"));
    await page.goto("/");
    await expect(page.locator("html")).toHaveClass(/light/);
    await shot(page, "landing-light", false);
    await ctx.close();
  });

  test("app routes without an account show an honest empty state", async ({ page }) => {
    for (const route of ["/app", "/app/scanner", "/app/wallet", "/app/policies", "/app/approvals", "/app/escrow", "/app/team"]) {
      await page.goto(route);
      await expect(page.locator("main")).toBeVisible();
      await expectNoHorizontalOverflow(page, route);
    }
    await page.setViewportSize(VIEWPORTS.mobile);
    await page.goto("/app");
    await expectNoHorizontalOverflow(page, "/app @375");
    await expectHeaderItemsDoNotOverlap(page, "/app @375 (no account)");
  });

  test("onboarding first step", async ({ page }) => {
    await page.goto("/onboarding");
    await expect(page.getByRole("button", { name: "Continue", exact: true })).toBeDisabled();
    await expect(page.getByRole("radio", { name: /I'm new to blockchain/ })).toBeVisible();
    await shot(page, "onboarding-workspace", false);
  });

  test("onboarding: a locked vault never traps you on a step", async ({ page }) => {
    await page.goto("/onboarding");
    await page.getByRole("radio", { name: /I've used crypto wallets before/ }).click();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    // Before the vault exists, Back is next to Create vault.
    await page.getByRole("radio", { name: /External wallet/ }).click();
    await expect(page.getByRole("button", { name: "Back", exact: true })).toBeVisible();
    await page.locator("#pa").fill("e2e-locked-passphrase");
    await page.locator("#pb").fill("e2e-locked-passphrase");
    await page.getByRole("button", { name: "Create vault" }).click();
    await expect(page.getByText("Vault unlocked")).toBeVisible();
    // A reload locks the vault; the step still offers Back.
    await page.reload();
    await expect(page.getByText(/Unlock it to sign/)).toBeVisible();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(page.getByText(/Step 1 of 8/)).toBeVisible();
  });
});
