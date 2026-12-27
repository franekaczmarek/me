import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { IncomePlan, Ledger, PayMonth } from "@/lib/budget/types";
import { ledger } from "./fixtures";
import { IncomeCard } from "./IncomeCard";

const budgetApi = vi.hoisted(() => ({
  incomePlan: vi.fn(),
  addIncome: vi.fn(),
  updateIncome: vi.fn(),
  deleteIncome: vi.fn(),
  setAbsence: vi.fn(),
  addLeave: vi.fn(),
  deleteLeave: vi.fn(),
  setContribution: vi.fn(),
  saveIncomeSettings: vi.fn(),
  copyIncome: vi.fn(),
  categories: vi.fn(),
  accounts: vi.fn(),
}));
vi.mock("@/lib/budget/api", () => ({ budgetApi }));

const shared: Ledger = { id: "l2", name: "Ours", currency: "PLN", household_id: "h", owner_id: "me", shared: true };
const clean = (s: string | null) => (s ?? "").replace(/[\u00a0\u202f]/g, " ");

const month = (m: number, net: string, buffer: string): PayMonth => ({
  month: m, working_days: 20, gross: "20000.00", sick_pay: "0.00", social: "2742.00", health: "1553.22", costs: "250.00", pit: "1741.00",
  ppk_employee: "0.00", ppk_employer: "0.00", other_net: "0.00", net, actual: m === 1 ? net : null, expected: net, to_buffer: "100.00", buffer,
});

function plan(fields: Partial<IncomePlan> = {}): IncomePlan {
  return {
    year: 2027, exists: true, params_year: 2027,
    settings: { pit2: true, kup_raised: false, ppk: false, ppk_employee_pct: "2.00", ppk_employer_pct: "1.50", income_category_ids: [], buffer_account_id: null },
    items: [{ id: "i1", kind: "salary", label: "Job", amount: "20000.00", from_month: 1, to_month: 12, months: [], creative_pct: "0.00", employer: "" }],
    absences: [{ month: 2, kind: "sick", days: 3 }],
    days_off: [{ id: "d1", start_date: "2027-03-01", end_date: "2027-03-03", kind: "unpaid" }],
    months: Array.from({ length: 12 }, (_, i) => month(i + 1, i < 7 ? "13963.78" : "10000.00", i < 11 ? `${(i + 1) * 1000}.00` : "0.00")),
    gross: "240000.00", net: "150000.00", average: "12500.00", pit_advances: "30000.00", annual_pit: "30000.00", settlement: "0.00",
    short_from: null, lowest_buffer: "0.00", contributions: [{ ledger_id: "l2", ledger_name: "Ours", percent: "50.00", monthly: "6250.00" }],
    spendable: "6250.00", buffer: null, ...fields,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  budgetApi.incomePlan.mockResolvedValue(plan());
  budgetApi.categories.mockResolvedValue([]);
  budgetApi.accounts.mockResolvedValue([]);
});

