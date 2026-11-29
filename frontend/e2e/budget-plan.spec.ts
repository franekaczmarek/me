import { expect, test } from "@playwright/test";
import { apiClient, logIn, requireTestUser } from "./helpers";

// Budget → Plan: plan a category for a past month and compare it with what was spent.
test("a user plans a month and sees what's left and what went over", async ({ page, request }) => {
  requireTestUser();
  test.setTimeout(90_000);
  const month = "2019-08"; // a month no other test uses
  const tag = `e2e${Date.now()}`;
  await logIn(page);
  const api = await apiClient(page, request);
  const ledger = (await (await api.get("/budget/ledgers")).json()).find((b: { shared: boolean }) => !b.shared).id;
  const cats: { id: string; name: string }[] = await (await api.get(`/budget/ledgers/${ledger}/categories`)).json();
  const id = (name: string) => cats.find((c) => c.name === name)!.id;
  const account = await (await api.post(`/budget/ledgers/${ledger}/accounts`, { name: `${tag} plan` })).json();
  for (const [category, amount] of [["Groceries", "-300"], ["Eating out", "-150"], ["Fuel", "-90"]]) {
    await api.post(`/budget/ledgers/${ledger}/transactions`, {
      account_id: account.id, date: `${month}-10`, amount, category_id: id(category), description: `${tag} ${category}`,
    });
  }
  try {
    await page.goto("/budget/plan");
    // Back to August 2019 with the month arrows.
    const picker = page.getByRole("button", { name: "Previous month" });
    const current = new Date();
    const steps = (current.getFullYear() - 2019) * 12 + current.getMonth() - 7;
    for (let i = 0; i < steps; i++) await picker.click();
    await expect(page.getByRole("heading", { name: "August 2019" })).toBeVisible();

    const spending = page.getByRole("region", { name: "Spending" });
    const food = spending.getByRole("listitem", { name: "Food" });
    await expect(food).toContainText("450,00 zł");
    await food.getByLabel("Plan for Food (PLN)").fill("500");
    await food.getByLabel("Plan for Food (PLN)").press("Enter");
    await expect(food.getByText("50,00 zł left")).toBeVisible();

    const transport = spending.getByRole("listitem", { name: "Transport" });
    await transport.getByLabel("Plan for Transport (PLN)").fill("60");
    await transport.getByLabel("Plan for Transport (PLN)").press("Enter");
    await expect(transport.getByText("30,00 zł over")).toBeVisible();

    await page.reload();
    for (let i = 0; i < steps; i++) await picker.click();
    await expect(spending.getByLabel("Plan for Food (PLN)")).toHaveValue("500");
    await expect(page.getByRole("region", { name: "Month totals" })).toContainText("540,00 zł");
  } finally {
    for (const name of ["Food", "Transport"]) await api.put(`/budget/ledgers/${ledger}/months/${month}/plan/${id(name)}`, { amount: null });
    const page2 = await (await api.get(`/budget/ledgers/${ledger}/transactions?account_id=${account.id}&limit=200`)).json();
    for (const t of page2.items) await api.delete(`/budget/transactions/${t.id}`);
    await api.delete(`/budget/accounts/${account.id}`);
  }
});
