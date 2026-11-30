import { expect, type Page, test } from "@playwright/test";
import { apiClient, logIn, requireTestUser } from "./helpers";

// The Budget app through the real stack: accounts, transactions (with a split), a transfer, categories.
test.beforeEach(() => requireTestUser());

type Api = Awaited<ReturnType<typeof apiClient>>;

async function myBudget(api: Api): Promise<string> {
  const budgets: { id: string; shared: boolean }[] = await (await api.get("/budget/ledgers")).json();
  return budgets.find((b) => !b.shared)!.id;
}

/** Removes what E2E runs added (also leftovers of runs that failed before cleaning up). */
async function cleanUp(api: Api, ledger: string, tag = "e2e") {
  const page: { items: { id: string; description: string }[] } = await (
    await api.get(`/budget/ledgers/${ledger}/transactions?q=${encodeURIComponent(tag)}&limit=200`)
  ).json();
  for (const t of page.items) await api.delete(`/budget/transactions/${t.id}`);
  for (const [list, path] of [
    [`/budget/ledgers/${ledger}/accounts`, "/budget/accounts/"],
    [`/budget/ledgers/${ledger}/categories`, "/budget/categories/"],
  ]) {
    const rows: { id: string; name: string }[] = await (await api.get(list)).json();
    for (const row of rows.filter((r) => r.name.startsWith(tag))) await api.delete(`${path}${row.id}`);
  }
}

const balance = (page: Page, account: string) =>
  page.getByRole("region", { name: "Balances" }).getByRole("listitem").filter({ hasText: account });

test("a user tracks spending, splits a receipt and moves money to savings", async ({ page, request }) => {
  test.setTimeout(90_000); // many steps, each a round trip to the cloud database
  const tag = `e2e${Date.now()}`;
  await logIn(page);
  const api = await apiClient(page, request);
  const ledger = await myBudget(api);
  try {
    // From the launcher into Budget → Accounts: add two accounts.
    await page.getByRole("link", { name: "Open Budget" }).click();
    await expect(page).toHaveURL(/\/budget\/overview$/);
    await page.getByRole("navigation", { name: "Budget tabs" }).getByRole("link", { name: "Accounts" }).click();
    for (const [name, kind, opening] of [[`${tag} current`, "Current account", "1000"], [`${tag} savings`, "Savings", "0"]]) {
      await page.getByRole("button", { name: "Add account" }).click();
      await page.getByLabel("Name").fill(name);
      await page.getByLabel("Kind").selectOption(kind);
      await page.getByLabel("Opening balance").fill(opening);
      await page.getByRole("list", { name: "Accounts" }).getByRole("button", { name: "Add account" }).click();
      await expect(page.getByRole("listitem", { name })).toBeVisible();
    }

    // An expense with a category.
    await page.getByRole("navigation", { name: "Budget tabs" }).getByRole("link", { name: "Transactions" }).click();
    await page.getByRole("button", { name: "Add transaction" }).click();
    let panel = page.getByRole("complementary", { name: "New transaction" });
    await panel.getByLabel("Amount (PLN)").fill("54,20");
    await panel.getByLabel("Description").fill(`${tag} groceries`);
    await panel.getByLabel("Account").selectOption(`${tag} current`);
    await panel.getByLabel("Category").selectOption("Groceries");
    await panel.getByRole("button", { name: "Add transaction" }).click();
    await expect(page.getByText(`${tag} groceries`)).toBeVisible();
    await expect(balance(page, `${tag} current`)).toContainText("945,80 zł");

    // A receipt split across two categories.
    await page.getByRole("button", { name: "Add transaction" }).click();
    panel = page.getByRole("complementary", { name: "New transaction" });
    await panel.getByLabel("Amount (PLN)").fill("100");
    await panel.getByLabel("Description").fill(`${tag} ikea`);
    await panel.getByLabel("Account").selectOption(`${tag} current`);
    await panel.getByRole("button", { name: "Several categories" }).click();
    await panel.getByLabel("Part 1 category").selectOption("Furnishings");
    await panel.getByLabel("Part 1 amount").fill("70");
    await panel.getByLabel("Part 2 category").selectOption("Groceries");
    await panel.getByLabel("Part 2 amount").fill("30");
    await expect(panel.getByText("Adds up ✓")).toBeVisible();
    await panel.getByRole("button", { name: "Add transaction" }).click();
    await expect(page.getByRole("button", { name: new RegExp(`${tag} ikea.*Split · 2 categories`) })).toBeVisible();
    await expect(balance(page, `${tag} current`)).toContainText("845,80 zł");

    // Move money to savings: one row, both balances change.
    await page.getByRole("button", { name: "⇄ Transfer" }).click();
    panel = page.getByRole("complementary", { name: "Transfer" });
    await panel.getByLabel("From").selectOption(`${tag} current`);
    await panel.getByLabel("To").selectOption(`${tag} savings`);
    await panel.getByLabel(/Amount/).fill("500");
    await panel.getByLabel("Description").fill(`${tag} saving`);
    await panel.getByRole("button", { name: "Move money" }).click();
    await expect(page.getByText(`${tag} saving`, { exact: true })).toHaveCount(1);
    await expect(balance(page, `${tag} current`)).toContainText("345,80 zł");
    await expect(balance(page, `${tag} savings`)).toContainText("500,00 zł");

    // Fix the first expense's amount.
    await page.getByText(`${tag} groceries`).click();
    panel = page.getByRole("complementary", { name: "Edit transaction" });
    await panel.getByLabel("Amount (PLN)").fill("64,20");
    await panel.getByRole("button", { name: "Save changes" }).click();
    await expect(balance(page, `${tag} current`)).toContainText("335,80 zł");

    // Searching finds it.
    await page.getByLabel("Search transactions").fill(`${tag} ikea`);
    await expect(page.getByText(`${tag} groceries`)).toBeHidden();
    await expect(page.getByText(`${tag} ikea`)).toBeVisible();

    // Categories: add a subcategory of Food and remove it.
    await page.getByRole("navigation", { name: "Budget tabs" }).getByRole("link", { name: "Categories" }).click();
    const spending = page.getByRole("region", { name: "Spending" });
    const food = spending.locator("div", { has: page.getByText("Food", { exact: true }) }).filter({ has: page.getByRole("button", { name: "+ Sub" }) }).first();
    await food.getByRole("button", { name: "+ Sub" }).click();
    await page.getByLabel("Category name").fill(`${tag} snacks`);
    await page.getByLabel("Category name").press("Enter");
    await expect(spending.getByText(`${tag} snacks`)).toBeVisible();
  } finally {
    await cleanUp(api, ledger);
  }
});