describe("IncomeCard", () => {
  it("shows the spendable average, the frozen money and what goes to the household", async () => {
    render(<IncomeCard year={2027} ledger={ledger} shared={[shared]} onChanged={() => {}} />);
    const card = await screen.findByRole("region", { name: "My income" });
    expect(clean(card.textContent)).toContain("12 500,00 zł");
    expect(clean(card.textContent)).toContain("Only you see this");
    expect(clean(card.textContent)).toContain("1000,00 zł"); // frozen after January's pay arrived
    expect(clean(card.textContent)).toContain("Peaks at 11 000,00 zł after Nov");
    expect(clean(within(card).getByLabelText("To the household").textContent)).toContain("= 6250,00 zł a month");
    expect(screen.getByRole("img", { name: "Net pay a month against the average" })).toBeInTheDocument();
  });

  it("adds a bonus in chosen months", async () => {
    budgetApi.addIncome.mockResolvedValue(plan());
    const changed = vi.fn();
    render(<IncomeCard year={2027} ledger={ledger} shared={[]} onChanged={changed} />);
    fireEvent.click(await screen.findByRole("button", { name: "+ Bonus" }));
    const form = screen.getByRole("form", { name: "Bonus form" });
    fireEvent.change(within(form).getByLabelText("Gross (PLN)"), { target: { value: "5 000" } });
    fireEvent.click(within(form).getByRole("button", { name: "Jun" }));
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(budgetApi.addIncome).toHaveBeenCalledWith(2027, expect.objectContaining({ kind: "bonus", amount: "5000.00", months: [6, 12] })),
    );
    expect(changed).toHaveBeenCalled();
  });

  it("changes the salary from a month: the old one ends the month before", async () => {
    budgetApi.updateIncome.mockResolvedValue(plan());
    budgetApi.addIncome.mockResolvedValue(plan());
    render(<IncomeCard year={2027} ledger={ledger} shared={[]} onChanged={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Change from…" }));
    const form = screen.getByRole("form", { name: "Salary form" });
    fireEvent.change(within(form).getByLabelText("Gross a month (PLN)"), { target: { value: "25000" } });
    fireEvent.change(within(form).getByLabelText("Changes from"), { target: { value: "7" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(budgetApi.addIncome).toHaveBeenCalledWith(2027, expect.objectContaining({ amount: "25000.00", from_month: 7, to_month: 12 })));
    expect(budgetApi.updateIncome).toHaveBeenCalledWith("i1", expect.objectContaining({ from_month: 1, to_month: 6 }));
  });

  it("adds and removes sick days", async () => {
    budgetApi.setAbsence.mockResolvedValue(plan());
    render(<IncomeCard year={2027} ledger={ledger} shared={[]} onChanged={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Remove Feb sick days" }));
    await waitFor(() => expect(budgetApi.setAbsence).toHaveBeenCalledWith(2027, { month: 2, kind: "sick", days: 0 }));

    budgetApi.deleteLeave.mockResolvedValue(plan());
    fireEvent.click(screen.getByRole("button", { name: "Remove unpaid leave 1 Mar – 3 Mar" }));
    await waitFor(() => expect(budgetApi.deleteLeave).toHaveBeenCalledWith(2027, "d1"));

    budgetApi.addLeave.mockResolvedValue(plan());
    fireEvent.click(screen.getByRole("button", { name: "Add days" }));
    expect(screen.getByText("Choose the first day.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("First day"), { target: { value: "2027-01-11" } });
    fireEvent.change(screen.getByLabelText("Last day"), { target: { value: "2027-01-10" } });
    fireEvent.click(screen.getByRole("button", { name: "Add days" }));
    expect(screen.getByText("The last day can't be before the first one.")).toBeInTheDocument();
    expect(budgetApi.addLeave).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Last day"), { target: { value: "2027-01-15" } });
    fireEvent.click(screen.getByRole("button", { name: "Add days" }));
    await waitFor(() => expect(budgetApi.addLeave).toHaveBeenCalledWith(2027, { start_date: "2027-01-11", end_date: "2027-01-15", kind: "sick" }));
    await waitFor(() => expect(screen.getByLabelText("First day")).toHaveValue(""));
  });

  it("sets the household percent on blur", async () => {
    budgetApi.setContribution.mockResolvedValue(plan());
    render(<IncomeCard year={2027} ledger={ledger} shared={[shared]} onChanged={() => {}} />);
    const input = await screen.findByLabelText("Percent of my pay to Ours");
    fireEvent.change(input, { target: { value: "60" } });
    fireEvent.blur(input);
    await waitFor(() => expect(budgetApi.setContribution).toHaveBeenCalledWith("l2", 2027, "60"));
  });

  it("warns when pay comes later than it is spent, and shows the spring settlement", async () => {
    budgetApi.incomePlan.mockResolvedValue(plan({ short_from: 3, lowest_buffer: "-4000.00", settlement: "16819.00" }));
    render(<IncomeCard year={2027} ledger={ledger} shared={[]} onChanged={() => {}} />);
    expect(clean((await screen.findByText(/comes late in the year/)).textContent)).toContain("from Mar spending the average needs up to 4000,00 zł");
    expect(screen.getByText("Tax to pay in spring")).toBeInTheDocument();
  });

  it("shows the months table and tax settings", async () => {
    budgetApi.saveIncomeSettings.mockResolvedValue(plan());
    render(<IncomeCard year={2027} ledger={ledger} shared={[]} onChanged={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Show months" }));
    expect(screen.getAllByRole("row")).toHaveLength(13);
    fireEvent.click(screen.getByRole("button", { name: "Tax settings" }));
    fireEvent.click(screen.getByLabelText(/PPK/));
    await waitFor(() => expect(budgetApi.saveIncomeSettings).toHaveBeenCalledWith(2027, expect.objectContaining({ ppk: true })));
  });
});
