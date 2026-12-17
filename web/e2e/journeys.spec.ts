import { expect, test, type Page } from "@playwright/test";
import { expectHeaderItemsDoNotOverlap, expectNoHorizontalOverflow, shot, VIEWPORTS } from "./helpers";

/**
 * Real Stellar Testnet journeys (FRONTEND.md "Personal journey" and "Fraud journey").
 * Creates a fresh vault, Friendbot-funded keys and a new protected-account deployment.
 * Skip with E2E_SKIP_TESTNET=1.
 *
 * The vault key lives in memory only, so after onboarding every navigation is
 * client-side (sidebar links); a full reload would lock the vault.
 */
test.skip(!!process.env.E2E_SKIP_TESTNET, "Testnet journeys disabled");
test.describe.configure({ mode: "serial" });

const SAFE = "GDP32EETVM2INPR3TKXPSPOU3DYXYB6VQ7ZBHDVR564UZ64453PSOGOA";
const MALICIOUS = "GBC6PVU7ZXFCFFNDDG3A57XIFI6ON7POQXUY62522OUW4JYTV4CDXXTD";
const CHAIN = 180_000;

let page: Page;
/** Set by the onboarding journey: the account's offline recovery seed (2-minute timelock) and address. */
let recoverySeed = "";
let accountId = "";

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage({ viewport: VIEWPORTS.desktop, colorScheme: "dark" });
});
test.afterAll(async () => {
  await page.close();
});

async function nav(label: string) {
  await page.locator("aside").getByRole("link", { name: label, exact: true }).click();
}

/** Next.js keeps the route's state, so the previous scan may still be shown: wait for either view, then return to the form. */
async function openScannerForm() {
  await nav("Scan & send");
  const rescan = page.getByRole("button", { name: "Edit and rescan" });
  await expect(page.locator("#recipient").or(rescan)).toBeVisible({ timeout: 30_000 });
  if (await rescan.isVisible()) await rescan.click();
  await expect(page.locator("#recipient")).toBeVisible();
}

