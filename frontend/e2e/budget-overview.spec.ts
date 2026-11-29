import { expect, test } from "@playwright/test";
import { apiClient, logIn, requireTestUser } from "./helpers";

// Budget → Overview through the real stack: this month's tiles and the 12-month chart's numbers.
test("the overview sums up the month and the last 12 months", async ({ page, request }) => {
  requireTestUser();
  test.setTimeout(90_000);
  const tag = `e2e${Date.now()}`;
  await logIn(page);
  const api = await apiClient(page, request);
  const ledger = (await (await api.get("/budget/ledgers")).json()).find((b: { shared: boolean }) => !b.shared).id;
  const cats: { id: string; name: string }[] = await (await api.get(`/budget/ledgers/${ledger}/categories`)).json();
  const id = (name: string) => cats.find((c) => c.name === name)!.id;
  const account = await (await api.post(`/budget/ledgers/${ledger}/accounts`, { name: `${tag} overview` })).json();
  const pad = (n: number) => String(n).padStart(2, "0");
  const now = new Date();
  const month = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
  const before = await (await api.get(`/budget/ledgers/${ledger}/months/${month}`)).json();
  try {
    await api.post(`/budget/ledgers/${ledger}/transactions`, { account_id: account.id, date: `${month}-01`, amount: "1234.56", category_id: id("Other income") });
    await api.post(`/budget/ledgers/${ledger}/transactions`, { account_id: account.id, date: `${month}-01`, amount: "-34.56", category_id: id("Groceries") });
    const income = Number(before.totals.income_actual) + 1234.56;
    const spent = Number(before.totals.spending_actual) + 34.56;
    // Polish formatting as on screen (spaces normalised: Intl uses no-break spaces).
    const pl = (n: number) =>
      new Intl.NumberFormat("pl-PL", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n).replace(/\s/g, " ");

    await page.getByRole("link", { name: "Open Budget" }).click();
    await expect(page).toHaveURL(/\/budget\/overview$/);
    const text = (name: string) => page.getByRole("region", { name });
    await expect(text("Income")).toContainText(pl(income));
    await expect(text("Spent")).toContainText(pl(spent));

    const chart = text("Last 12 months");
    await chart.getByRole("button", { name: "Table" }).click();
    const rows = chart.getByRole("row");
    await expect(rows).toHaveCount(13);
    await expect(rows.last()).toContainText(pl(income));
  } finally {
    const page2 = await (await api.get(`/budget/ledgers/${ledger}/transactions?account_id=${account.id}&limit=200`)).json();
    for (const t of page2.items) await api.delete(`/budget/transactions/${t.id}`);
    await api.delete(`/budget/accounts/${account.id}`);
  }
});
