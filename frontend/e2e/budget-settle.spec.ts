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
