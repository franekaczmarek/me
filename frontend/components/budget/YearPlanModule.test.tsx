import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Ledger, YearLine, YearPlan } from "@/lib/budget/types";
import { ledger } from "./fixtures";
import { PlanBar } from "./PlanBar";
import { YearPlanModule } from "./YearPlanModule";

const budgetApi = vi.hoisted(() => ({
  year: vi.fn(),
  setYearPlan: vi.fn(),
  copyYear: vi.fn(),
  suggestYear: vi.fn(),
  bothBudgets: vi.fn(),
  incomePlan: vi.fn(),
}));
vi.mock("@/lib/budget/api", () => ({ budgetApi }));
vi.mock("@/lib/dates", () => ({ isoDay: () => "2027-02-20" }));

const shared: Ledger = { id: "l2", name: "Ours", currency: "PLN", household_id: "h", owner_id: "me", shared: true };
const clean = (s: string | null) => (s ?? "").replace(/[\u00a0\u202f]/g, " ");

function line(id: string, name: string, fields: Partial<YearLine> = {}): YearLine {
  return {
    category_id: id, parent_id: null, name, kind: "expense", color: "#4cc9a0", monthly: null, planned: "0.00", month_actual: "0.00",
    ytd_planned: "0.00", ytd_actual: "0.00", ytd_diff: "0.00", upcoming: "0.00", ...fields,
  };
}

function plan(fields: Partial<YearPlan> = {}): YearPlan {
  return {
    year: 2027, ledger_id: "l2", shared: true, months_elapsed: 2,
    lines: [
      line("hol", "Holidays", { monthly: "2000.00", planned: "2000.00", month_actual: "12000.00", ytd_planned: "4000.00", ytd_actual: "12000.00", ytd_diff: "-8000.00" }),
      line("food", "Food", { monthly: "1000.00", planned: "1400.00", ytd_planned: "2800.00", ytd_actual: "2000.00", ytd_diff: "800.00" }),
      line("out", "Eating out", { parent_id: "food", monthly: "400.00", planned: "400.00" }),
    ],
    uncategorized_ytd_spending: "0.00", uncategorized_ytd_income: "0.00",
    income: {
      monthly: "6432.66", source: "contributions", ytd_planned: "12865.32", ytd_actual: "12865.32", household: "0.00", frozen: "0.00",
      people: [
        { user_id: "me", name: "Franek", color: "#ff7a6b", is_me: true, percent: "50.00", monthly: "3573.70" },
        { user_id: "her", name: "Ola", color: "#56a8f5", is_me: false, percent: "40.00", monthly: "2858.96" },
      ],
    },
    totals: {
      income: "6432.66", household: "0.00", spending: "3400.00", savings: "3032.66", ytd_income_planned: "12865.32", ytd_income_actual: "12865.32",
      ytd_spending_planned: "6800.00", ytd_spending_actual: "14000.00", ytd_savings_planned: "6065.32", ytd_savings_actual: "-1134.68",
    },
    ...fields,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  budgetApi.year.mockResolvedValue(plan());
  budgetApi.bothBudgets.mockResolvedValue([]);
});

