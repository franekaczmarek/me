import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AccountsModule } from "./AccountsModule";
import { account, accounts, ledger } from "./fixtures";

const budgetApi = vi.hoisted(() => ({ accounts: vi.fn(), createAccount: vi.fn(), updateAccount: vi.fn(), deleteAccount: vi.fn() }));
vi.mock("@/lib/budget/api", () => ({ budgetApi }));

beforeEach(() => {
  budgetApi.accounts.mockResolvedValue(accounts);
  budgetApi.createAccount.mockResolvedValue({});
  budgetApi.updateAccount.mockResolvedValue({});
});

describe("AccountsModule", () => {
  it("shows each account's balance and the total of open ones", async () => {
    budgetApi.accounts.mockResolvedValue([...accounts, account("a3", "Old card", { archived: true, balance: "99.00" })]);
    render(<AccountsModule ledger={ledger} />);
    expect(await screen.findByText("1500,00 zł")).toBeInTheDocument();
    expect(within(screen.getByRole("listitem", { name: "Old card" })).getByText(/archived/)).toBeInTheDocument();
  });

  it("adds an account with an opening balance", async () => {
    render(<AccountsModule ledger={ledger} />);
    await userEvent.click(await screen.findByRole("button", { name: "Add account" }));
    await userEvent.type(screen.getByLabelText("Name"), "Wallet");
    await userEvent.selectOptions(screen.getByLabelText("Kind"), "Cash");
    await userEvent.clear(screen.getByLabelText("Opening balance"));
    await userEvent.type(screen.getByLabelText("Opening balance"), "120,5");
    await userEvent.click(screen.getByRole("button", { name: "Add account" }));
    expect(budgetApi.createAccount).toHaveBeenCalledWith("l1", { name: "Wallet", kind: "cash", opening_balance: "120.50" });
  });

  it("archives, and explains when an account can't be deleted", async () => {
    budgetApi.deleteAccount.mockImplementationOnce(() => Promise.reject(new Error("This account has transactions: archive it instead")));
    render(<AccountsModule ledger={ledger} />);
    const main = await screen.findByRole("listitem", { name: "Main account" });
    await userEvent.click(within(main).getByRole("button", { name: "Archive" }));
    expect(budgetApi.updateAccount).toHaveBeenCalledWith("a1", { archived: true });
    await userEvent.click(within(main).getByRole("button", { name: "Delete…" }));
    await userEvent.click(within(main).getByRole("button", { name: "Delete" }));
    expect(await screen.findByText("This account has transactions: archive it instead")).toBeInTheDocument();
  });
});
