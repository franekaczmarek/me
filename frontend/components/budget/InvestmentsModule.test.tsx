import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { InvestmentDetail } from "@/lib/budget/types";
import { accounts, ledger } from "./fixtures";
import { formatPercent, InvestmentsModule, needsValue } from "./InvestmentsModule";

const budgetApi = vi.hoisted(() => ({
  investments: vi.fn(),
  investment: vi.fn(),
  accounts: vi.fn(),
  createInvestment: vi.fn(),
  updateInvestment: vi.fn(),
  deleteInvestment: vi.fn(),
  addEntry: vi.fn(),
  deleteEntry: vi.fn(),
}));
vi.mock("@/lib/budget/api", () => ({ budgetApi }));
vi.mock("@/lib/dates", () => ({ isoDay: () => "2026-03-04" }));

const ike: InvestmentDetail = {
  id: "i1", ledger_id: "l1", name: "IKE", kind: "ike", archived: false, value: "12600.00", invested: "11000.00", gain: "1600.00",
  return_rate: "0.1455", xirr: 0.1234, income: "150.00", fees: "20.00", last_valued: "2025-10-31",
  entries: [
    { id: "e1", investment_id: "i1", date: "2025-12-31", kind: "value", amount: "12600.00", account_id: null, transaction_id: null, note: "" },
    { id: "e2", investment_id: "i1", date: "2025-01-15", kind: "deposit", amount: "11000.00", account_id: "a1", transaction_id: "t1", note: "" },
  ],
  history: [
    { date: "2025-01-31", value: "11000.00", invested: "11000.00" },
    { date: "2026-03-04", value: "12600.00", invested: "11000.00" },
  ],
};

beforeEach(() => {
  budgetApi.investments.mockResolvedValue({ investments: [ike], value: "12600.00", invested: "11000.00", gain: "1600.00", history: ike.history });
  budgetApi.investment.mockResolvedValue(ike);
  budgetApi.accounts.mockResolvedValue(accounts);
  for (const fn of [budgetApi.createInvestment, budgetApi.addEntry, budgetApi.deleteEntry, budgetApi.updateInvestment]) fn.mockResolvedValue(ike);
  budgetApi.deleteInvestment.mockResolvedValue(undefined);
});

describe("investment helpers", () => {
  it("formats returns and spots stale values", () => {
    expect(formatPercent("0.1455")).toBe("+14.6%");
    expect(formatPercent(-0.05)).toBe("-5.0%");
    expect(formatPercent(null)).toBe("—");
    expect(needsValue(ike, "2026-03-04")).toBe(true); // over 90 days since 31 Oct
    expect(needsValue(ike, "2026-01-15")).toBe(false);
    expect(needsValue({ ...ike, last_valued: null, invested: "0.00" }, "2026-03-04")).toBe(false);
  });
});

describe("InvestmentsModule", () => {
  it("shows the portfolio, the chosen investment's figures and entries", async () => {
    render(<InvestmentsModule ledger={ledger} />);
    const list = await screen.findByRole("region", { name: "Investments" });
    expect(within(list).getByRole("button", { name: /IKE/ })).toHaveTextContent("update its value");
    const details = await screen.findByRole("region", { name: "IKE details" });
    expect(details).toHaveTextContent("+14.6%");
    expect(details).toHaveTextContent("+12.3%");
    const entries = within(details).getByRole("list", { name: "Entries" });
    expect(entries).toHaveTextContent("Deposit · from Main account");
    await userEvent.click(within(entries).getAllByRole("button", { name: "Remove" })[1]);
    expect(budgetApi.deleteEntry).toHaveBeenCalledWith("e2");
  });

  it("records a deposit from a budget account and a new value", async () => {
    render(<InvestmentsModule ledger={ledger} />);
    await userEvent.click(await screen.findByRole("button", { name: "Add entry…" }));
    const panel = screen.getByRole("complementary", { name: "New entry" });
    expect(within(panel).getByLabelText("What")).toHaveValue("deposit");
    await userEvent.type(within(panel).getByLabelText("Amount"), "2 000");
    expect(within(panel).getByLabelText("From account")).toHaveValue("a1");
    await userEvent.click(within(panel).getByRole("button", { name: "Save" }));
    expect(budgetApi.addEntry).toHaveBeenCalledWith("i1", { date: "2026-03-04", kind: "deposit", amount: "2000.00", account_id: "a1", note: "" });

    await userEvent.click(await screen.findByRole("button", { name: "Update value…" }));
    const value = screen.getByRole("complementary", { name: "New entry" });
    expect(within(value).queryByLabelText("From account")).not.toBeInTheDocument();
    await userEvent.type(within(value).getByLabelText("Total value"), "13100");
    await userEvent.click(within(value).getByRole("button", { name: "Save" }));
    expect(budgetApi.addEntry).toHaveBeenLastCalledWith("i1", { date: "2026-03-04", kind: "value", amount: "13100.00", account_id: null, note: "" });
  });

  it("adds an investment", async () => {
    budgetApi.investments.mockResolvedValueOnce({ investments: [], value: "0.00", invested: "0.00", gain: "0.00", history: [] });
    render(<InvestmentsModule ledger={ledger} />);
    await userEvent.click(await screen.findByRole("button", { name: "Add investment" }));
    const panel = screen.getByRole("complementary", { name: "New investment" });
    await userEvent.click(within(panel).getByRole("button", { name: "Add investment" }));
    expect(panel).toHaveTextContent("Give it a name");
    await userEvent.type(within(panel).getByLabelText("Name"), "Bonds 2030");
    await userEvent.selectOptions(within(panel).getByLabelText("Kind"), "bonds");
    await userEvent.click(within(panel).getByRole("button", { name: "Add investment" }));
    expect(budgetApi.createInvestment).toHaveBeenCalledWith("l1", { name: "Bonds 2030", kind: "bonds", archived: false });
  });
});
