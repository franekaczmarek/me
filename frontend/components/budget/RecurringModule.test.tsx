import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Occurrence, Recurring } from "@/lib/budget/types";
import { accounts, categories, ledger } from "./fixtures";
import { RecurringModule } from "./RecurringModule";

const budgetApi = vi.hoisted(() => ({
  recurring: vi.fn(),
  occurrences: vi.fn(),
  accounts: vi.fn(),
  categories: vi.fn(),
  createRecurring: vi.fn(),
  replaceRecurring: vi.fn(),
  deleteRecurring: vi.fn(),
  pay: vi.fn(),
  skip: vi.fn(),
  reopenOccurrence: vi.fn(),
}));
vi.mock("@/lib/budget/api", () => ({ budgetApi }));
vi.mock("@/lib/useHousehold", () => ({ useHousehold: () => null }));
vi.mock("@/lib/dates", () => ({ isoDay: () => "2026-03-04" }));

const rent: Recurring = {
  id: "r1", ledger_id: "l1", name: "Rent", amount: "-2500.00", account_id: "a1", category_id: null, payee: "", frequency: "monthly",
  every: 1, starts_on: "2026-01-10", ends_on: null, create_task: true, lead_days: 3, assignee_id: null, active: true,
  next_due: "2026-03-10", overdue: 1,
};
const occ = (id: string, fields: Partial<Occurrence> = {}): Occurrence => ({
  id, ledger_id: "l1", recurring_id: "r1", due_date: "2026-03-10", amount: "-2500.00", status: "planned", transaction_id: null,
  task_id: "t1", paid_at: null, name: "Rent", account_id: "a1", category_id: null, ...fields,
});

beforeEach(() => {
  budgetApi.recurring.mockResolvedValue([rent]);
  budgetApi.occurrences.mockResolvedValue([occ("late", { due_date: "2026-02-10" }), occ("o1"), occ("paid", { due_date: "2026-04-10", status: "paid" })]);
  budgetApi.accounts.mockResolvedValue(accounts);
  budgetApi.categories.mockResolvedValue(categories);
  for (const fn of [budgetApi.createRecurring, budgetApi.pay, budgetApi.skip, budgetApi.reopenOccurrence]) fn.mockResolvedValue({});
});

describe("RecurringModule", () => {
  it("lists what's coming up, late ones first, and the repeating items", async () => {
    render(<RecurringModule ledger={ledger} />);
    const upcoming = await screen.findByRole("region", { name: "Coming up" });
    const rows = within(upcoming).getAllByRole("listitem");
    expect(rows.map((r) => r.getAttribute("aria-label"))).toEqual(["Rent, 2026-02-10", "Rent, 2026-03-10", "Rent, 2026-04-10"]);
    expect(within(rows[0]).getByText("22 days late")).toBeInTheDocument();
    expect(within(rows[1]).getByText("in 6 days")).toBeInTheDocument();
    expect(within(rows[2]).getByText("Paid")).toBeInTheDocument();
    const items = screen.getByRole("region", { name: "Bills and income" });
    expect(within(items).getByText("Every month on the 10th · next in 6 days · 1 unpaid")).toBeInTheDocument();
  });

  it("pays, skips and undoes, then reloads", async () => {
    render(<RecurringModule ledger={ledger} />);
    const upcoming = await screen.findByRole("region", { name: "Coming up" });
    await userEvent.click(within(within(upcoming).getByRole("listitem", { name: "Rent, 2026-03-10" })).getByRole("button", { name: "Mark paid" }));
    expect(budgetApi.pay).toHaveBeenCalledWith("o1");
    await userEvent.click(within(within(upcoming).getByRole("listitem", { name: "Rent, 2026-02-10" })).getByRole("button", { name: "Skip" }));
    expect(budgetApi.skip).toHaveBeenCalledWith("late");
    await userEvent.click(within(within(upcoming).getByRole("listitem", { name: "Rent, 2026-04-10" })).getByRole("button", { name: "Undo" }));
    expect(budgetApi.reopenOccurrence).toHaveBeenCalledWith("paid");
    await vi.waitFor(() => expect(budgetApi.recurring).toHaveBeenCalledTimes(4));
  });

  it("adds a monthly bill with a reminder", async () => {
    render(<RecurringModule ledger={ledger} />);
    await userEvent.click(await screen.findByRole("button", { name: "Add bill or income" }));
    const panel = screen.getByRole("complementary", { name: "New bill or income" });
    await userEvent.type(within(panel).getByLabelText("Name"), "Internet");
    await userEvent.type(within(panel).getByLabelText("Amount (PLN)"), "89,99");
    await userEvent.clear(within(panel).getByLabelText("First due date"));
    await userEvent.type(within(panel).getByLabelText("First due date"), "2026-03-15");
    expect(within(panel).getByText("Every month on the 15th")).toBeInTheDocument();
    await userEvent.click(within(panel).getByRole("button", { name: "Add bill" }));
    expect(budgetApi.createRecurring).toHaveBeenCalledWith("l1", expect.objectContaining({
      name: "Internet", amount: "-89.99", frequency: "monthly", every: 1, starts_on: "2026-03-15", create_task: true, lead_days: 3,
    }));
  });

  it("makes income without a reminder unless asked", async () => {
    render(<RecurringModule ledger={ledger} />);
    await userEvent.click(await screen.findByRole("button", { name: "Add bill or income" }));
    const panel = screen.getByRole("complementary", { name: "New bill or income" });
    await userEvent.click(within(panel).getByRole("button", { name: "Income" }));
    expect(within(panel).getByLabelText("Remind me in To-do")).not.toBeChecked();
    await userEvent.type(within(panel).getByLabelText("Name"), "Salary");
    await userEvent.type(within(panel).getByLabelText("Amount (PLN)"), "8450");
    await userEvent.click(within(panel).getByRole("button", { name: "Add income" }));
    expect(budgetApi.createRecurring).toHaveBeenCalledWith("l1", expect.objectContaining({ amount: "8450.00", create_task: false }));
  });
});

describe("RecurringModule with a loan", () => {
  it("links a loan's installments to Loans instead of editing them", async () => {
    budgetApi.recurring.mockResolvedValue([{ ...rent, id: "r2", name: "Mortgage", loan_id: "loan1" }]);
    render(<RecurringModule ledger={ledger} />);
    const link = await screen.findByRole("link", { name: /Mortgage/ });
    expect(link).toHaveAttribute("href", "/budget/loans");
  });
});
