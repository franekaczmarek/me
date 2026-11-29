// Test data for the Budget components.
import type { Account, Category, Ledger, Transaction } from "@/lib/budget/types";

export const ledger: Ledger = { id: "l1", name: "My budget", currency: "PLN", household_id: null, owner_id: "me", shared: false };

export const account = (id: string, name: string, fields: Partial<Account> = {}): Account => ({
  id, name, ledger_id: "l1", kind: "checking", currency: "PLN", opening_balance: "0.00", owner_id: null, archived: false,
  position: 0, balance: "0.00", ...fields,
});

export const category = (id: string, name: string, fields: Partial<Category> = {}): Category => ({
  id, name, ledger_id: "l1", parent_id: null, kind: "expense", color: "#4cc9a0", archived: false, position: 0, ...fields,
});

export const transaction = (id: string, fields: Partial<Transaction> = {}): Transaction => ({
  id, ledger_id: "l1", account_id: "a1", date: "2026-03-04", amount: "-10.00", description: id, payee: "",
  category_id: null, paid_by: null, status: "actual", notes: "", transfer_id: null, created_by: "me",
  created_at: "", splits: [], ...fields,
});

export const accounts = [account("a1", "Main account", { balance: "1000.00" }), account("a2", "Savings", { kind: "savings", balance: "500.00" })];
export const categories = [
  category("food", "Food"),
  category("groc", "Groceries", { parent_id: "food" }),
  category("home", "Home", { color: "#56a8f5" }),
  category("salary", "Salary", { kind: "income" }),
];
