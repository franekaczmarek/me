import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { accounts, categories, ledger } from "./fixtures";
import { SmartTransactionAdd } from "./SmartTransactionAdd";

const budgetApi = vi.hoisted(() => ({ parse: vi.fn(), createTransaction: vi.fn() }));
vi.mock("@/lib/budget/api", () => ({ budgetApi }));

const groceries = categories.find((c) => c.kind === "expense" && c.parent_id)!;

beforeEach(() => {
  budgetApi.parse.mockResolvedValue({
    transactions: [
      { date: "2026-03-03", amount: "-54.20", description: "Biedronka", payee: "", category_id: groceries.id, account_id: "a1", category_source: "rule" },
      { date: "2026-03-04", amount: "8450.00", description: "Pensja", payee: "ACME", category_id: null, account_id: "a1", category_source: null },
    ],
    warnings: ["“Old” pointed to 2025-01-01; it was set to today."],
  });
  budgetApi.createTransaction.mockResolvedValue({});
});

describe("SmartTransactionAdd", () => {
  it("reads a note into drafts and adds the chosen ones as edited", async () => {
    const onAdded = vi.fn();
    render(<SmartTransactionAdd ledger={ledger} accounts={accounts} categories={categories} onAdded={onAdded} />);
    await userEvent.type(screen.getByLabelText("Describe transactions"), "biedronka 54,20 wczoraj, pensja 8450");
    await userEvent.click(screen.getByRole("button", { name: "Read" }));
    expect(budgetApi.parse).toHaveBeenCalledWith("l1", "biedronka 54,20 wczoraj, pensja 8450");
    const drafts = await screen.findByRole("list", { name: "Drafts" });
    expect(screen.getByText(/pointed to 2025-01-01/)).toBeInTheDocument();
    const shop = within(drafts).getByRole("listitem", { name: "Biedronka" });
    expect(within(shop).getByRole("combobox", { name: "Category of Biedronka" })).toHaveValue(groceries.id);
    expect(shop).toHaveTextContent("-54,20 zł");
    expect(within(drafts).getByRole("listitem", { name: "Pensja" })).toHaveTextContent("+8450,00 zł");
    await userEvent.selectOptions(within(shop).getByRole("combobox", { name: "Account of Biedronka" }), "a2");
    await userEvent.click(within(drafts).getByRole("checkbox", { name: "Add Pensja" }));
    await userEvent.click(screen.getByRole("button", { name: "Add 1 transaction" }));
    expect(budgetApi.createTransaction).toHaveBeenCalledTimes(1);
    expect(budgetApi.createTransaction).toHaveBeenCalledWith("l1", expect.objectContaining({
      account_id: "a2", date: "2026-03-03", amount: "-54.20", description: "Biedronka", category_id: groceries.id, status: "actual",
    }));
    expect(onAdded).toHaveBeenCalled();
    expect(screen.queryByRole("list", { name: "Drafts" })).not.toBeInTheDocument();
  });

  it("shows when Claude can't read the note", async () => {
    budgetApi.parse.mockRejectedValueOnce(new Error("Can't reach Claude right now."));
    render(<SmartTransactionAdd ledger={ledger} accounts={accounts} categories={categories} onAdded={vi.fn()} />);
    await userEvent.type(screen.getByLabelText("Describe transactions"), "x 5");
    await userEvent.click(screen.getByRole("button", { name: "Read" }));
    expect(await screen.findByText("Can't reach Claude right now.")).toBeInTheDocument();
  });
});
