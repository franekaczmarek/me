import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LoanDetail } from "@/lib/budget/types";
import { accounts, categories, ledger } from "./fixtures";
import { formatRate, formatTerm, LoansModule, paidShare, parseRate } from "./LoansModule";

const budgetApi = vi.hoisted(() => ({
  loans: vi.fn(),
  loan: vi.fn(),
  accounts: vi.fn(),
  categories: vi.fn(),
  createLoan: vi.fn(),
  updateLoan: vi.fn(),
  deleteLoan: vi.fn(),
  addRate: vi.fn(),
  deleteRate: vi.fn(),
  overpay: vi.fn(),
  deleteOverpayment: vi.fn(),
  simulate: vi.fn(),
}));
vi.mock("@/lib/budget/api", () => ({ budgetApi }));
vi.mock("@/lib/dates", () => ({ isoDay: () => "2026-03-04" }));

const row = (number: number, date: string, balance: string) => ({
  number, date, amount: "1798.65", principal: "300.00", interest: "1498.65", balance, rate: "6",
});
const mortgage: LoanDetail = {
  id: "m1", ledger_id: "l1", name: "Mortgage", principal: "300000.00", rate: "6", kind: "annuity", first_payment: "2026-01-10",
  months: 360, account_id: "a1", category_id: null, balance: "299400.00", current_rate: "6", paid_installments: 2,
  installments_left: 358, interest_paid: "2998.00", interest_left: "344500.00", total_interest: "347498.00",
  next_date: "2026-03-10", next_amount: "1798.65", end_date: "2055-12-10", saved: "0.00", overpaid: "0.00",
  rates: [], overpayments: [],
  schedule: Array.from({ length: 20 }, (_, i) => row(i + 1, `20${26 + Math.floor((i) / 12)}-${String((i % 12) + 1).padStart(2, "0")}-10`, "1")),
};

beforeEach(() => {
  budgetApi.loans.mockResolvedValue([mortgage]);
  budgetApi.loan.mockResolvedValue(mortgage);
  budgetApi.accounts.mockResolvedValue(accounts);
  budgetApi.categories.mockResolvedValue(categories);
  for (const fn of [budgetApi.createLoan, budgetApi.updateLoan, budgetApi.addRate, budgetApi.overpay, budgetApi.deleteRate]) fn.mockResolvedValue(mortgage);
  budgetApi.deleteLoan.mockResolvedValue(undefined);
});

describe("loan helpers", () => {
  it("formats and parses rates, terms and progress", () => {
    expect(formatRate("7.250")).toBe("7.25%");
    expect(parseRate("7,25")).toBe("7.25");
    expect(parseRate("7.25 %")).toBe("7.25");
    expect(parseRate("abc")).toBeNull();
    expect(parseRate("120")).toBeNull();
    expect(formatTerm(360)).toBe("30 years");
    expect(formatTerm(125)).toBe("10 years 5 months");
    expect(formatTerm(1)).toBe("1 month");
    expect(paidShare({ ...mortgage, principal: "1000.00", balance: "250.00" })).toBe(75);
  });
});

