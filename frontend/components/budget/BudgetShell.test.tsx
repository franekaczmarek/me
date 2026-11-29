import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BudgetShell } from "./BudgetShell";
import { ledger } from "./fixtures";

const budgetApi = vi.hoisted(() => ({ ledgers: vi.fn(), createShared: vi.fn() }));
vi.mock("@/lib/budget/api", () => ({ budgetApi }));
const household = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@/lib/useHousehold", () => ({ useHousehold: () => household.current }));

const shared = { ...ledger, id: "l2", name: "Home budget", household_id: "h1", shared: true };
const show = (l: { name: string }) => <p>Showing {l.name}</p>;

beforeEach(() => {
  household.current = null;
  window.localStorage.clear();
  budgetApi.ledgers.mockResolvedValue([ledger]);
});

describe("BudgetShell", () => {
  it("shows the own budget when it's the only one", async () => {
    render(<BudgetShell>{show}</BudgetShell>);
    expect(await screen.findByText("Showing My budget")).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Budget" })).not.toBeInTheDocument();
  });

  it("switches between budgets and remembers the choice", async () => {
    budgetApi.ledgers.mockResolvedValue([ledger, shared]);
    const { unmount } = render(<BudgetShell>{show}</BudgetShell>);
    await userEvent.click(await screen.findByRole("button", { name: "👥 Home budget" }));
    expect(screen.getByText("Showing Home budget")).toBeInTheDocument();
    unmount();
    render(<BudgetShell>{show}</BudgetShell>);
    expect(await screen.findByText("Showing Home budget")).toBeInTheDocument();
  });

  it("offers a shared budget to a household without one", async () => {
    household.current = { id: "h1", name: "Home", members: [] };
    budgetApi.createShared.mockResolvedValue(shared);
    render(<BudgetShell>{show}</BudgetShell>);
    budgetApi.ledgers.mockResolvedValue([ledger, shared]);
    await userEvent.click(await screen.findByRole("button", { name: "Start a shared budget with Home" }));
    expect(budgetApi.createShared).toHaveBeenCalledWith("Home budget");
    expect(await screen.findByText("Showing Home budget")).toBeInTheDocument();
  });

  it("offers to try again when budgets can't be loaded", async () => {
    budgetApi.ledgers.mockRejectedValueOnce(new Error("down"));
    render(<BudgetShell>{show}</BudgetShell>);
    await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Showing My budget")).toBeInTheDocument();
  });
});
