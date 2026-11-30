import { expect, test } from "@playwright/test";
import { apiClient, logIn, requireTestUser } from "./helpers";

// Budget → Investments: an IKE funded from a budget account, valued by hand, shown in the
// account's transactions as money moved and in the Overview's net worth.
test("a user tracks an IKE from deposit to value and sees it in the net worth", async ({ page, request }) => {
  requireTestUser();
  test.setTimeout(90_000);
  const tag = `e2e${Date.now()}`;
  await logIn(page);
  const api = await apiClient(page, request);
  const ledger = (await (await api.get("/budget/ledgers")).json()).find((b: { shared: boolean }) => !b.shared).id;
  const account = await (await api.post(`/budget/ledgers/${ledger}/accounts`, { name: `${tag} bank`, opening_balance: "15000" })).json();
  try {
    await page.goto("/budget/investments");
    await page.getByRole("button", { name: "Add investment" }).first().click();
    const form = page.getByRole("complementary", { name: "New investment" });
    await form.getByLabel("Name").fill(`${tag} IKE`);
    await form.getByLabel("Kind").selectOption("ike");
    await form.getByRole("button", { name: "Add investment" }).click();
    const details = page.getByRole("region", { name: `${tag} IKE details` });
    await expect(details).toContainText("Nothing yet");

    // 10 000 from the bank account.
    await details.getByRole("button", { name: "Add entry…" }).click();
    const deposit = page.getByRole("complementary", { name: "New entry" });
    await deposit.getByLabel("Amount").fill("10000");
    await deposit.getByLabel("From account").selectOption({ label: `${tag} bank` });
    await deposit.getByRole("button", { name: "Save" }).click();
    await expect(details.getByRole("list", { name: "Entries" })).toContainText(`Deposit · from ${tag} bank`);

    // Its value today: 10 500, a gain of 500 (+5.0%).
    await details.getByRole("button", { name: "Update value…" }).click();
    const value = page.getByRole("complementary", { name: "New entry" });
    await value.getByLabel("Total value").fill("10500");
    await value.getByRole("button", { name: "Save" }).click();
    await expect(details).toContainText("+500,00 zł");
    await expect(details).toContainText("+5.0%");

    // In the bank account it's money moved, not spending.
    await page.goto("/budget/transactions");
    await page.getByLabel("Account filter").selectOption({ label: `${tag} bank` });
    await expect(page.getByText("To investments")).toBeVisible();
    await page.getByText(`Deposit to ${tag} IKE`).click();
    await expect(page.getByRole("status")).toContainText("change it under Investments");

    // The Overview counts it in the net worth.
    await page.goto("/budget/overview");
    await expect(page.getByRole("region", { name: "Net worth" })).toContainText(/investments \d/);
  } finally {
    const portfolio = await (await api.get(`/budget/ledgers/${ledger}/investments`)).json();
    for (const item of portfolio.investments) if (item.name.startsWith(tag)) await api.delete(`/budget/investments/${item.id}`);
    const txs = await (await api.get(`/budget/ledgers/${ledger}/transactions?account_id=${account.id}&limit=200`)).json();
    for (const t of txs.items) await api.delete(`/budget/transactions/${t.id}`);
    await api.delete(`/budget/accounts/${account.id}`);
  }
});
