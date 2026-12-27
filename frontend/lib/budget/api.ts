// Backend calls of the Budget app.
import { api } from "@/lib/api";
import { isoDay } from "@/lib/dates";
import type {
  Absence,
  BudgetSide,
  IncomeItemInput,
  IncomePlan,
  IncomeSettings,
  PlanSuggestion,
  YearPlan,
  Account,
  AccountInput,
  Balances,
  Category,
  CategoryInput,
  ConfirmRow,
  LeaveInput,
  Ledger,
  MonthSummary,
  Occurrence,
  Recurring,
  RecurringInput,
  TransactionDraft,
  EntryInput,
  InvestmentDetail,
  InvestmentInput,
  NetWorth,
  Portfolio,
  Loan,
  LoanDetail,
  LoanInput,
  LoanSimulation,
  OverpaymentEffect,
  Rule,
  Settlement,
  StatementImport,
  SettlementInput,
  Transaction,
  TransactionFilters,
  TransactionInput,
  TransactionPage,
  TrendPoint,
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

  recurring: (ledgerId: string) => api<Recurring[]>(`/budget/ledgers/${ledgerId}/recurring${query({ today: today() })}`),
  createRecurring: (ledgerId: string, input: RecurringInput) =>
    api<Recurring>(`/budget/ledgers/${ledgerId}/recurring${query({ today: today() })}`, json("POST", input)),
  replaceRecurring: (id: string, input: RecurringInput) =>
    api<Recurring>(`/budget/recurring/${id}${query({ today: today() })}`, json("PUT", input)),
  deleteRecurring: (id: string) => api<void>(`/budget/recurring/${id}`, json("DELETE")),
  occurrences: (ledgerId: string, start: string, end: string) =>
    api<Occurrence[]>(`/budget/ledgers/${ledgerId}/occurrences${query({ start, end })}`),
  pay: (id: string, input: { date?: string; amount?: string } = {}) =>
    api<Occurrence>(`/budget/occurrences/${id}/pay`, json("POST", { date: today(), ...input })),
  skip: (id: string) => api<Occurrence>(`/budget/occurrences/${id}/skip`, json("POST")),
  reopenOccurrence: (id: string) =>
    api<Occurrence>(`/budget/occurrences/${id}/reopen${query({ today: today() })}`, json("POST")),

  month: (ledgerId: string, month: string) => api<MonthSummary>(`/budget/ledgers/${ledgerId}/months/${month}`),
  balances: (ledgerId: string) => api<Balances>(`/budget/ledgers/${ledgerId}/balances`),
  settlements: (ledgerId: string) => api<Settlement[]>(`/budget/ledgers/${ledgerId}/settlements`),
  settle: (ledgerId: string, input: SettlementInput) =>
    api<Settlement>(`/budget/ledgers/${ledgerId}/settlements`, json("POST", input)),
  deleteSettlement: (id: string) => api<void>(`/budget/settlements/${id}`, json("DELETE")),
  uploadStatement: (ledgerId: string, accountId: string, file: File) => {
    const form = new FormData();
    form.append("account_id", accountId);
    form.append("file", file);
    return api<StatementImport>(`/budget/ledgers/${ledgerId}/imports`, { method: "POST", body: form });
  },
  imports: (ledgerId: string) => api<StatementImport[]>(`/budget/ledgers/${ledgerId}/imports`),
  confirmImport: (id: string, rows: ConfirmRow[]) => api<StatementImport>(`/budget/imports/${id}/confirm`, json("POST", { rows })),
  deleteImport: (id: string) => api<void>(`/budget/imports/${id}`, json("DELETE")),
  rules: (ledgerId: string) => api<Rule[]>(`/budget/ledgers/${ledgerId}/rules`),
  updateRule: (id: string, categoryId: string) => api<Rule>(`/budget/rules/${id}`, json("PATCH", { category_id: categoryId })),
  deleteRule: (id: string) => api<void>(`/budget/rules/${id}`, json("DELETE")),
  loans: (ledgerId: string) => api<Loan[]>(`/budget/ledgers/${ledgerId}/loans${query({ today: today() })}`),
  loan: (id: string) => api<LoanDetail>(`/budget/loans/${id}${query({ today: today() })}`),
  createLoan: (ledgerId: string, input: LoanInput) =>
    api<LoanDetail>(`/budget/ledgers/${ledgerId}/loans${query({ today: today() })}`, json("POST", input)),
  updateLoan: (id: string, input: LoanInput) => api<LoanDetail>(`/budget/loans/${id}${query({ today: today() })}`, json("PUT", input)),
  deleteLoan: (id: string) => api<void>(`/budget/loans/${id}`, json("DELETE")),
  addRate: (id: string, fromDate: string, rate: string) =>
    api<LoanDetail>(`/budget/loans/${id}/rates${query({ today: today() })}`, json("POST", { from_date: fromDate, rate })),
  deleteRate: (id: string) => api<LoanDetail>(`/budget/loan-rates/${id}${query({ today: today() })}`, json("DELETE")),
  overpay: (id: string, input: { date: string; amount: string; effect: OverpaymentEffect; record: boolean }) =>
    api<LoanDetail>(`/budget/loans/${id}/overpayments${query({ today: today() })}`, json("POST", input)),
  deleteOverpayment: (id: string) =>
    api<LoanDetail>(`/budget/loan-overpayments/${id}${query({ today: today() })}`, json("DELETE")),
  simulate: (id: string, date: string, amount: string) =>
    api<LoanSimulation>(`/budget/loans/${id}/simulate${query({ today: today() })}`, json("POST", { date, amount })),
  investments: (ledgerId: string) => api<Portfolio>(`/budget/ledgers/${ledgerId}/investments${query({ today: today() })}`),
  investment: (id: string) => api<InvestmentDetail>(`/budget/investments/${id}${query({ today: today() })}`),
  createInvestment: (ledgerId: string, input: InvestmentInput) =>
    api<InvestmentDetail>(`/budget/ledgers/${ledgerId}/investments${query({ today: today() })}`, json("POST", input)),
  updateInvestment: (id: string, input: InvestmentInput) =>
    api<InvestmentDetail>(`/budget/investments/${id}${query({ today: today() })}`, json("PUT", input)),
  deleteInvestment: (id: string) => api<void>(`/budget/investments/${id}`, json("DELETE")),
  addEntry: (id: string, input: EntryInput) =>
    api<InvestmentDetail>(`/budget/investments/${id}/entries${query({ today: today() })}`, json("POST", input)),
  deleteEntry: (id: string) => api<InvestmentDetail>(`/budget/investment-entries/${id}${query({ today: today() })}`, json("DELETE")),
  parse: (ledgerId: string, text: string) =>
    api<{ transactions: TransactionDraft[]; warnings: string[] }>(`/budget/ledgers/${ledgerId}/parse`, json("POST", { text, today: today() })),
  netWorth: (ledgerId: string) => api<NetWorth>(`/budget/ledgers/${ledgerId}/net-worth${query({ today: today() })}`),
  trend: (ledgerId: string, end: string, months = 12) =>
    api<TrendPoint[]>(`/budget/ledgers/${ledgerId}/trend${query({ end, months })}`),

  year: (ledgerId: string, year: number) => api<YearPlan>(`/budget/ledgers/${ledgerId}/years/${year}${query({ today: today() })}`),
  setYearPlan: (ledgerId: string, year: number, categoryId: string, monthly: string | null) =>
    api<YearPlan>(`/budget/ledgers/${ledgerId}/years/${year}/plan/${categoryId}${query({ today: today() })}`, json("PUT", { monthly })),
  copyYear: (ledgerId: string, year: number, source: number) =>
    api<YearPlan>(`/budget/ledgers/${ledgerId}/years/${year}/copy-from/${source}${query({ today: today() })}`, json("POST")),
  suggestYear: (ledgerId: string, year: number) => api<PlanSuggestion[]>(`/budget/ledgers/${ledgerId}/years/${year}/suggest`),
  bothBudgets: (year: number) => api<BudgetSide[]>(`/budget/years/${year}/both${query({ today: today() })}`),
  incomePlan: (year: number) => api<IncomePlan>(`/budget/income-plans/${year}${query({ today: today() })}`),
  saveIncomeSettings: (year: number, settings: IncomeSettings) =>
    api<IncomePlan>(`/budget/income-plans/${year}${query({ today: today() })}`, json("PUT", settings)),
  addIncome: (year: number, input: IncomeItemInput) =>
    api<IncomePlan>(`/budget/income-plans/${year}/items${query({ today: today() })}`, json("POST", input)),
  updateIncome: (id: string, input: IncomeItemInput) =>
    api<IncomePlan>(`/budget/income-items/${id}${query({ today: today() })}`, json("PUT", input)),
  deleteIncome: (id: string) => api<IncomePlan>(`/budget/income-items/${id}${query({ today: today() })}`, json("DELETE")),
  setAbsence: (year: number, absence: Absence) =>
    api<IncomePlan>(`/budget/income-plans/${year}/absences${query({ today: today() })}`, json("PUT", absence)),
  /** Leave goes to the calendar, so the whole app knows about it. */
  addLeave: (year: number, input: LeaveInput) =>
    api<IncomePlan>(`/budget/income-plans/${year}/days-off${query({ today: today() })}`, json("POST", input)),
  deleteLeave: (year: number, id: string) =>
    api<IncomePlan>(`/budget/income-plans/${year}/days-off/${id}${query({ today: today() })}`, json("DELETE")),
  copyIncome: (year: number, source: number) =>
    api<IncomePlan>(`/budget/income-plans/${year}/copy-from/${source}${query({ today: today() })}`, json("POST")),
  setContribution: (ledgerId: string, year: number, percent: string | null) =>
    api<IncomePlan>(`/budget/ledgers/${ledgerId}/years/${year}/contribution${query({ today: today() })}`, json("PUT", { percent })),
};

/** The user's local date (the server's may differ). */
const today = () => isoDay(new Date());
