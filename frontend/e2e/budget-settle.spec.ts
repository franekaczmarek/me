import { expect, test } from "@playwright/test";
import { apiClient, logIn, requireTestUser, testUser2 } from "./helpers";

// Two people share a budget: one pays for dinner, the other sees what they owe and pays it back.
test.beforeEach(() => {
  requireTestUser();
  test.skip(!testUser2.email || !testUser2.password, "Set E2E_EMAIL_2 and E2E_PASSWORD_2 in frontend/.env.e2e");
});

test("a shared dinner paid by one shows as a debt for the other, until it's paid back", async ({ browser, request }) => {
  test.setTimeout(120_000);
  const tag = `e2e${Date.now()}`;
  const owner = await (await browser.newContext()).newPage();
  const partner = await (await browser.newContext()).newPage();
  await logIn(owner);
  await logIn(partner, undefined, testUser2);
  const ownerApi = await apiClient(owner, request);
  const partnerApi = await apiClient(partner, request);
  await ownerApi.post("/households/me/leave", {});
  await partnerApi.post("/households/me/leave", {});
  await ownerApi.post("/households", { name: "E2E home" });
  const { code } = await (await ownerApi.post("/households/me/invites", {})).json();
  await partnerApi.post("/households/join", { code });
  const ledger = await (await ownerApi.post("/budget/ledgers", { name: `${tag} ours` })).json();
  try {
    // The partner adds a dinner she paid for, split equally.
    await partner.goto("/budget/transactions");
    await partner.getByRole("button", { name: `👥 ${tag} ours` }).click();
    await partner.getByRole("button", { name: "Add transaction" }).click();
    const panel = partner.getByRole("complementary", { name: "New transaction" });
    await panel.getByLabel("Amount (PLN)").fill("120");
    await panel.getByLabel("Description").fill(`${tag} dinner`);
    await panel.getByLabel("Paid by").selectOption({ label: "Me (e2e-partner)" });
    await expect(panel.getByRole("button", { name: "Split equally" })).toHaveAttribute("aria-pressed", "true");
    await panel.getByRole("button", { name: "Add transaction" }).click();
    await expect(partner.getByText(`${tag} dinner`)).toBeVisible();

    // The owner sees half of it as a debt, and pays it back.
    await owner.goto("/budget/overview");
    await owner.getByRole("button", { name: `👥 ${tag} ours` }).click();
    const settle = owner.getByRole("region", { name: "Settle up" });
    await expect(settle).toContainText("You owe e2e-partner 60,00 zł");
    await settle.getByRole("button", { name: "Record payment" }).click();
    await settle.getByRole("button", { name: "Paid back" }).click();
    await expect(settle).toContainText("All square");

    // The partner sees the payback.
    await partner.goto("/budget/overview");
    const theirs = partner.getByRole("region", { name: "Settle up" });
    await expect(theirs).toContainText("All square");
    await theirs.getByText("Paybacks (1)").click();
    await expect(theirs).toContainText("→ e2e-partner 60,00 zł");
  } finally {
    await ownerApi.delete(`/budget/ledgers/${ledger.id}`);
    await partnerApi.post("/households/me/leave", {});
    await ownerApi.post("/households/me/leave", {});
    await owner.context().close();
    await partner.context().close();
  }
});

test("a joint account: both deposit, spending is split in half, and whoever put in less is behind", async ({ browser, request }) => {
  test.setTimeout(120_000);
  const tag = `e2e${Date.now()}`;
  const owner = await (await browser.newContext()).newPage();
  const partner = await (await browser.newContext()).newPage();
  await logIn(owner);
  await logIn(partner, undefined, testUser2);
  const ownerApi = await apiClient(owner, request);
  const partnerApi = await apiClient(partner, request);
  await ownerApi.post("/households/me/leave", {});
  await partnerApi.post("/households/me/leave", {});
  await ownerApi.post("/households", { name: "E2E home" });
  const { code } = await (await ownerApi.post("/households/me/invites", {})).json();
  await partnerApi.post("/households/join", { code });
  const ledger = await (await ownerApi.post("/budget/ledgers", { name: `${tag} ours` })).json();

  async function add(page: typeof owner, kind: "income" | "expense", amount: string, description: string) {
    await page.goto("/budget/transactions");
    await page.getByRole("button", { name: `👥 ${tag} ours` }).click();
    await page.getByRole("button", { name: "Add transaction" }).click();
    const panel = page.getByRole("complementary", { name: "New transaction" });
    if (kind === "income") await panel.getByRole("button", { name: "income" }).click();
    await panel.getByLabel(/^Amount/).fill(amount);
    await panel.getByLabel("Description").fill(description);
    await panel.getByRole("button", { name: "Add transaction" }).click();
    await expect(page.getByText(description, { exact: true })).toBeVisible();
  }

  try {
    // The shared budget starts with a joint account.
    await owner.goto("/budget/accounts");
    await owner.getByRole("button", { name: `👥 ${tag} ours` }).click();
    await expect(owner.getByRole("listitem", { name: "Joint account" })).toContainText("Joint");

    await add(owner, "income", "3000", `${tag} my deposit`); // "Deposited by" defaults to the user
    await add(partner, "income", "1000", `${tag} her deposit`);
    await add(owner, "expense", "3000", `${tag} rent`); // from the joint account: split equally

    await partner.goto("/budget/overview");
    const card = partner.getByRole("region", { name: "Settle up" });
    await expect(card.getByRole("listitem", { name: "You" })).toContainText("1000,00 zł");
    await expect(card.getByRole("listitem", { name: "You" })).toContainText("-500,00 zł");
    await expect(card).toContainText(/You owe .+\s500,00\szł/); // Intl puts a no-break space before zł
    await expect(card).toContainText("Deposits not spent yet: 1000,00 zł");
  } finally {
    await ownerApi.delete(`/budget/ledgers/${ledger.id}`);
    await partnerApi.post("/households/me/leave", {});
    await ownerApi.post("/households/me/leave", {});
    await owner.context().close();
    await partner.context().close();
  }
});
