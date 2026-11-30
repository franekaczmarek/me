import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MonthSummary } from "@/lib/budget/types";
import { accounts, ledger } from "./fixtures";
import { OverviewModule } from "./OverviewModule";

const budgetApi = vi.hoisted(() => ({ month: vi.fn(), trend: vi.fn(), accounts: vi.fn(), occurrences: vi.fn(), netWorth: vi.fn() }));
vi.mock("@/lib/budget/api", () => ({ budgetApi }));
vi.mock("@/lib/dates", () => ({ isoDay: () => "2026-03-04" }));

const summary: MonthSummary = {
  month: "2026-03",
  lines: [
    { category_id: "food", name: "Food", kind: "expense", color: "#4cc9a0", planned: "1000.00", actual: "1200.00", upcoming: "0.00" },
    { category_id: "home", name: "Home", kind: "expense", color: "#56a8f5", planned: "3000.00", actual: "100.00", upcoming: "2500.00" },
  ],
  uncategorized_income: "0.00",
  uncategorized_spending: "0.00",
  totals: {
    income_planned: "0.00", income_actual: "8450.00", income_upcoming: "0.00",
    spending_planned: "4000.00", spending_actual: "1300.00", spending_upcoming: "2500.00",
  },
};
const clean = (s: string | null) => (s ?? "").replace(/[  ]/g, " ");

beforeEach(() => {
  budgetApi.month.mockResolvedValue(summary);
  budgetApi.trend.mockResolvedValue([{ month: "2026-03", income: "8450.00", spending: "1300.00" }]);
  budgetApi.accounts.mockResolvedValue(accounts);
  budgetApi.netWorth.mockResolvedValue({ accounts: "1500.00", investments: "0.00", loans: "0.00", total: "1500.00" });
  budgetApi.occurrences.mockResolvedValue([
    { id: "o1", ledger_id: "l1", recurring_id: "r", due_date: "2026-03-10", amount: "-2500.00", status: "planned", transaction_id: null,
      task_id: null, paid_at: null, name: "Rent", account_id: "a1", category_id: null },
    { id: "o2", ledger_id: "l1", recurring_id: "r", due_date: "2026-03-05", amount: "-50.00", status: "paid", transaction_id: "t",
      task_id: null, paid_at: null, name: "Paid already", account_id: "a1", category_id: null },
  ]);
});

describe("OverviewModule", () => {
  it("shows the month's tiles, what's due soon and what's over plan", async () => {
    render(<OverviewModule ledger={ledger} />);
    expect(clean((await screen.findByRole("region", { name: "Spent" })).textContent)).toContain("1300,00 zł");
    expect(clean(screen.getByRole("region", { name: "Left this month" }).textContent)).toContain("+7150,00 zł");
    expect(clean(screen.getByRole("region", { name: "Left this month" }).textContent)).toContain("2500,00 zł in bills still to pay");
    expect(clean(screen.getByRole("region", { name: "All accounts" }).textContent)).toContain("1500,00 zł");
    const soon = screen.getByRole("region", { name: "Due soon" });
    expect(within(soon).getByText("Rent")).toBeInTheDocument();
    expect(within(soon).queryByText("Paid already")).not.toBeInTheDocument();
    const over = screen.getByRole("region", { name: "Over plan" });
    expect(clean(over.textContent)).toContain("Food200,00 zł over");
    expect(budgetApi.trend).toHaveBeenCalledWith("l1", "2026-03", 12);
    expect(budgetApi.occurrences).toHaveBeenCalledWith("l1", "2026-03-04", expect.any(String)); // isoDay is mocked: the end date isn't meaningful here
  });

  it("shows the net worth once there are investments or loans", async () => {
    budgetApi.netWorth.mockResolvedValue({ accounts: "1500.00", investments: "20000.00", loans: "250000.00", total: "-228500.00" });
    render(<OverviewModule ledger={ledger} />);
    const tile = await screen.findByRole("region", { name: "Net worth" });
    expect(clean(tile.textContent)).toContain("-228 500,00 zł");
    expect(clean(tile.textContent)).toContain("Accounts 1500,00 zł · investments 20 000,00 zł · loans −250 000,00 zł");
    expect(screen.queryByRole("region", { name: "All accounts" })).not.toBeInTheDocument();
  });
});
