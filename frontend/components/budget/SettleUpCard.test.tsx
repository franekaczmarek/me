import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Balances } from "@/lib/budget/types";
import { ledger } from "./fixtures";
import { SettleUpCard } from "./SettleUpCard";

const budgetApi = vi.hoisted(() => ({ balances: vi.fn(), settlements: vi.fn(), settle: vi.fn(), deleteSettlement: vi.fn() }));
vi.mock("@/lib/budget/api", () => ({ budgetApi }));
vi.mock("@/lib/dates", () => ({ isoDay: () => "2026-03-04" }));

const shared = { ...ledger, shared: true, household_id: "h1" };
const people = [
  { user_id: "me", name: "Franek", color: "#ff7a6b", is_me: true, deposited: "1000.00", paid: "0.00", share: "1015.00", net: "-15.00" },
  { user_id: "j", name: "Julia", color: "#56a8f5", is_me: false, deposited: "2000.00", paid: "0.00", share: "1015.00", net: "985.00" },
];
const owing: Balances = {
  people,
  debts: [{ from_user_id: "me", from_name: "Franek", to_user_id: "j", to_name: "Julia", amount: "15.00" }],
  unspent_deposits: "970.00",
};
const clean = (s: string | null) => (s ?? "").replace(/[  ]/g, " ");

beforeEach(() => {
  budgetApi.balances.mockResolvedValue(owing);
  budgetApi.settlements.mockResolvedValue([]);
  budgetApi.settle.mockResolvedValue({});
  budgetApi.deleteSettlement.mockResolvedValue(undefined);
});

describe("SettleUpCard", () => {
  it("says who owes whom from the user's side", async () => {
    render(<SettleUpCard ledger={shared} />);
    expect(clean((await screen.findByText(/You owe Julia/)).textContent)).toBe("You owe Julia 15,00 zł");
    budgetApi.balances.mockResolvedValue({ ...owing, debts: [{ ...owing.debts[0], from_user_id: "j", from_name: "Julia", to_user_id: "me", to_name: "Franek" }] });
    render(<SettleUpCard ledger={shared} />);
    expect(clean((await screen.findByText(/Julia owes you/)).textContent)).toBe("Julia owes you 15,00 zł");
  });

  it("records a payback (editable amount) and reloads", async () => {
    render(<SettleUpCard ledger={shared} />);
    await userEvent.click(await screen.findByRole("button", { name: "Record payment" }));
    const amount = screen.getByLabelText("Amount paid back");
    expect(amount).toHaveValue("15,00");
    await userEvent.clear(amount);
    await userEvent.type(amount, "10");
    budgetApi.balances.mockResolvedValue({ ...owing, debts: [] });
    await userEvent.click(screen.getByRole("button", { name: "Paid back" }));
    expect(budgetApi.settle).toHaveBeenCalledWith("l1", { from_user_id: "me", to_user_id: "j", amount: "10.00", date: "2026-03-04" });
    expect(await screen.findByText("All square 🎉")).toBeInTheDocument();
  });

  it("lists paybacks and deletes one after confirming", async () => {
    budgetApi.settlements.mockResolvedValue([
      { id: "s1", ledger_id: "l1", from_user_id: "me", to_user_id: "j", amount: "10.00", date: "2026-03-01", note: "", created_at: "" },
    ]);
    render(<SettleUpCard ledger={shared} />);
    await userEvent.click(await screen.findByText("Paybacks (1)"));
    expect(clean(screen.getByText(/Franek → Julia/).textContent)).toContain("2026-03-01: Franek → Julia 10,00 zł");
    await userEvent.click(screen.getByRole("button", { name: "Delete…" }));
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(budgetApi.deleteSettlement).toHaveBeenCalledWith("s1");
  });

  it("shows who put in what, and deposits not spent yet", async () => {
    render(<SettleUpCard ledger={shared} />);
    await screen.findByRole("list", { name: "Who put in what" });
    expect(clean(screen.getByRole("listitem", { name: "Julia" }).textContent)).toBe(
      "JJulia+985,00 złDeposited 2000,00 zł · Paid 0,00 zł · Share 1015,00 zł", // avatar initial + name
    );
    expect(clean(screen.getByText(/Deposits not spent yet/).textContent)).toContain("970,00 zł");
  });
});