describe("LoansModule", () => {
  it("shows the loans, where the chosen one stands and the next installments", async () => {
    render(<LoansModule ledger={ledger} />);
    const list = await screen.findByRole("region", { name: "Loans" });
    expect(within(list).getByRole("button", { name: /Mortgage/ })).toHaveAttribute("aria-pressed", "true");
    const details = await screen.findByRole("region", { name: "Mortgage details" });
    expect(details).toHaveTextContent("Left to repay");
    expect(details).toHaveTextContent("Next installment");
    expect(details).toHaveTextContent("10 Mar 2026");
    expect(details).toHaveTextContent("358 installments left");
    const rows = within(details).getAllByRole("row");
    expect(rows).toHaveLength(13); // header + the last paid one + 11 upcoming
    await userEvent.click(within(details).getByRole("button", { name: "Show all 20 installments" }));
    expect(within(details).getAllByRole("row")).toHaveLength(21);
  });

  it("adds a loan and checks the form", async () => {
    budgetApi.loans.mockResolvedValueOnce([]);
    render(<LoansModule ledger={ledger} />);
    await userEvent.click(await screen.findByRole("button", { name: "Add loan" }));
    const panel = screen.getByRole("complementary", { name: "New loan" });
    await userEvent.type(within(panel).getByLabelText("Name"), "Car");
    await userEvent.type(within(panel).getByLabelText("Amount borrowed"), "40 000");
    await userEvent.click(within(panel).getByRole("button", { name: "Add loan" }));
    expect(panel).toHaveTextContent("Enter the yearly rate");
    await userEvent.type(within(panel).getByLabelText("Yearly rate (%)"), "9,9");
    await userEvent.clear(within(panel).getByLabelText("Number of installments"));
    await userEvent.type(within(panel).getByLabelText("Number of installments"), "48");
    expect(panel).toHaveTextContent("4 years.");
    await userEvent.click(within(panel).getByLabelText("Decreasing"));
    await userEvent.click(within(panel).getByRole("button", { name: "Add loan" }));
    expect(budgetApi.createLoan).toHaveBeenCalledWith("l1", {
      name: "Car", principal: "40000.00", rate: "9.9", kind: "decreasing", first_payment: "2026-03-04", months: 48,
      account_id: "a1", category_id: null,
    });
  });

  it("enters a rate change", async () => {
    render(<LoansModule ledger={ledger} />);
    await userEvent.click(await screen.findByRole("button", { name: "Rate change…" }));
    const panel = screen.getByRole("complementary", { name: "Rate change" });
    expect(within(panel).getByLabelText("From")).toHaveValue("2026-03-10");
    await userEvent.type(within(panel).getByLabelText("New rate (%)"), "7,5");
    await userEvent.click(within(panel).getByRole("button", { name: "Save rate" }));
    expect(budgetApi.addRate).toHaveBeenCalledWith("m1", "2026-03-10", "7.5");
  });

  it("compares both overpayment effects before overpaying", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    budgetApi.simulate.mockResolvedValue({
      shorten: { total_interest: "250000.00", saved: "97000.00", end_date: "2048-06-10", installments_left: 268, next_amount: "1798.65" },
      lower: { total_interest: "310000.00", saved: "37000.00", end_date: "2055-12-10", installments_left: 358, next_amount: "1500.20" },
    });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<LoansModule ledger={ledger} />);
    await user.click(await screen.findByRole("button", { name: "Overpay…" }));
    const panel = screen.getByRole("complementary", { name: "Overpay" });
    await user.type(within(panel).getByLabelText("Amount"), "50000");
    await act(() => vi.advanceTimersByTimeAsync(400));
    expect(budgetApi.simulate).toHaveBeenLastCalledWith("m1", "2026-03-04", "50000.00");
    expect(panel).toHaveTextContent("Ends Jun 2048");
    expect(panel).toHaveTextContent("90 fewer installments");
    expect(panel).toHaveTextContent("1500,20 zł a month");
    expect(panel).toHaveTextContent("Saves 97");
    await user.click(within(panel).getByRole("radio", { name: /Lower installment/ }));
    await user.click(within(panel).getByLabelText(/Record it as spending from Main account/));
    await user.click(within(panel).getByRole("button", { name: "Overpay" }));
    expect(budgetApi.overpay).toHaveBeenCalledWith("m1", { date: "2026-03-04", amount: "50000.00", effect: "lower", record: false });
    vi.useRealTimers();
  });

  it("deletes a loan after confirming", async () => {
    render(<LoansModule ledger={ledger} />);
    await userEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const panel = screen.getByRole("complementary", { name: "Edit loan" });
    expect(within(panel).getByLabelText("Name")).toHaveValue("Mortgage");
    await userEvent.click(within(panel).getByRole("button", { name: "Delete loan" }));
    await userEvent.click(within(panel).getByRole("button", { name: "Delete" }));
    expect(budgetApi.deleteLoan).toHaveBeenCalledWith("m1");
  });
});