describe("YearPlanModule", () => {
  it("shows the year so far per category, with the household's contributions as income", async () => {
    render(<YearPlanModule ledger={shared} ledgers={[ledger, shared]} />);
    const holidays = await screen.findByRole("listitem", { name: "Holidays" });
    expect(clean(holidays.textContent)).toContain("8000,00 zł over");
    expect(clean(screen.getByRole("listitem", { name: "Food" }).textContent)).toContain("800,00 zł to spare");
    expect(clean(screen.getByRole("listitem", { name: "Food" }).textContent)).toContain("1400,00 zł a month with subcategories");
    const totals = screen.getByRole("region", { name: "Year totals" });
    expect(clean(totals.textContent)).toContain("You: 50% = 3573,70 zł");
    expect(clean(totals.textContent)).toContain("Ola: 40% = 2858,96 zł");
    expect(clean(within(totals).getByLabelText("Year so far").textContent)).toContain("7200,00 zł over");
    expect(budgetApi.year).toHaveBeenCalledWith("l2", 2027);
    expect(budgetApi.incomePlan).not.toHaveBeenCalled(); // the shared budget never asks for salaries
  });

  it("plans a subcategory and saves on blur", async () => {
    budgetApi.setYearPlan.mockResolvedValue(plan());
    render(<YearPlanModule ledger={shared} ledgers={[ledger, shared]} />);
    const food = await screen.findByRole("listitem", { name: "Food" });
    // Opened already because a subcategory has a plan.
    const input = within(food).getByLabelText("Plan a month for Eating out (PLN)");
    fireEvent.change(input, { target: { value: "450,50" } });
    fireEvent.blur(input);
    await waitFor(() => expect(budgetApi.setYearPlan).toHaveBeenCalledWith("l2", 2027, "out", "450.50"));
  });

  it("moves between years and copies last year's plan when nothing is planned", async () => {
    const empty = plan({ lines: [line("hol", "Holidays")], months_elapsed: 0 });
    budgetApi.year.mockResolvedValue(empty);
    budgetApi.copyYear.mockResolvedValue(plan());
    render(<YearPlanModule ledger={shared} ledgers={[ledger, shared]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Copy 2026's plan" }));
    await waitFor(() => expect(budgetApi.copyYear).toHaveBeenCalledWith("l2", 2027, 2026));
    fireEvent.click(screen.getByRole("button", { name: "Next year" }));
    await waitFor(() => expect(budgetApi.year).toHaveBeenLastCalledWith("l2", 2028));
  });

  it("fills plans from bills and loans", async () => {
    budgetApi.suggestYear.mockResolvedValue([{ category_id: "hol", name: "Housing", monthly: "2100.00", sources: ["Mortgage"] }]);
    budgetApi.setYearPlan.mockResolvedValue(plan());
    render(<YearPlanModule ledger={shared} ledgers={[ledger, shared]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Fill from bills & loans" }));
    const box = await screen.findByRole("region", { name: "Suggested plans" });
    expect(clean(box.textContent)).toContain("Mortgage");
    fireEvent.click(within(box).getByRole("button", { name: "Use" }));
    await waitFor(() => expect(budgetApi.setYearPlan).toHaveBeenCalledWith("l2", 2027, "hol", "2100.00"));
  });

  it("shows both budgets side by side", async () => {
    budgetApi.bothBudgets.mockResolvedValue([
      { ledger_id: "l1", name: "My budget", shared: false, totals: plan().totals, accounts: [], savings_balance: "20000.00", other_balance: "3000.00" },
      { ledger_id: "l2", name: "Ours", shared: true, totals: plan().totals, accounts: [], savings_balance: "5000.00", other_balance: "100.00" },
    ]);
    render(<YearPlanModule ledger={shared} ledgers={[ledger, shared]} />);
    const both = await screen.findByRole("region", { name: "Both budgets" });
    expect(clean(within(both).getByLabelText("My budget").textContent)).toContain("20 000,00 zł");
    expect(clean(within(both).getByLabelText("Ours").textContent)).toContain("5000,00 zł");
  });

  it("offers to try again when loading fails", async () => {
    budgetApi.year.mockRejectedValueOnce(new Error("Offline"));
    render(<YearPlanModule ledger={shared} ledgers={[ledger, shared]} />);
    expect(await screen.findByText("Offline")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("listitem", { name: "Holidays" })).toBeInTheDocument();
  });
});

describe("PlanBar", () => {
  it("is coral when over the plan and empty without one", () => {
    const { container, rerender } = render(<PlanBar actual="120.00" planned="100.00" label="Food" />);
    expect(container.querySelector(".bg-\\[\\#ff7a6b\\]")).not.toBeNull();
    rerender(<PlanBar actual="20.00" planned={null} label="Food" />);
    expect(screen.queryByRole("meter")).toBeNull();
  });
});