test("personal journey: onboard, deploy, verify, fund", async () => {
  test.setTimeout(8 * 60_000);
  await page.goto("/onboarding");
  // The newcomer path: the question gates step 1, then plain-language help and no wallet jargon up front.
  await expect(page.getByRole("button", { name: "Continue", exact: true })).toBeDisabled();
  await page.getByRole("radio", { name: /I'm new to blockchain/ }).click();
  await shot(page, "onboarding-experience", false);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByTestId("newcomer-tip")).toBeVisible();
  await expect(page.getByRole("radio", { name: /External wallet/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /I already have a Stellar wallet/ })).toBeVisible();

  await page.getByRole("radio", { name: /Local Testnet session/ }).click();
  await page.locator("#pa").fill("e2e-testnet-passphrase");
  await page.locator("#pb").fill("e2e-testnet-passphrase");
  await page.getByRole("button", { name: "Create vault" }).click();
  await expect(page.getByText("Vault unlocked")).toBeVisible({ timeout: CHAIN });
  await expect(page.getByRole("button", { name: "Continue", exact: true })).toBeEnabled({ timeout: CHAIN });
  await shot(page, "onboarding-session", false);
  await page.getByRole("button", { name: "Continue", exact: true }).click();

  // Newcomers get the four-step quick flow; this journey needs the 2-minute timelock, so it customizes.
  await expect(page.getByText(/Step 3 of 4: Create account/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Create my keys" })).toBeVisible();
  await page.getByText("What do these settings mean?").click();
  await expect(page.getByTestId("quick-explain")).toContainText("post-quantum");
  await shot(page, "onboarding-quick", false);
  // Customizing is not a one-way door: a newcomer can return to the quick setup.
  await page.getByRole("button", { name: "Customize settings" }).click();
  await expect(page.getByText(/Step 3 of 8: Security mode/)).toBeVisible();
  await page.getByRole("button", { name: "Back to the quick setup" }).click();
  await expect(page.getByText(/Step 3 of 4: Create account/)).toBeVisible();
  await page.getByRole("button", { name: "Customize settings" }).click();
  await expect(page.getByText(/Step 3 of 8: Security mode/)).toBeVisible();
  await shot(page, "onboarding-security-mode", false);
  await page.getByRole("button", { name: "Continue with Quantum" }).click();

  await page.getByRole("button", { name: "Generate key" }).click();
  await expect(page.getByText("Public-key fingerprint")).toBeVisible({ timeout: CHAIN });
  await shot(page, "onboarding-mldsa-key", false);
  await page.getByRole("button", { name: "Continue", exact: true }).click();

  await shot(page, "onboarding-policy", false);
  await page.getByRole("button", { name: "Continue", exact: true }).click();

  // Recovery key (code v5): 2-minute Testnet timelock so the recovery journey can finish.
  await expect(page.getByRole("button", { name: "Continue", exact: true })).toBeDisabled();
  await page.getByRole("radio", { name: /2 minutes/ }).click();
  await page.getByRole("button", { name: "Generate recovery key" }).click();
  await expect(page.getByTestId("recovery-seed")).toHaveText(/^[0-9a-f]{64}$/, { timeout: CHAIN });
  recoverySeed = (await page.getByTestId("recovery-seed").innerText()).trim();
  await page.getByRole("checkbox", { name: /I stored the recovery key offline/ }).click();
  await page.getByRole("checkbox", { name: /I understand/ }).click();
  await shot(page, "onboarding-recovery-key", false);
  await page.getByRole("button", { name: "Continue", exact: true }).click();

  await expect(page.getByText(/timelock 2 minutes/)).toBeVisible();
  await page.getByRole("button", { name: "Deploy protected account" }).click();
  await expect(page.getByText(/Verified on-chain: code hash and ML-DSA key match/)).toBeVisible({ timeout: CHAIN });
  await expect(page.getByText(/recovery key set/)).toBeVisible();
  accountId = (await page.locator('code[aria-label^="Address C"]').first().getAttribute("aria-label"))!.replace("Address ", "");
  console.log("account", accountId);
  await shot(page, "onboarding-deployed", false);
  await page.getByRole("button", { name: "Continue to funding" }).click();

  await page.locator("#fund").fill("100");
  await page.getByRole("button", { name: "Fund account" }).click();
  await expect(page.getByText("confirmed", { exact: true })).toBeVisible({ timeout: CHAIN });
  await page.getByRole("link", { name: "Open dashboard" }).click();

  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByText(/100(\.0+)? XLM/).first()).toBeVisible({ timeout: CHAIN });
  await shot(page, "app-dashboard");
});

test("wallet: the unprotected fee key gets a USDC trustline, swaps XLM → USDC and moves USDC into the protected account", async () => {
  test.setTimeout(6 * 60_000);
  await nav("Wallet");
  await expect(page.getByText(/· no USDC trustline/).first()).toBeVisible({ timeout: CHAIN });
  await page.getByRole("button", { name: "Add USDC trustline" }).click();
  await expect(page.getByRole("button", { name: "USDC trustline added" })).toBeVisible({ timeout: CHAIN });
  await expect(page.getByText(/XLM · 0 USDC/).first()).toBeVisible({ timeout: CHAIN });

  // Swap 5 XLM → USDC on the Testnet DEX into the fee key itself.
  await page.locator("#fp-swap").fill("5");
  await expect(page.getByTestId("fp-swap-quote")).toContainText(/About [\d.,]+ USDC/, { timeout: CHAIN });
  await page.getByRole("button", { name: "Swap", exact: true }).click();
  await expect(page.getByText(/^Received [\d.,]+ USDC/)).toBeVisible({ timeout: CHAIN });
  console.log("fee key swap", await page.getByText(/^Received [\d.,]+ USDC/).innerText());

  // Move form: more USDC than held is refused before signing; 0.1 USDC moves into the protected account.
  await page.locator("#fund-amt-asset").selectOption("USDC");
  await page.locator("#fund-amt").fill("100000");
  await expect(page.getByText(/More than available \([\d.,]+ USDC\)/)).toBeVisible({ timeout: CHAIN });
  await expect(page.getByRole("button", { name: "Move USDC" })).toBeDisabled();
  await page.locator("#fund-amt").fill("0.1");
  await page.getByRole("button", { name: "Move USDC" }).click();
  await expect(page.getByText("Moved ·")).toBeVisible({ timeout: CHAIN });
  await expect(page.getByTestId("usdc-balance").filter({ visible: true })).toContainText("0.1 USDC", { timeout: CHAIN });
  console.log("usdc move", await page.getByText("Moved ·").locator("a").getAttribute("href"));
  // XLM still moves (1 XLM into the protected account).
  await page.locator("#fund-amt-asset").selectOption("XLM");
  await page.locator("#fund-amt").fill("1");
  await page.getByRole("button", { name: "Move XLM" }).click();
  await expect(page.getByText("Moved ·")).toBeVisible({ timeout: CHAIN });
});

test("personal journey: scan and send to an ordinary recipient", async () => {
  test.setTimeout(5 * 60_000);
  await nav("Scan & send");
  await page.locator("#recipient").fill(SAFE);
  await page.getByLabel("Amount (XLM, up to 7 decimals)").filter({ visible: true }).fill("5");
  await page.getByRole("button", { name: "Scan transaction" }).click();
  await expect(page.getByText("Scan result")).toBeVisible({ timeout: CHAIN });
  await page.getByText("I confirmed this new recipient through a channel I trust.").click();
  await shot(page, "app-scanner-review");
  await page.getByRole("button", { name: /Sign with ML-DSA and send/ }).click();
  // The stepper always lists "Confirmed on ledger"; these controls appear only once the ledger confirmed.
  await expect(page.getByRole("link", { name: "View balance" })).toBeVisible({ timeout: CHAIN });
  await expect(page.getByRole("button", { name: "Add to trusted recipients" })).toBeVisible();
  await shot(page, "app-scanner-confirmed");
});

test("fraud journey: valid ML-DSA signature cannot override the scam block", async () => {
  test.setTimeout(5 * 60_000);
  await page.getByRole("button", { name: "Edit and rescan" }).click();
  await page.locator("#recipient").fill(MALICIOUS);
  await page.getByRole("button", { name: "Scan transaction" }).click();
  await expect(page.getByText(/Blocked by on-chain policy: RecipientBlocked \(#4\)/)).toBeVisible({ timeout: CHAIN });
  await expect(page.getByRole("button", { name: /Sign with ML-DSA and send/ })).toHaveCount(0);
  await shot(page, "app-scanner-blocked");

  await page.getByRole("button", { name: "Record on-chain rejection" }).click();
  await expect(page.getByText("Recorded on-chain rejection")).toBeVisible({ timeout: CHAIN });
  await expect(page.getByText(/#4 RecipientBlocked/).first()).toBeVisible();
  await shot(page, "app-scanner-onchain-rejection");
});

test("approval journey: 2-of-2 distinct approvals, then ML-DSA execution of 20 XLM", async () => {
  test.setTimeout(8 * 60_000);
  // Approver identities: the local fee key and a new Testnet approver key.
  await nav("Approvals");
  await page.getByRole("button", { name: "Create Testnet approver key" }).click();
  await expect(page.locator("#act-as option")).toHaveCount(2, { timeout: CHAIN });
  const [feeKey, approverKey] = await page.locator("#act-as option").evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));

  // Policy v2: approvals above 10 XLM need both (the account holds 95 XLM).
  await nav("Policies");
  await page.locator("#max-per-tx").fill("10");
  await page.locator("#approvers").fill(`${feeKey}\n${approverKey}`);
  await page.locator("#threshold").fill("2");
  await page.getByRole("button", { name: "Review and publish" }).click();
  await page.getByRole("button", { name: "Sign and publish" }).click();
  await expect(page.getByText("Policy published on-chain")).toBeVisible({ timeout: CHAIN });

  // Over-threshold payment: direct transfer refused, request created with ML-DSA.
  await openScannerForm();
  await page.locator("#recipient").fill(SAFE);
  await page.getByLabel("Amount (XLM, up to 7 decimals)").filter({ visible: true }).fill("20");
  await page.getByRole("button", { name: "Scan transaction" }).click();
  await expect(page.getByText(/Blocked by on-chain policy: ApprovalRequired \(#5\)/)).toBeVisible({ timeout: CHAIN });
  await expect(page.getByRole("button", { name: /Sign with ML-DSA and send/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Request approval (sign with ML-DSA)" }).click();
  await expect(page.getByText("Approval request created")).toBeVisible({ timeout: CHAIN });
  await shot(page, "app-scanner-approval-requested");

  await page.getByRole("link", { name: "Open approval center" }).click();
  const card = page.locator("[data-request-id]").first();
  await expect(card.getByText("verified locally")).toBeVisible({ timeout: CHAIN });
  await expect(card.getByText("Awaiting approvals")).toBeVisible();
  await expect(card.getByRole("button", { name: "Execute with ML-DSA" })).toBeDisabled();

  await page.locator("#act-as").selectOption(feeKey);
  await card.getByRole("button", { name: /^Approve as/ }).click();
  await expect(card.getByText("1 of 2 required")).toBeVisible({ timeout: CHAIN });
  // The same identity cannot approve twice.
  await expect(card.getByRole("button", { name: /^Approve as/ })).toBeDisabled();
  await expect(card.getByText(/already approved this request/)).toBeVisible();

  // Second approval from the approver inbox: found on-chain from the req_new event, no contract ID entered.
  const inbox = page.getByTestId("approver-inbox");
  const found = inbox.getByTestId("inbox-item").filter({ has: page.getByRole("button", { name: /^Approve as Testnet approver/ }) });
  await expect(found).toHaveCount(1, { timeout: CHAIN });
  const [acct, reqId] = await Promise.all([found.getAttribute("data-account"), found.getAttribute("data-request")]);
  const item = inbox.locator(`[data-testid="inbox-item"][data-account="${acct}"][data-request="${reqId}"]`);
  // The inbox polls every 30 s, so it can still show the state before the first approval.
  await expect(item).toContainText("1 of 2 approvals", { timeout: CHAIN });
  await expect(item).toContainText("Approved by");
  await item.getByRole("button", { name: /^Approve as Testnet approver/ }).click();
  await expect(item.getByText("Approved:")).toBeVisible({ timeout: CHAIN });
  await expect(card.getByText("2 of 2 required")).toBeVisible({ timeout: CHAIN });
  // Listed for both approvers now, with nothing left to approve.
  await expect(item.getByRole("button", { name: /^Approve as/ })).toHaveCount(0, { timeout: CHAIN });
  void approverKey;
  await expect(card.getByText("Ready to execute")).toBeVisible();
  await shot(page, "app-approvals-ready");

  await card.getByRole("button", { name: "Execute with ML-DSA" }).click();
  await expect(card.getByText("Executed", { exact: true })).toBeVisible({ timeout: CHAIN });
  await expect(card.getByText("Executed by the owner (ML-DSA); funds moved")).toBeVisible();
  await shot(page, "app-approvals-executed");
});

test("Demo D: Reflector USD limit, enforced on-chain with the live Testnet price", async () => {
  test.setTimeout(6 * 60_000);
  // Policy v3: $1 per direct payment, valued with Reflector's XLM/USD feed inside __check_auth.
  // (The README's Demo D uses $500; $1 keeps the Testnet account small. Same code path.)
  await nav("Policies");
  await page.locator("#usd-limit").fill("1");
  await page.locator("#usd-age").fill("900");
  await expect(page.getByText(/Latest price \$0?\.\d+ per XLM/)).toBeVisible({ timeout: CHAIN });
  await page.getByRole("button", { name: "Review and publish" }).click();
  await page.getByRole("button", { name: "Sign and publish" }).click();
  await expect(page.getByText("Policy published on-chain")).toBeVisible({ timeout: CHAIN });
  console.log("demo D policy txs", await page.locator('a[href*="/tx/"]').evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href)));

  // 9.9 XLM is below the 10 XLM threshold but above $1 while XLM > $0.101.
  await openScannerForm();
  await page.locator("#recipient").fill(SAFE);
  await page.getByLabel("Amount (XLM, up to 7 decimals)").filter({ visible: true }).fill("9.9");
  await page.getByRole("button", { name: "Scan transaction" }).click();
  await expect(page.getByText(/Blocked by on-chain policy: ApprovalRequired \(#5\)/)).toBeVisible({ timeout: CHAIN });
  await expect(page.getByText(/computed on-chain by the account/)).toBeVisible();
  await expect(page.getByText("above: approval required (#5)")).toBeVisible();
  await expect(page.getByRole("button", { name: /Sign with ML-DSA and send/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Request approval (sign with ML-DSA)" })).toBeVisible();
  console.log("demo D quote", await page.getByText(/computed on-chain by the account/).innerText());
  await shot(page, "app-scanner-usd-limit");

  // 2 XLM stays below $1 while XLM < $0.5: signed and sent, the contract re-reads the price.
  await page.getByRole("button", { name: "Edit and rescan" }).click();
  await page.getByLabel("Amount (XLM, up to 7 decimals)").filter({ visible: true }).fill("2");
  await page.getByRole("button", { name: "Scan transaction" }).click();
  await expect(page.getByText("within the limit")).toBeVisible({ timeout: CHAIN });
  const ack = page.getByText("I confirmed this new recipient through a channel I trust.");
  if (await ack.isVisible()) await ack.click();
  await page.getByRole("button", { name: /Sign with ML-DSA and send/ }).click();
  await expect(page.getByRole("link", { name: "View balance" })).toBeVisible({ timeout: CHAIN });
  console.log("demo D payment txs", await page.locator('a[href*="/tx/"]').evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href)));
});

/** Creates an escrow from the form and returns its card. Handles the MEDIUM/UNKNOWN-risk acknowledgement for a brand-new receiver. */
async function createEscrow(title: string, amount: string) {
  await page.getByRole("button", { name: "Create Testnet receiver" }).click();
  await expect(page.locator("#escrow-receiver")).toHaveValue(/^G[A-Z2-7]{55}$/, { timeout: CHAIN });
  await page.locator("#escrow-title").fill(title);
  await page.locator("#escrow-amount").fill(amount);
  const submit = page.getByRole("button", { name: "Check receiver and create escrow" });
  await submit.click();
  const card = page.getByTestId("escrow-card").filter({ hasText: title });
  const ack = page.getByText(/Receiver risk is (MEDIUM|UNKNOWN)\./);
  await expect(card.or(ack)).toBeVisible({ timeout: CHAIN });
  if (await ack.isVisible()) {
    await ack.click();
    await submit.click();
  }
  await expect(card.getByTestId("escrow-phase")).toHaveText("Requested (not funded)", { timeout: CHAIN });
  return card;
}

test("Trustless Work: escrow funded by ML-DSA under policy, released; over-limit funding refused; dispute refunded", async () => {
  test.setTimeout(15 * 60_000);
  // Policy: allow USDC (the $1 USD limit from Demo D stays and now also prices USDC through Reflector).
  await nav("Policies");
  await page.locator("#allow-usdc").check();
  await page.getByRole("button", { name: "Review and publish" }).click();
  await page.getByRole("button", { name: "Sign and publish" }).click();
  await expect(page.getByText("Policy published on-chain")).toBeVisible({ timeout: CHAIN });

  await nav("Protected payments");
  await expect(page.getByText("Trustless Work API key configured on the server")).toBeVisible();
  await expect(page.getByText("Policy allows USDC: yes")).toBeAttached({ timeout: CHAIN });
  await page.locator("#topup-xlm").fill("20");
  await page.getByRole("button", { name: "Swap and deposit" }).click();
  await expect(page.getByText(/^Deposited [\d.,]+ USDC/)).toBeVisible({ timeout: CHAIN });
  console.log("escrow top-up", await page.getByText(/^Deposited [\d.,]+ USDC/).innerText());

  // 1. Release path: 0.5 USDC (≈ $0.50, under the $1 limit).
  const a = await createEscrow("E2E release", "0.5");
  await a.getByRole("button", { name: /^Fund 0\.5 USDC with ML-DSA$/ }).click();
  await expect(a.getByTestId("escrow-phase")).toHaveText("Funded", { timeout: CHAIN });
  await expect(a.getByTestId("escrow-balance")).toHaveText("0.5 USDC");
  await a.getByRole("button", { name: "Mark milestone delivered" }).click();
  await expect(a.getByTestId("escrow-milestone")).toContainText("completed", { timeout: CHAIN });
  await a.getByRole("button", { name: "Approve milestone" }).click();
  await expect(a.getByTestId("escrow-milestone")).toContainText("approved", { timeout: CHAIN });
  await a.getByRole("button", { name: /^Release 0\.4985 USDC to receiver$/ }).click();
  await expect(a.getByTestId("escrow-phase")).toHaveText("Released", { timeout: CHAIN });
  await expect(a.getByTestId("escrow-balance")).toHaveText("0 USDC");
  await shot(page, "app-escrow-released");
  console.log("escrow A", await a.locator('a[href*="/contract/"], a[href*="/tx/"]').evaluateAll((as) => as.map((x) => (x as HTMLAnchorElement).href)));

  // 2. Over the USD limit: the protected account refuses to fund (ApprovalRequired #5) — AegisQ policy still governs funding.
  const b = await createEscrow("E2E over limit", "2");
  await b.getByRole("button", { name: /^Fund 2 USDC with ML-DSA$/ }).click();
  await expect(b.getByRole("alert")).toContainText("ApprovalRequired (#5)", { timeout: CHAIN });
  await expect(b.getByTestId("escrow-phase")).toHaveText("Requested (not funded)");
  console.log("escrow B", await b.getByRole("alert").innerText());

  // 3. Dispute path: fund 0.5, dispute (approver), resolver (guardian key) refunds the protected account.
  const c = await createEscrow("E2E dispute", "0.5");
  await c.getByRole("button", { name: /^Fund 0\.5 USDC with ML-DSA$/ }).click();
  await expect(c.getByTestId("escrow-phase")).toHaveText("Funded", { timeout: CHAIN });
  await c.getByRole("button", { name: "Open dispute" }).click();
  await expect(c.getByTestId("escrow-phase")).toHaveText("Disputed", { timeout: CHAIN });
  await c.getByRole("button", { name: "Resolve: refund to protected account" }).click();
  await expect(c.getByTestId("escrow-phase")).toHaveText("Resolved by dispute resolver", { timeout: CHAIN });
  await expect(c.getByTestId("escrow-balance")).toHaveText("0 USDC");
  await shot(page, "app-escrow");
  console.log("escrow C", await c.locator('a[href*="/contract/"], a[href*="/tx/"]').evaluateAll((as) => as.map((x) => (x as HTMLAnchorElement).href)));
});

test("USDC payment from Scan & send: trustline check, then ML-DSA transfer of 0.3 USDC", async () => {
  test.setTimeout(6 * 60_000);
  // A receiver with a USDC trustline (the Trustless Work page's Testnet helper).
  await nav("Protected payments");
  await page.getByRole("button", { name: "Create Testnet receiver" }).click();
  await expect(page.locator("#escrow-receiver")).toHaveValue(/^G[A-Z2-7]{55}$/, { timeout: CHAIN });
  const receiver = await page.locator("#escrow-receiver").inputValue();

  // The demo recipient has no USDC trustline: the scanner says so and the simulation fails.
  await openScannerForm();
  await page.getByLabel("Asset", { exact: true }).filter({ visible: true }).selectOption({ label: "USDC (Circle Testnet)" });
  await page.locator("#recipient").fill(SAFE);
  await page.getByLabel("Amount (USDC, up to 7 decimals)").filter({ visible: true }).fill("0.3");
  await page.getByRole("button", { name: "Scan transaction" }).click();
  await expect(page.getByText("Recipient has no USDC trustline")).toBeVisible({ timeout: CHAIN });

  // Receiver with a trustline: 0.3 USDC (under the $1 limit, priced through Reflector's USDC feed) is signed and sent.
  await page.getByRole("button", { name: "Edit and rescan" }).click();
  await page.locator("#recipient").fill(receiver);
  await page.getByRole("button", { name: "Scan transaction" }).click();
  await expect(page.getByText("Token transfer simulates successfully")).toBeVisible({ timeout: CHAIN });
  await expect(page.getByText("USDC price")).toBeVisible();
  const ack = page.getByText("I confirmed this new recipient through a channel I trust.");
  if (await ack.isVisible()) await ack.click();
  await page.getByRole("button", { name: "Sign with ML-DSA and send 0.3 USDC" }).click();
  await expect(page.getByRole("link", { name: "View balance" })).toBeVisible({ timeout: CHAIN });
  console.log("usdc payment txs", await page.locator('a[href*="/tx/"]').evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href)));
  // The wallet shows the USDC balance next to XLM (left after escrow funding and this payment).
  await page.getByRole("link", { name: "View balance" }).click();
  await expect(page.getByTestId("usdc-balance").filter({ visible: true })).toContainText(/[\d.,]+ USDC/, { timeout: CHAIN });
  console.log("usdc balance", await page.getByTestId("usdc-balance").filter({ visible: true }).innerText());
});

test("ZK private approval: 2-of-3 anonymous group via a role gate, nullifier reuse refused, then ML-DSA execution", async () => {
  test.setTimeout(12 * 60_000);
  // Three member credentials in this browser (Testnet demo), one group gate needing 2 of them.
  await nav("Approvals");
  const panel = page.getByTestId("private-group-panel");
  for (let i = 1; i <= 3; i++) {
    await panel.getByRole("button", { name: "Create member credential" }).click();
    await expect(panel.getByTestId("zk-commitment")).toHaveCount(i, { timeout: CHAIN });
  }
  await panel.getByRole("button", { name: "Use these as members" }).click();
  await panel.locator("#zk-threshold").fill("2");
  await expect(panel.getByText(/^Root [0-9a-f]{64}$/)).toBeVisible();
  await panel.getByRole("button", { name: "Deploy role gate" }).click();
  await expect(panel.getByText("✓ Runs the reviewed role-gate wasm")).toBeVisible({ timeout: CHAIN });
  await expect(panel.getByText("✓ On-chain root matches the member list")).toBeVisible();
  await panel.getByRole("button", { name: /^Add gate to policy v\d+ \(ML-DSA\)$/ }).click();
  await expect(panel.getByText(/✓ Listed as an approver in policy v\d+/)).toBeVisible({ timeout: CHAIN });
  console.log("zk gate", await panel.locator('a[href*="/contract/"], a[href*="/tx/"]').evaluateAll((as) => as.map((x) => (x as HTMLAnchorElement).href)));

  // 12 XLM is above the 10 XLM per-transaction limit (whatever the XLM price): request approval with ML-DSA.
  await openScannerForm();
  await page.getByLabel("Asset", { exact: true }).filter({ visible: true }).selectOption({ label: "XLM (native)" });
  await page.locator("#recipient").fill(SAFE);
  await page.getByLabel("Amount (XLM, up to 7 decimals)").filter({ visible: true }).fill("12");
  await page.getByRole("button", { name: "Scan transaction" }).click();
  await expect(page.getByText(/Blocked by on-chain policy: ApprovalRequired \(#5\)/)).toBeVisible({ timeout: CHAIN });
  await page.getByRole("button", { name: "Request approval (sign with ML-DSA)" }).click();
  await expect(page.getByText("Approval request created")).toBeVisible({ timeout: CHAIN });
  await page.getByRole("link", { name: "Open approval center" }).click();

  const card = page.locator("[data-request-id]").first();
  await expect(card.getByText("verified locally")).toBeVisible({ timeout: CHAIN });
  const priv = card.getByTestId("private-approve");
  await expect(priv.getByTestId("gate-count")).toHaveText("0", { timeout: CHAIN });

  // Member 1 proves in the browser; the gate verifies on-chain and counts 1 of 2 (no account approval yet).
  await priv.getByRole("button", { name: "Approve privately (Member credential 1)" }).click();
  // Default: submitted from a one-time Friendbot key, not the session fee payer.
  await expect(priv.getByRole("checkbox", { name: "Submit from a one-time key" })).toBeChecked();
  await expect(priv.getByText(/Proof generated in [\d.]+ s and verified locally/)).toBeVisible({ timeout: CHAIN });
  await expect(priv.getByText(/submitted by a one-time key G/)).toBeVisible();
  const submitter1 = (await priv.getByText(/submitted by a one-time key/).innerText()).match(/one-time key (\S+)$/)![1];
  await expect(priv.getByTestId("gate-count")).toHaveText("1", { timeout: CHAIN });
  await expect(card.getByText("0 of 2 required")).toBeVisible();
  console.log("zk member 1", await priv.getByText(/Proof generated/).innerText(), await priv.locator('a[href*="/tx/"]').evaluateAll((as) => as.map((x) => (x as HTMLAnchorElement).href)));

  // The same member again: same nullifier, refused by the gate.
  await priv.getByRole("button", { name: "Approve privately (Member credential 1)" }).click();
  await expect(priv.getByRole("alert")).toContainText("NullifierUsed", { timeout: CHAIN });
  await expect(priv.getByTestId("gate-count")).toHaveText("1");

  // Member 2: the gate reaches 2 of 2 and approves on the account as one approver.
  await priv.getByRole("button", { name: "Approve privately (Member credential 2)" }).click();
  await expect(priv.getByTestId("gate-count")).toHaveText("2", { timeout: CHAIN });
  await expect(card.getByText("1 of 2 required")).toBeVisible({ timeout: CHAIN });
  // Each proof has its own submitter, so the two approvals share no fee-payer account.
  const submitter2 = (await priv.getByText(/submitted by a one-time key/).innerText()).match(/one-time key (\S+)$/)![1];
  expect(submitter2).not.toBe(submitter1);
  console.log("zk submitters", submitter1, submitter2);
  console.log("zk member 2", await priv.locator('a[href*="/tx/"]').evaluateAll((as) => as.map((x) => (x as HTMLAnchorElement).href)));
  await shot(page, "app-approvals-private");

  // A public approver completes the policy threshold; the owner executes with ML-DSA.
  const feeKey = await page.locator("#act-as option").first().getAttribute("value");
  await page.locator("#act-as").selectOption(feeKey!);
  await card.getByRole("button", { name: /^Approve as/ }).click();
  await expect(card.getByText("2 of 2 required")).toBeVisible({ timeout: CHAIN });
  await card.getByRole("button", { name: "Execute with ML-DSA" }).click();
  await expect(card.getByText("Executed", { exact: true })).toBeVisible({ timeout: CHAIN });
  console.log("zk execute", await card.locator('a[href*="/tx/"]').evaluateAll((as) => as.map((x) => (x as HTMLAnchorElement).href)));
});

test("every app page renders with data and without horizontal overflow", async () => {
  test.setTimeout(5 * 60_000);
  const pages: [string, string][] = [
    ["Dashboard", "dashboard"],
    ["Wallet", "wallet"],
    ["Policies", "policies"],
    ["Approvals", "approvals"],
    ["Security center", "security"],
    ["Account security", "account-security"],
    ["Protected payments", "escrow"],
    ["Team", "team"],
    ["Activity", "activity"],
    ["Settings", "settings"],
  ];
  for (const [label, slug] of pages) {
    await page.setViewportSize(VIEWPORTS.desktop);
    await nav(label);
    await expect(page.locator("main h1").first()).toBeVisible();
    await page.waitForLoadState("networkidle").catch(() => {});
    await expectNoHorizontalOverflow(page, `${slug} @1440`);
    await shot(page, `app-${slug}`);
    for (const vp of ["tablet", "mobile"] as const) {
      await page.setViewportSize(VIEWPORTS[vp]);
      await expectNoHorizontalOverflow(page, `${slug} @${VIEWPORTS[vp].width}`);
      await expectHeaderItemsDoNotOverlap(page, `${slug} @${VIEWPORTS[vp].width}`);
    }
    await shot(page, `app-${slug}-mobile`);
  }
  await page.setViewportSize(VIEWPORTS.desktop);
});

test("recovery: a second browser with only the recovery seed takes over after the timelock; the owner can cancel first", async ({ browser }) => {
  test.setTimeout(15 * 60_000);
  expect(recoverySeed).toMatch(/^[0-9a-f]{64}$/);

  // Browser B: fresh vault and fee key, no account key. Adds the account (watch-only).
  const b = await browser.newPage({ viewport: VIEWPORTS.desktop, colorScheme: "dark" });
  await b.goto("/onboarding");
  await b.getByRole("radio", { name: /I've used crypto wallets before/ }).click();
  await b.getByRole("button", { name: "Continue", exact: true }).click();
  await b.getByRole("radio", { name: /Local Testnet session/ }).click();
  await b.locator("#pa").fill("e2e-recovery-passphrase");
  await b.locator("#pb").fill("e2e-recovery-passphrase");
  await b.getByRole("button", { name: "Create vault" }).click();
  await expect(b.getByRole("button", { name: "Continue", exact: true })).toBeEnabled({ timeout: CHAIN });
  await b.getByText("Add an existing protected account by contract ID").click();
  await b.getByPlaceholder("C…").fill(accountId);
  await b.getByRole("button", { name: "Verify and add" }).click();
  await expect(b).toHaveURL(/\/app\/account-security$/, { timeout: CHAIN });
  const bCard = b.getByTestId("recovery-card");
  await expect(bCard.getByText("Not present (watch-only)").or(b.getByText("Not present (watch-only)"))).toBeVisible({ timeout: CHAIN });

  // A wrong seed is refused before anything is sent.
  await b.locator("#recover-seed").fill("11".repeat(32));
  await b.getByRole("button", { name: "Start recovery" }).click();
  await expect(bCard.getByText(/not the account's recovery key/)).toBeVisible({ timeout: CHAIN });

  // Start #1 with the real seed.
  await b.locator("#recover-seed").fill(recoverySeed);
  await b.getByRole("button", { name: "Start recovery" }).click();
  await expect(bCard.getByTestId("recovery-status")).toContainText("unlocks in", { timeout: CHAIN });
  console.log("begin #1", await bCard.locator('a[href*="/tx/"]').first().getAttribute("href"));

  // Browser A (owner, ML-DSA): sees it and cancels.
  await nav("Account security");
  const aCard = page.getByTestId("recovery-card");
  await expect(aCard.getByTestId("recovery-status")).toContainText("unlocks in", { timeout: CHAIN });
  await shot(page, "app-recovery-pending-owner");
  await aCard.getByRole("button", { name: "Cancel recovery" }).click();
  await expect(aCard.getByTestId("recovery-status")).toHaveText("None", { timeout: CHAIN });
  console.log("cancel", await aCard.locator('a[href*="/tx/"]').first().getAttribute("href"));

  // Start #2 (new nonce), then wait out the 2-minute timelock; finishing early is not offered.
  await b.reload();
  await b.locator("#vault-pass").first().fill("e2e-recovery-passphrase");
  await b.getByRole("button", { name: "Unlock", exact: true }).first().click();
  await expect(bCard.getByTestId("recovery-status")).toHaveText("None", { timeout: CHAIN });
  await b.locator("#recover-seed").fill(recoverySeed);
  await b.getByRole("button", { name: "Start recovery" }).click();
  await expect(bCard.getByTestId("recovery-status")).toContainText("new key held in this browser", { timeout: CHAIN });
  console.log("begin #2", await bCard.locator('a[href*="/tx/"]').first().getAttribute("href"));
  await expect(bCard.getByRole("button", { name: "Finish recovery" })).toBeDisabled();
  await shot(b, "app-recovery-pending");
  await expect(bCard.getByRole("button", { name: "Finish recovery" })).toBeEnabled({ timeout: 4 * 60_000 });
  await bCard.getByRole("button", { name: "Finish recovery" }).click();
  await expect(bCard.getByTestId("recovery-status")).toHaveText("None", { timeout: CHAIN });
  console.log("finish", await bCard.locator('a[href*="/tx/"]').first().getAttribute("href"));
  await expect(b.getByText("Matches the on-chain key")).toBeVisible({ timeout: CHAIN });

  // The recovered key pays: 2 XLM from Scan & send, signed by browser B's new ML-DSA key.
  await b.locator("aside").getByRole("link", { name: "Scan & send", exact: true }).click();
  await b.locator("#recipient").fill(SAFE);
  await b.getByLabel("Amount (XLM, up to 7 decimals)").filter({ visible: true }).fill("2");
  await b.getByRole("button", { name: "Scan transaction" }).click();
  await expect(b.getByText("Scan result")).toBeVisible({ timeout: CHAIN });
  // The account already paid SAFE this week, so the scan may not treat it as a new recipient any more.
  const bAck = b.getByText("I confirmed this new recipient through a channel I trust.");
  if (await bAck.isVisible()) await bAck.click();
  await b.getByRole("button", { name: /Sign with ML-DSA and send/ }).click();
  await expect(b.getByRole("link", { name: "View balance" })).toBeVisible({ timeout: CHAIN });
  console.log("pay with recovered key", await b.locator('a[href*="/tx/"]').evaluateAll((as) => as.map((x) => (x as HTMLAnchorElement).href)));

  // The old key in browser A no longer matches.
  await nav("Dashboard");
  await nav("Account security");
  await expect(page.getByText("Does not match: this browser cannot sign for the account")).toBeVisible({ timeout: CHAIN });
  await b.close();
});
