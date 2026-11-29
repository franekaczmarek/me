import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { accounts, categories, ledger, transaction } from "./fixtures";
import { TransactionForm } from "./TransactionForm";

function setup(props: Partial<React.ComponentProps<typeof TransactionForm>> = {}) {
  const onSave = vi.fn().mockResolvedValue(undefined);
  render(
    <TransactionForm ledger={ledger} accounts={accounts} categories={categories} people={[]} defaultDate="2026-03-04" onSave={onSave} onCancel={vi.fn()} {...props} />,
  );
  return onSave;
}
const save = (name = "Add transaction") => userEvent.click(screen.getByRole("button", { name }));

describe("TransactionForm", () => {
  it("saves an expense as a negative amount with its category", async () => {
    const onSave = setup();
    await userEvent.type(screen.getByLabelText("Amount (PLN)"), "54,2");
    await userEvent.type(screen.getByLabelText("Description"), "Shopping");
    await userEvent.selectOptions(screen.getByLabelText("Category"), "Groceries");
    await save();
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ amount: "-54.20", account_id: "a1", category_id: "groc", description: "Shopping", status: "actual", splits: [] }),
    );
  });

  it("saves income as positive and offers only income categories", async () => {
    const onSave = setup();
    await userEvent.click(screen.getByRole("button", { name: "income" }));
    expect(screen.queryByRole("option", { name: "Groceries" })).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Amount (PLN)"), "8450");
    await userEvent.selectOptions(screen.getByLabelText("Category"), "Salary");
    await save();
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ amount: "8450.00", category_id: "salary" }));
  });

  it("checks the amount", async () => {
    const onSave = setup();
    await userEvent.type(screen.getByLabelText("Amount (PLN)"), "12.345");
    await save();
    expect(screen.getByText("Enter an amount, e.g. 54,20.")).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("splits an amount and only saves when the parts add up", async () => {
    const onSave = setup();
    await userEvent.type(screen.getByLabelText("Amount (PLN)"), "100");
    await userEvent.click(screen.getByRole("button", { name: "Several categories" }));
    await userEvent.selectOptions(screen.getByLabelText("Part 1 category"), "Groceries");
    await userEvent.clear(screen.getByLabelText("Part 1 amount"));
    await userEvent.type(screen.getByLabelText("Part 1 amount"), "70");
    await userEvent.type(screen.getByLabelText("Part 2 amount"), "20");
    expect(screen.getByText("10,00 zł left")).toBeInTheDocument();
    await save();
    expect(onSave).not.toHaveBeenCalled();
    await userEvent.clear(screen.getByLabelText("Part 2 amount"));
    await userEvent.type(screen.getByLabelText("Part 2 amount"), "30");
    await userEvent.selectOptions(screen.getByLabelText("Part 2 category"), "Home");
    expect(screen.getByText("Adds up ✓")).toBeInTheDocument();
    await save();
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: "-100.00",
        category_id: null,
        splits: [
          { category_id: "groc", amount: "-70.00", note: "" },
          { category_id: "home", amount: "-30.00", note: "" },
        ],
      }),
    );
  });

  it("edits an existing transaction", async () => {
    const onSave = setup({ transaction: transaction("t1", { amount: "-12.50", category_id: "home", status: "planned" }) });
    expect(screen.getByLabelText("Amount (PLN)")).toHaveValue("12,50");
    expect(screen.getByRole("checkbox", { name: /Planned/ })).toBeChecked();
    await save("Save changes");
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ amount: "-12.50", category_id: "home", status: "planned" }));
  });

  it("deletes only after confirming", async () => {
    const onDelete = vi.fn().mockResolvedValue(undefined);
    setup({ transaction: transaction("t1"), onDelete });
    await userEvent.click(screen.getByRole("button", { name: "Delete…" }));
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(onDelete).toHaveBeenCalled();
  });

  it("asks who paid only when several people share the budget", () => {
    const people = [
      { user_id: "me", role: "owner" as const, color: "#ff7a6b", joined_at: "", name: "Franek", email: null, is_me: true },
      { user_id: "j", role: "member" as const, color: "#56a8f5", joined_at: "", name: "Julia", email: null, is_me: false },
    ];
    setup({ people });
    expect(screen.getByRole("option", { name: "Julia" })).toBeInTheDocument();
  });

  it("in a shared budget asks whose it is once someone paid personally, and sends custom shares", async () => {
    const people = [
      { user_id: "me", role: "owner" as const, color: "#ff7a6b", joined_at: "", name: "Franek", email: null, is_me: true },
      { user_id: "j", role: "member" as const, color: "#56a8f5", joined_at: "", name: "Julia", email: null, is_me: false },
    ];
    const onSave = setup({ people });
    await userEvent.type(screen.getByLabelText("Amount (PLN)"), "90");
    // Spending from the joint account is shared; "only the payer's" needs a payer.
    expect(screen.getByRole("group", { name: "Whose is it" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Only the payer's" })).not.toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText("Paid by"), "j");
    await userEvent.click(screen.getByRole("button", { name: "Custom" }));
    await userEvent.type(screen.getByLabelText("Share of Franek"), "60");
    await userEvent.type(screen.getByLabelText("Share of Julia"), "20");
    await save();
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByText("The shares must add up to the amount.")).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText("Share of Julia"));
    await userEvent.type(screen.getByLabelText("Share of Julia"), "30");
    await save();
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      amount: "-90.00", paid_by: "j", share_mode: "custom",
      shares: [{ user_id: "me", amount: "-60.00" }, { user_id: "j", amount: "-30.00" }],
    }));
  });

  it("sends an equal split with no shares by default", async () => {
    const people = [
      { user_id: "me", role: "owner" as const, color: "#ff7a6b", joined_at: "", name: "Franek", email: null, is_me: true },
      { user_id: "j", role: "member" as const, color: "#56a8f5", joined_at: "", name: "Julia", email: null, is_me: false },
    ];
    const onSave = setup({ people });
    await userEvent.type(screen.getByLabelText("Amount (PLN)"), "10");
    await userEvent.selectOptions(screen.getByLabelText("Paid by"), "me");
    await save();
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ paid_by: "me", share_mode: "equal", shares: [] }));
  });

  it("records income into a joint account as a deposit by the user", async () => {
    const people = [
      { user_id: "me", role: "owner" as const, color: "#ff7a6b", joined_at: "", name: "Franek", email: null, is_me: true },
      { user_id: "j", role: "member" as const, color: "#56a8f5", joined_at: "", name: "Julia", email: null, is_me: false },
    ];
    const onSave = setup({ people });
    await userEvent.click(screen.getByRole("button", { name: "income" }));
    expect(screen.getByLabelText("Deposited by")).toHaveValue("me");
    expect(screen.queryByRole("group", { name: "Whose is it" })).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Amount (PLN)"), "3000");
    await save();
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ amount: "3000.00", paid_by: "me", share_mode: "equal", shares: [] }));
  });

  it("counts spending from someone's own account as theirs", async () => {
    const people = [
      { user_id: "me", role: "owner" as const, color: "#ff7a6b", joined_at: "", name: "Franek", email: null, is_me: true },
      { user_id: "j", role: "member" as const, color: "#56a8f5", joined_at: "", name: "Julia", email: null, is_me: false },
    ];
    const own = [{ ...accounts[0], id: "jul", name: "Julia's card", owner_id: "j" }];
    setup({ people, accounts: own });
    expect(screen.getByRole("option", { name: "From the account's owner (Julia)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Only the payer's" })).toBeInTheDocument();
  });
});
