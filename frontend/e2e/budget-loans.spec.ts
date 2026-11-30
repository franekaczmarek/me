import { expect, test } from "@playwright/test";
import { apiClient, logIn, requireTestUser } from "./helpers";

// Budget → Loans: a mortgage already being paid, a rate change, an overpayment compared both ways,
// and its installments in Bills & income.
test("a user adds a mortgage, changes its rate and overpays it", async ({ page, request }) => {
  requireTestUser();
  test.setTimeout(90_000);
  const tag = `e2e${Date.now()}`;
  await logIn(page);
  const api = await apiClient(page, request);
  const ledger = (await (await api.get("/budget/ledgers")).json()).find((b: { shared: boolean }) => !b.shared).id;
  const account = await (await api.post(`/budget/ledgers/${ledger}/accounts`, { name: `${tag} bank` })).json();
  const now = new Date();
  const first = `${now.getFullYear() - 1}-${String(now.getMonth() + 1).padStart(2, "0")}-10`;
  try {
    await page.goto("/budget/loans");
    await page.getByRole("button", { name: "Add loan" }).first().click();
    const form = page.getByRole("complementary", { name: "New loan" });
    await form.getByLabel("Name").fill(`${tag} mortgage`);
    await form.getByLabel("Amount borrowed").fill("300 000");
    await form.getByLabel("Yearly rate (%)").fill("6");
    await form.getByLabel("First payment").fill(first);
    await form.getByLabel("Number of installments").fill("360");
    await form.getByLabel("Paid from").selectOption({ label: `${tag} bank` });
    await form.getByRole("button", { name: "Add loan" }).click();

    const details = page.getByRole("region", { name: `${tag} mortgage details` });
    await expect(details).toContainText("1798,65 zł", { timeout: 15_000 }); // creating also makes its installments and reminders
    await expect(details).toContainText(/34[78] installments left/);

    // The bank raises the rate from the next installment.
    await details.getByRole("button", { name: "Rate change…" }).click();
    const rate = page.getByRole("complementary", { name: "Rate change" });
    await rate.getByLabel("New rate (%)").fill("7,5");
    await rate.getByRole("button", { name: "Save rate" }).click();
    await expect(details.getByRole("list", { name: "Rate changes" })).toContainText("7.5%");
    await expect(details).not.toContainText("1798,65 zł a");

    // Overpaying: both effects compared, the shorter loan chosen.
    await details.getByRole("button", { name: "Overpay…" }).click();
    const overpay = page.getByRole("complementary", { name: "Overpay" });
    await overpay.getByLabel("Amount").fill("50000");
    await expect(overpay).toContainText(/fewer installments/);
    await expect(overpay).toContainText(/zł a month/);
    await overpay.getByRole("button", { name: "Overpay" }).click();
    await expect(details.getByRole("list", { name: "Overpayments" })).toContainText("shorter loan");
    await expect(details.getByText("Saved by overpaying").locator("..")).toContainText("50 000,00 zł overpaid");
    await expect(details.getByText("Saved by overpaying").locator("..")).not.toContainText(/^Saved by overpaying0,00/);

    // The installments are in Bills & income, linked back to Loans.
    await page.goto("/budget/recurring");
    const item = page.getByRole("link", { name: new RegExp(`${tag} mortgage`) });
    await expect(item).toBeVisible();
    await item.click();
    await expect(page).toHaveURL(/\/budget\/loans/);
  } finally {
    for (const loan of await (await api.get(`/budget/ledgers/${ledger}/loans`)).json()) {
      if (loan.name.startsWith(tag)) await api.delete(`/budget/loans/${loan.id}`);
    }
    const txs = await (await api.get(`/budget/ledgers/${ledger}/transactions?account_id=${account.id}&limit=200`)).json();
    for (const t of txs.items) await api.delete(`/budget/transactions/${t.id}`);
    await api.delete(`/budget/accounts/${account.id}`);
  }
});
