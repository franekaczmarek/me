import { createHash } from "node:crypto";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { apiClient, logIn, requireTestUser, supabaseRest } from "./helpers";

// Budget → Import with a PKO BP statement. Its layout and rules for every merchant in it are saved
// beforehand (as after earlier imports read by Claude), so the whole flow runs on the real stack
// without a paid Claude call.
const PKO = path.join(__dirname, "../../backend/tests/apps/budget/statements/pko.csv");
const PKO_HEADER = ["Data operacji", "Data waluty", "Typ transakcji", "Kwota", "Waluta", "Saldo po transakcji", "Opis transakcji"];
const PKO_LAYOUT = {
  header_row: 0, date_column: 0, date_format: "%Y-%m-%d", amount_column: 3, debit_column: null, credit_column: null,
  decimal_separator: ".", description_columns: [2, 6, 7, 8], payee_column: null, fee_column: null, status_column: null,
  skip_statuses: [],
};

/** The backend's header fingerprint (statements.fingerprint). */
function fingerprint(cells: string[]): string {
  const clean = cells.map((c) => c.replace(/^#+/, "").trim().toLowerCase().replace(/\s+/g, " "));
  return createHash("sha256").update(clean.join("|")).digest("hex").slice(0, 32);
}

test("a user imports a bank statement, reviews it, and importing it again adds nothing twice", async ({ page, request }) => {
  requireTestUser();
  test.setTimeout(90_000);
  const tag = `e2e${Date.now()}`;
  await logIn(page);
  const api = await apiClient(page, request);
  const db = await supabaseRest(page, request);
  const ledger = (await (await api.get("/budget/ledgers")).json()).find((b: { shared: boolean }) => !b.shared).id;
  const account = await (await api.post(`/budget/ledgers/${ledger}/accounts`, { name: `${tag} pko` })).json();
  const print = fingerprint(PKO_HEADER);
  await db.remove("budget_import_profiles", { ledger_id: `eq.${ledger}`, fingerprint: `eq.${print}` });
  await db.insert("budget_import_profiles", { ledger_id: ledger, fingerprint: print, bank: "PKO BP", header: PKO_HEADER, mapping: PKO_LAYOUT });
  const cats: { id: string; name: string }[] = await (await api.get(`/budget/ledgers/${ledger}/categories`)).json();
  const id = (name: string) => cats.find((c) => c.name === name)!.id;
  const RULES: [string, string][] = [["biedronka", "Groceries"], ["anna nowak wynajem", "Rent"], ["acme", "Salary"], ["netflix", "Subscriptions"]];
  for (const [pattern] of RULES) await db.remove("budget_rules", { ledger_id: `eq.${ledger}`, pattern: `eq.${pattern}` });
  for (const [pattern, name] of RULES) await db.insert("budget_rules", { ledger_id: ledger, pattern, category_id: id(name) });
  try {
    await page.goto("/budget/import");
    await page.getByLabel("Into account").selectOption({ label: `${tag} pko` });
    await page.getByLabel("Statement file (CSV)").setInputFiles(PKO);
    await page.getByRole("button", { name: "Read the file" }).click();

    const review = page.getByRole("region", { name: "Review import" });
    await expect(review).toContainText("PKO BP");
    await expect(review.getByRole("list", { name: "Rows" }).getByRole("listitem")).toHaveCount(4);
    // Every row comes categorised by a rule.
    const shop = review.getByRole("listitem").filter({ hasText: "BIEDRONKA" });
    await expect(shop.getByRole("combobox")).toHaveValue(id("Groceries"));
    await expect(review.getByText("From your rule")).toHaveCount(4);
    const netflix = review.getByRole("listitem").filter({ hasText: "netflix" });
    await netflix.getByRole("checkbox", { name: /^Import/ }).uncheck();
    // The rent is actually utilities here: changed and remembered for next time.
    const rent = review.getByRole("listitem").filter({ hasText: "ANNA NOWAK" });
    await rent.getByRole("combobox").selectOption({ label: "  Utilities" });
    await expect(rent.getByLabel(/Remember “anna nowak wynajem”/)).toBeChecked();
    await review.getByRole("button", { name: "Import 3 transactions" }).click();
    await expect(page.getByRole("region", { name: "Import finished" })).toContainText("Imported 3 transactions");

    // In the account, with the chosen category.
    await page.getByRole("link", { name: "See transactions" }).click();
    await page.getByLabel("Account filter").selectOption({ label: `${tag} pko` });
    await expect(page.getByText("Food › Groceries")).toBeVisible();
    await expect(page.getByText("Home › Utilities")).toBeVisible();
    const rules: { pattern: string; category_id: string }[] = await (await api.get(`/budget/ledgers/${ledger}/rules`)).json();
    expect(rules.find((r) => r.pattern === "anna nowak wynajem")?.category_id).toBe(id("Utilities"));

    // The same file again: three are already there, only the one left out can be added.
    await page.goto("/budget/import");
    await page.getByLabel("Into account").selectOption({ label: `${tag} pko` });
    await page.getByLabel("Statement file (CSV)").setInputFiles(PKO);
    await page.getByRole("button", { name: "Read the file" }).click();
    await expect(review.getByText("Already imported", { exact: true })).toHaveCount(3);
    await expect(review.getByRole("button", { name: "Import 1 transaction" })).toBeVisible();
    await review.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("region", { name: "Recent imports" })).toContainText("3 added");
  } finally {
    const txs = await (await api.get(`/budget/ledgers/${ledger}/transactions?account_id=${account.id}&limit=200`)).json();
    for (const t of txs.items) await api.delete(`/budget/transactions/${t.id}`);
    await api.delete(`/budget/accounts/${account.id}`);
    await db.remove("budget_import_profiles", { ledger_id: `eq.${ledger}`, fingerprint: `eq.${print}` });
    for (const [pattern] of RULES) await db.remove("budget_rules", { ledger_id: `eq.${ledger}`, pattern: `eq.${pattern}` });
  }
});
