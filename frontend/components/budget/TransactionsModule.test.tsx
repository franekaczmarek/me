import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { accounts, categories, ledger, transaction } from "./fixtures";
import { TransactionsModule } from "./TransactionsModule";

const budgetApi = vi.hoisted(() => ({
  accounts: vi.fn(),
  categories: vi.fn(),
  transactions: vi.fn(),
  createTransaction: vi.fn(),
  replaceTransaction: vi.fn(),
  deleteTransaction: vi.fn(),
  createTransfer: vi.fn(),
  replaceTransfer: vi.fn(),
}));
vi.mock("@/lib/budget/api", () => ({ budgetApi }));
vi.mock("@/lib/useHousehold", () => ({ useHousehold: () => null }));
vi.mock("@/lib/dates", () => ({ isoDay: () => "2026-03-04" }));

const items = [
  transaction("Shopping", { category_id: "groc", amount: "-54.20" }),
  transaction("Salary", { date: "2026-03-03", category_id: "salary", amount: "8450.00" }),
  transaction("Saving out", { date: "2026-03-03", amount: "-500.00", transfer_id: "tr", description: "Saving" }),
  transaction("Saving in", { date: "2026-03-03", account_id: "a2", amount: "500.00", transfer_id: "tr", description: "Saving" }),
];

beforeEach(() => {
  budgetApi.accounts.mockResolvedValue(accounts);
  budgetApi.categories.mockResolvedValue(categories);
  budgetApi.transactions.mockResolvedValue({ items, next: null });
  budgetApi.createTransaction.mockResolvedValue({});
});

describe("TransactionsModule", () => {
  it("groups by day with daily totals, labels categories and shows a transfer once", async () => {
    render(<TransactionsModule ledger={ledger} />);
    const today = await screen.findByRole("region", { name: "Today" });
    expect(within(today).getByText("Food › Groceries · Main account")).toBeInTheDocument();
    expect(within(today).getAllByText("-54,20 zł")).toHaveLength(2); // the row and the day's total
    const before = screen.getByRole("region", { name: /3 March/ });
    expect(within(before).getAllByText("Saving")).toHaveLength(1);
    expect(within(before).getByText("Transfer · Main account → Savings")).toBeInTheDocument();
    // Income has a sign; the day total equals it because transfers don't count.
    expect(within(before).getAllByText(/^\+8450,00/)).toHaveLength(2);
    expect(screen.getByRole("region", { name: "Balances" })).toHaveTextContent("1500,00 zł");
  });

  it("shows both sides of a transfer when one account is chosen", async () => {
    render(<TransactionsModule ledger={ledger} />);
    await screen.findByRole("region", { name: "Today" });
    await userEvent.selectOptions(screen.getByLabelText("Account filter"), "Main account");
    await vi.waitFor(() => expect(budgetApi.transactions).toHaveBeenLastCalledWith("l1", { account_id: "a1", q: undefined }));
  });

  it("adds a transaction and reloads", async () => {
    render(<TransactionsModule ledger={ledger} />);
    await userEvent.click(await screen.findByRole("button", { name: "Add transaction" }));
    const panel = screen.getByRole("complementary", { name: "New transaction" });
    await userEvent.type(within(panel).getByLabelText("Amount (PLN)"), "9");
    await userEvent.click(within(panel).getByRole("button", { name: "Add transaction" }));
    expect(budgetApi.createTransaction).toHaveBeenCalledWith("l1", expect.objectContaining({ amount: "-9.00" }));
    await vi.waitFor(() => expect(screen.queryByRole("complementary", { name: "New transaction" })).not.toBeInTheDocument());
    expect(budgetApi.transactions).toHaveBeenCalledTimes(2);
  });

  it("opens a transfer as a transfer", async () => {
    render(<TransactionsModule ledger={ledger} />);
    await userEvent.click(await screen.findByText("Transfer · Main account → Savings"));
    const panel = screen.getByRole("complementary", { name: "Transfer" });
    expect(within(panel).getByLabelText(/Amount/)).toHaveValue("500,00");
  });

  it("loads older transactions page by page", async () => {
    budgetApi.transactions
      .mockResolvedValueOnce({ items: items.slice(0, 1), next: "2026-03-04_Shopping" })
      .mockResolvedValueOnce({ items: [transaction("Old", { date: "2026-02-01" })], next: null });
    render(<TransactionsModule ledger={ledger} />);
    await userEvent.click(await screen.findByRole("button", { name: "Load more" }));
    expect(await screen.findByText("Old")).toBeInTheDocument();
    expect(budgetApi.transactions).toHaveBeenLastCalledWith("l1", { account_id: undefined, q: undefined }, "2026-03-04_Shopping");
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
  });

  it("offers to try again when loading fails", async () => {
    budgetApi.transactions.mockRejectedValueOnce(new Error("down"));
    render(<TransactionsModule ledger={ledger} />);
    await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("region", { name: "Today" })).toBeInTheDocument();
  });
});

describe("TransactionsModule with investments", () => {
  it("labels money moved to investments and points there instead of editing it", async () => {
    budgetApi.transactions.mockResolvedValue({
      items: [transaction("inv", { amount: "-1000.00", description: "Deposit to IKE", transfer_id: "x", investment_id: "i1" })],
      next: null,
    });
    render(<TransactionsModule ledger={ledger} />);
    expect(await screen.findByText("To investments")).toBeInTheDocument();
    await userEvent.click(screen.getByText("Deposit to IKE"));
    expect(screen.getByRole("status")).toHaveTextContent("change it under Investments");
    expect(screen.getByRole("link", { name: "Open Investments" })).toHaveAttribute("href", "/budget/investments");
    expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
  });
});
