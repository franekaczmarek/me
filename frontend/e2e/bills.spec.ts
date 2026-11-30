import { expect, test } from "@playwright/test";
import { apiClient, logIn, requireTestUser } from "./helpers";

// Budget ↔ Tasks: a bill makes a reminder in To-do, and ticking it off there records the payment.
test.beforeEach(() => requireTestUser());

const pad = (n: number) => String(n).padStart(2, "0");
const localDay = (offset = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

test("a bill shows up in To-do, and ticking it off there marks it paid in Budget", async ({ page, request }) => {
  test.setTimeout(90_000);
  const tag = `e2e${Date.now()}`;
  await logIn(page);
  const api = await apiClient(page, request);
  const ledger = (await (await api.get("/budget/ledgers")).json()).find((b: { shared: boolean }) => !b.shared).id;
  const account = await (await api.post(`/budget/ledgers/${ledger}/accounts`, { name: `${tag} bills`, opening_balance: "500" })).json();
  try {
    // Add a bill due in 3 days, reminded 3 days before: today.
    await page.goto("/budget/recurring");
    await page.getByRole("button", { name: "Add bill or income" }).click();
    const panel = page.getByRole("complementary", { name: "New bill or income" });
    await panel.getByLabel("Name").fill(`${tag} internet`);
    await panel.getByLabel("Amount (PLN)").fill("50");
    await panel.getByLabel("Account").selectOption(`${tag} bills`);
    await panel.getByLabel("First due date").fill(localDay(3));
    await panel.getByRole("button", { name: "Add bill" }).click();
    const upcoming = page.getByRole("region", { name: "Coming up" });
    const due = upcoming.getByRole("listitem", { name: `${tag} internet, ${localDay(3)}` });
    await expect(due).toBeVisible();
    await expect(due.getByText("in 3 days")).toBeVisible();

    // The launcher's Budget tile mentions it.
    await page.goto("/");
    await expect(page.getByLabel("Budget at a glance")).toContainText(/due this week/);

    // The reminder is in today's to-do list; ticking it off pays the bill.
    await page.goto("/tasks/todo");
    const today = page.getByRole("region", { name: /^Today/ });
    const reminder = today.getByRole("listitem").filter({ hasText: `${tag} internet` });
    await expect(reminder.getByLabel("Bill from Budget")).toBeVisible();
    await expect(reminder).toContainText(`Pay ${tag} internet · 50,00 PLN`);
    await reminder.getByRole("checkbox", { name: /^Complete Pay/ }).click();
    await expect(reminder.getByRole("checkbox", { name: /^Reopen Pay/ })).toBeVisible();

    // Back in Budget: paid, recorded as a transaction, and the balance went down.
    await page.goto("/budget/recurring");
    await expect(due.getByText("Paid")).toBeVisible();
    await page.goto("/budget/transactions");
    await expect(page.getByText(`${tag} internet`, { exact: true })).toBeVisible();
    const balances = page.getByRole("region", { name: "Balances" });
    await expect(balances.getByRole("listitem").filter({ hasText: `${tag} bills` })).toContainText("450,00 zł");

    // Undo in Budget reopens the reminder.
    await page.goto("/budget/recurring");
    await due.getByRole("button", { name: "Undo" }).click();
    await expect(due.getByRole("button", { name: "Mark paid" })).toBeVisible();
    await page.goto("/tasks/todo");
    await expect(reminder.getByRole("checkbox", { name: /^Complete Pay/ })).toBeVisible();
  } finally {
    const items: { id: string; name: string }[] = await (await api.get(`/budget/ledgers/${ledger}/recurring`)).json();
    for (const item of items.filter((i) => i.name.startsWith(tag))) await api.delete(`/budget/recurring/${item.id}`);
    const txs = await (await api.get(`/budget/ledgers/${ledger}/transactions?account_id=${account.id}&limit=200`)).json();
    for (const t of txs.items) await api.delete(`/budget/transactions/${t.id}`);
    await api.delete(`/budget/accounts/${account.id}`);
    const tasks: { id: string; title: string }[] = await (await api.get(`/todo/tasks?start=${localDay(-7)}&end=${localDay(60)}`)).json();
    for (const t of tasks.filter((x) => x.title.includes(tag))) await api.delete(`/todo/tasks/${t.id}`);
  }
});
