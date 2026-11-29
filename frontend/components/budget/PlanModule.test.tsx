import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MonthSummary } from "@/lib/budget/types";
import { ledger } from "./fixtures";
import { PlanModule } from "./PlanModule";

const budgetApi = vi.hoisted(() => ({ month: vi.fn(), setPlan: vi.fn(), copyPreviousPlan: vi.fn() }));
vi.mock("@/lib/budget/api", () => ({ budgetApi }));
vi.mock("@/lib/dates", () => ({ isoDay: () => "2026-03-04" }));

const summary = (fields: Partial<MonthSummary> = {}): MonthSummary => ({
  month: "2026-03",
  lines: [
    { category_id: "food", name: "Food", kind: "expense", color: "#4cc9a0", planned: "1400.00", actual: "1550.50", upcoming: "0.00" },
    { category_id: "home", name: "Home", kind: "expense", color: "#56a8f5", planned: "2700.00", actual: "200.00", upcoming: "2500.00" },
    { category_id: "fun", name: "Fun", kind: "expense", color: "#9b87f5", planned: null, actual: "0.00", upcoming: "0.00" },
    { category_id: "salary", name: "Salary", kind: "income", color: "#4cc9a0", planned: "8450.00", actual: "0.00", upcoming: "8450.00" },
  ],
  uncategorized_income: "0.00",
  uncategorized_spending: "12.00",
  totals: {
    income_planned: "8450.00", income_actual: "0.00", income_upcoming: "8450.00",
    spending_planned: "4100.00", spending_actual: "1762.50", spending_upcoming: "2500.00",
  },
  ...fields,
});

beforeEach(() => {
  budgetApi.month.mockResolvedValue(summary());
  budgetApi.setPlan.mockResolvedValue(summary());
});

describe("PlanModule", () => {
  it("shows plan against actual, with what's left, over, or due", async () => {
    render(<PlanModule ledger={ledger} />);
    const spending = await screen.findByRole("region", { name: "Spending" });
    const food = within(spending).getByRole("listitem", { name: "Food" });
    expect(within(food).getByText("150,50 zł over")).toBeInTheDocument();
    expect(within(food).getByRole("meter")).toHaveAttribute("aria-valuenow", "1550.5");
    const home = within(spending).getByRole("listitem", { name: "Home" });
    expect(within(home).getByText("2500,00 zł left")).toBeInTheDocument();
    expect(within(home).getByText("2500,00 zł in bills due")).toBeInTheDocument();
    expect(within(within(spending).getByRole("listitem", { name: "Fun" })).getByText("Not planned")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Income" })).getByText("8450,00 zł expected")).toBeInTheDocument();
    expect(screen.getByText(/Uncategorized spending this month: 12,00/)).toBeInTheDocument();
  });

  it("saves a plan when the field is left, and removes it when emptied", async () => {
    render(<PlanModule ledger={ledger} />);
    const input = await screen.findByLabelText("Plan for Fun (PLN)");
    await userEvent.type(input, "250,5{Enter}");
    expect(budgetApi.setPlan).toHaveBeenCalledWith("l1", "2026-03", "fun", "250.50");
    const food = screen.getByLabelText("Plan for Food (PLN)");
    await userEvent.clear(food);
    await userEvent.tab();
    expect(budgetApi.setPlan).toHaveBeenLastCalledWith("l1", "2026-03", "food", null);
  });

  it("refuses a plan that isn't an amount", async () => {
    render(<PlanModule ledger={ledger} />);
    const input = await screen.findByLabelText("Plan for Fun (PLN)");
    await userEvent.type(input, "abc{Enter}");
    expect(budgetApi.setPlan).not.toHaveBeenCalled();
  });

  it("moves between months and copies last month's plan into an empty one", async () => {
    render(<PlanModule ledger={ledger} />);
    await screen.findByRole("region", { name: "Spending" });
    budgetApi.month.mockResolvedValue(summary({ month: "2026-04", lines: summary().lines.map((l) => ({ ...l, planned: null })) }));
    await userEvent.click(screen.getByRole("button", { name: "Next month" }));
    expect(screen.getByRole("heading", { name: "April 2026" })).toBeInTheDocument();
    expect(budgetApi.month).toHaveBeenLastCalledWith("l1", "2026-04");
    budgetApi.copyPreviousPlan.mockResolvedValue(summary({ month: "2026-04" }));
    await userEvent.click(await screen.findByRole("button", { name: "Copy last month's plan" }));
    expect(budgetApi.copyPreviousPlan).toHaveBeenCalledWith("l1", "2026-04");
    expect(await screen.findByLabelText("Plan for Food (PLN)")).toHaveValue("1400");
    await userEvent.click(screen.getByRole("button", { name: "This month" }));
    expect(budgetApi.month).toHaveBeenLastCalledWith("l1", "2026-03");
  });
});
