// Backend calls of the Budget app.
import { api } from "@/lib/api";
import type {
  Account,
  AccountInput,
  Category,
  CategoryInput,
  Ledger,
  Transaction,
  TransactionFilters,
  TransactionInput,
  TransactionPage,
  Transfer,
  TransferInput,
} from "./types";

const json = (method: string, body?: unknown): RequestInit => ({
  method,
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

export function query(params: Record<string, string | number | undefined | null>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

export const budgetApi = {
  ledgers: () => api<Ledger[]>("/budget/ledgers"),
  createShared: (name: string) => api<Ledger>("/budget/ledgers", json("POST", { name })),
  renameLedger: (id: string, name: string) => api<Ledger>(`/budget/ledgers/${id}`, json("PATCH", { name })),

  accounts: (ledgerId: string) => api<Account[]>(`/budget/ledgers/${ledgerId}/accounts`),
  createAccount: (ledgerId: string, input: AccountInput) =>
    api<Account>(`/budget/ledgers/${ledgerId}/accounts`, json("POST", input)),
  updateAccount: (id: string, input: Partial<AccountInput>) => api<Account>(`/budget/accounts/${id}`, json("PATCH", input)),
  deleteAccount: (id: string) => api<void>(`/budget/accounts/${id}`, json("DELETE")),

  categories: (ledgerId: string) => api<Category[]>(`/budget/ledgers/${ledgerId}/categories`),
  createCategory: (ledgerId: string, input: CategoryInput) =>
    api<Category>(`/budget/ledgers/${ledgerId}/categories`, json("POST", input)),
  updateCategory: (id: string, input: Partial<Pick<Category, "name" | "color" | "archived">>) =>
    api<Category>(`/budget/categories/${id}`, json("PATCH", input)),
  deleteCategory: (id: string) => api<void>(`/budget/categories/${id}`, json("DELETE")),

  transactions: (ledgerId: string, filters: TransactionFilters = {}, before?: string | null) =>
    api<TransactionPage>(`/budget/ledgers/${ledgerId}/transactions${query({ ...filters, before })}`),
  createTransaction: (ledgerId: string, input: TransactionInput) =>
    api<Transaction>(`/budget/ledgers/${ledgerId}/transactions`, json("POST", input)),
  replaceTransaction: (id: string, input: TransactionInput) =>
    api<Transaction>(`/budget/transactions/${id}`, json("PUT", input)),
  deleteTransaction: (id: string) => api<void>(`/budget/transactions/${id}`, json("DELETE")),

  createTransfer: (ledgerId: string, input: TransferInput) =>
    api<Transfer>(`/budget/ledgers/${ledgerId}/transfers`, json("POST", input)),
  replaceTransfer: (transferId: string, input: TransferInput) =>
    api<Transfer>(`/budget/transfers/${transferId}`, json("PUT", input)),
};
