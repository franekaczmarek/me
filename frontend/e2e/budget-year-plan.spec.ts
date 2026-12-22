import { expect, test } from "@playwright/test";
import { apiClient, logIn, requireTestUser } from "./helpers";

// Budget → Year plan: plan a category for a past year and see the year so far; plan next year's income.
test("a user plans the year: category averages against spending, and salary to net pay", async ({ page, request }) => {
  requireTestUser();
  test.setTimeout(90_000);
  const tag = `e2e${Date.now()}`;
  const year = new Date().getFullYear();
  const next = new Date().getMonth() === 11 ? year + 1 : year; // the year the page opens on
  const past = next - 1;
  await logIn(page);
  const api = await apiClient(page, request);
  const ledger = (await (await api.get("/budget/ledgers")).json()).find((b: { shared: boolean }) => !b.shared).id;
  const account = await (await api.post(`/budget/ledgers/${ledger}/accounts`, { name: `${tag} plan` })).json();
  const holidays = await (await api.post(`/budget/ledgers/${ledger}/categories`, { name: `${tag} Holidays`, kind: "expense" })).json();
  await api.post(`/budget/ledgers/${ledger}/transactions`, {
    account_id: account.id, date: `${past}-02-10`, amount: "-12000", category_id: holidays.id, description: `${tag} trip`,
  });
  await api.delete(`/budget/income-plans/${next}`);
  try {
    await page.goto("/budget/plan");
    await expect(page.getByRole("heading", { name: String(next) })).toBeVisible();

    // Next year's income: a salary becomes net pay and a spendable average (2027 tax rules or later).
    await page.getByRole("button", { name: "+ Salary" }).click();
    const form = page.getByRole("form", { name: "Salary form" });
    await form.getByLabel("Gross a month (PLN)").fill("10000");
    await form.getByRole("button", { name: "Save" }).click();
    const income = page.getByRole("region", { name: "My income" });
    await expect(income).toContainText(/Spendable a month\s*7\s?147,39\szł/);
    await expect(page.getByRole("region", { name: "Year totals" }).getByLabel("Income a month")).toContainText("147,39 zł");

    // Last year: 500 a month for holidays, 12 000 spent → 6 000 over.
    await page.getByRole("button", { name: "Previous year" }).click();
    await expect(page.getByRole("heading", { name: String(past) })).toBeVisible();
    const line = page.getByRole("region", { name: "Spending" }).getByRole("listitem", { name: `${tag} Holidays` });
    await expect(line).toContainText("12 000,00 zł");
    await line.getByLabel(`Plan a month for ${tag} Holidays (PLN)`).fill("500");
    await line.getByLabel(`Plan a month for ${tag} Holidays (PLN)`).press("Enter");
    await expect(line.getByText("6000,00 zł over").filter({ visible: true })).toBeVisible();

    await page.reload();
    await page.getByRole("button", { name: "Previous year" }).click();
    await expect(line.getByLabel(`Plan a month for ${tag} Holidays (PLN)`)).toHaveValue("500");
  } finally {
    await api.put(`/budget/ledgers/${ledger}/years/${past}/plan/${holidays.id}`, { monthly: null });
    await api.delete(`/budget/income-plans/${next}`);
    const rows = await (await api.get(`/budget/ledgers/${ledger}/transactions?account_id=${account.id}&limit=200`)).json();
    for (const t of rows.items) await api.delete(`/budget/transactions/${t.id}`);
    await api.delete(`/budget/accounts/${account.id}`);
    await api.delete(`/budget/categories/${holidays.id}`);
  }
});
