import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StatementImport } from "@/lib/budget/types";
import { accounts, categories, ledger } from "./fixtures";
import { ImportModule } from "./ImportModule";

const budgetApi = vi.hoisted(() => ({
  accounts: vi.fn(), categories: vi.fn(), imports: vi.fn(), uploadStatement: vi.fn(), confirmImport: vi.fn(), deleteImport: vi.fn(),
}));
vi.mock("@/lib/budget/api", () => ({ budgetApi }));

const review: StatementImport = {
  id: "i1", ledger_id: "l1", account_id: "a1", file_name: "march.csv", bank: "PKO BP", status: "review", skipped: 2, imported: 0,
  created_at: "2026-03-04T10:00:00Z", imported_at: null,
  rows: [
    { index: 0, date: "2026-03-02", amount: "-54.20", description: "BIEDRONKA", payee: "", dedupe_hash: "h0", duplicate: false },
    { index: 1, date: "2026-03-04", amount: "-2500.00", description: "CZYNSZ", payee: "", dedupe_hash: "h1", duplicate: true },
    { index: 2, date: "2026-03-05", amount: "8450.00", description: "WYNAGRODZENIE", payee: "ACME", dedupe_hash: "h2", duplicate: false },
  ],
};

beforeEach(() => {
  budgetApi.accounts.mockResolvedValue(accounts);
  budgetApi.categories.mockResolvedValue(categories);
  budgetApi.imports.mockResolvedValue([]);
  budgetApi.uploadStatement.mockResolvedValue(review);
  budgetApi.confirmImport.mockResolvedValue({ ...review, status: "done", imported: 1 });
  budgetApi.deleteImport.mockResolvedValue(undefined);
});

async function readFile() {
  const user = userEvent.setup();
  render(<ImportModule ledger={ledger} />);
  const file = new File(["a;b"], "march.csv", { type: "text/csv" });
  await user.upload(await screen.findByLabelText("Statement file (CSV)"), file);
  await user.click(screen.getByRole("button", { name: "Read the file" }));
  return { user, file };
}

describe("ImportModule", () => {
  it("reads a file into rows to review, with duplicates left out", async () => {
    const { file } = await readFile();
    expect(budgetApi.uploadStatement).toHaveBeenCalledWith("l1", "a1", file);
    const region = await screen.findByRole("region", { name: "Review import" });
    expect(region).toHaveTextContent("3 rows into Main account · 1 already imported · 2 lines skipped");
    expect(within(region).getByRole("checkbox", { name: "Import CZYNSZ" })).toBeDisabled();
    expect(within(region).getByRole("button", { name: "Import 2 transactions" })).toBeInTheDocument();
    // Income rows offer income categories.
    expect(within(region).getByRole("combobox", { name: "Category of WYNAGRODZENIE" })).toHaveTextContent("Salary");
  });

  it("imports the chosen rows with their categories", async () => {
    const { user } = await readFile();
    const region = await screen.findByRole("region", { name: "Review import" });
    await user.click(within(region).getByRole("checkbox", { name: "Import WYNAGRODZENIE" }));
    await user.selectOptions(within(region).getByRole("combobox", { name: "Category of BIEDRONKA" }), "groc");
    await user.click(within(region).getByRole("button", { name: "Import 1 transaction" }));
    expect(budgetApi.confirmImport).toHaveBeenCalledWith("i1", [
      { index: 0, include: true, category_id: "groc", remember: true },
      { index: 1, include: false, category_id: null, remember: true },
      { index: 2, include: false, category_id: null, remember: true },
    ]);
    expect(await screen.findByRole("region", { name: "Import finished" })).toHaveTextContent("Imported 1 transaction into Main account");
  });

  it("cancelling forgets the unfinished import, and errors show", async () => {
    const { user } = await readFile();
    await user.click(within(await screen.findByRole("region", { name: "Review import" })).getByRole("button", { name: "Cancel" }));
    expect(budgetApi.deleteImport).toHaveBeenCalledWith("i1");
    budgetApi.uploadStatement.mockImplementationOnce(() => Promise.reject(new Error("This file couldn't be read as a bank statement.")));
    await user.upload(screen.getByLabelText("Statement file (CSV)"), new File(["x"], "x.csv"));
    await user.click(screen.getByRole("button", { name: "Read the file" }));
    expect(await screen.findByText("This file couldn't be read as a bank statement.")).toBeInTheDocument();
  });

  it("pre-fills suggested categories, shows Claude's questions and remembers choices", async () => {
    budgetApi.uploadStatement.mockResolvedValue({
      ...review,
      rows: [
        { ...review.rows[0], category_id: "groc", source: "rule", confidence: "high", merchant: "biedronka" },
        review.rows[1],
        { ...review.rows[2], category_id: null, merchant: "acme", question: "Is this your salary?" },
      ],
    });
    const { user } = await readFile();
    const region = await screen.findByRole("region", { name: "Review import" });
    expect(within(region).getByRole("combobox", { name: "Category of BIEDRONKA" })).toHaveValue("groc");
    expect(within(region).getByText("From your rule")).toBeInTheDocument();
    expect(within(region).queryByText(/Remember “biedronka”/)).not.toBeInTheDocument(); // already a rule
    expect(within(region).getByText("Is this your salary?")).toBeInTheDocument();
    expect(region).toHaveTextContent("Claude has 1 question");
    await user.selectOptions(within(region).getByRole("combobox", { name: "Category of WYNAGRODZENIE" }), "salary");
    expect(region).not.toHaveTextContent("Claude has 1 question");
    await user.click(within(region).getByLabelText(/Remember “acme”/));
    await user.click(within(region).getByRole("button", { name: "Import 2 transactions" }));
    expect(budgetApi.confirmImport).toHaveBeenCalledWith("i1", expect.arrayContaining([
      { index: 2, include: true, category_id: "salary", remember: false },
    ]));
  });
});