// Quick add: Claude's answer is faked at the network (as for the calendar's quick add); the rest —
// review, edit, add, the list — runs on the real stack.
test("a user adds transactions from a note", async ({ page, request }) => {
  requireTestUser();
  const tag = `e2e${Date.now()}`;
  await logIn(page);
  const api = await apiClient(page, request);
  const ledger = (await (await api.get("/budget/ledgers")).json()).find((b: { shared: boolean }) => !b.shared).id;
  const account = await (await api.post(`/budget/ledgers/${ledger}/accounts`, { name: `${tag} wallet` })).json();
  const day = new Date().toISOString().slice(0, 10);
  await page.route("**/budget/ledgers/*/parse", (route) =>
    route.fulfill({
      json: {
        transactions: [
          { date: day, amount: "-54.20", description: `${tag} Biedronka`, payee: "", category_id: null, account_id: account.id, category_source: null },
          { date: day, amount: "-250.00", description: `${tag} Paliwo`, payee: "", category_id: null, account_id: account.id, category_source: null },
        ],
        warnings: [],
      },
    }),
  );
  try {
    await page.goto("/budget/transactions");
    await page.getByLabel("Describe transactions").fill("biedronka 54,20, paliwo 250");
    await page.getByRole("button", { name: "Read" }).click();
    const drafts = page.getByRole("list", { name: "Drafts" });
    await drafts.getByRole("combobox", { name: `Category of ${tag} Biedronka` }).selectOption({ label: "  Groceries" });
    await drafts.getByRole("checkbox", { name: `Add ${tag} Paliwo` }).uncheck();
    await page.getByRole("button", { name: "Add 1 transaction" }).click();
    await expect(drafts).toHaveCount(0);
    await page.getByLabel("Account filter").selectOption({ label: `${tag} wallet` });
    await expect(page.getByText(`${tag} Biedronka`)).toBeVisible();
    await expect(page.getByText("Food › Groceries")).toBeVisible();
    await expect(page.getByText(`${tag} Paliwo`)).toHaveCount(0);
  } finally {
    const txs = await (await api.get(`/budget/ledgers/${ledger}/transactions?account_id=${account.id}&limit=200`)).json();
    for (const t of txs.items) await api.delete(`/budget/transactions/${t.id}`);
    await api.delete(`/budget/accounts/${account.id}`);
  }
});
