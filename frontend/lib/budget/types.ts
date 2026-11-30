// Budget data as the backend returns it. Money is a decimal string ("-54.20"); dates are "YYYY-MM-DD".

export type Ledger = {
  id: string;
  name: string;
  currency: string;
  household_id: string | null;
  owner_id: string;
  shared: boolean;
};

export type AccountKind = "checking" | "savings" | "cash" | "card" | "other";

export type Account = {
  id: string;
  ledger_id: string;
  name: string;
  kind: AccountKind;
  currency: string;
  opening_balance: string;
  owner_id: string | null;
  archived: boolean;
  position: number;
  balance: string;
};

export type AccountInput = Pick<Account, "name" | "kind" | "opening_balance"> &
  Partial<Pick<Account, "currency" | "owner_id" | "archived" | "position">>;

export type CategoryKind = "expense" | "income";

export type Category = {
  id: string;
  ledger_id: string;
  parent_id: string | null;
  name: string;
  kind: CategoryKind;
  color: string;
  archived: boolean;
  position: number;
};

export type CategoryInput = Pick<Category, "name" | "kind" | "color"> & { parent_id?: string | null };

export type Split = { id?: string; category_id: string | null; amount: string; note: string };

export type TransactionStatus = "actual" | "planned";

/** Shared budgets: whose share a transaction is. */
export type ShareMode = "equal" | "payer" | "custom";
export type Share = { user_id: string; amount: string };

export type Transaction = {
  id: string;
  ledger_id: string;
  account_id: string;
  date: string;
  amount: string;
  description: string;
  payee: string;
  category_id: string | null;
  paid_by: string | null;
  status: TransactionStatus;
  notes: string;
  transfer_id: string | null;
  /** Money moved to/from this investment (changed under Investments). */
  investment_id?: string | null;
  created_by: string | null;
  created_at: string;
  splits: Split[];
  share_mode?: ShareMode;
  shares?: Share[];
};

export type TransactionInput = {
  account_id: string;
  date: string;
  amount: string;
  description: string;
  payee: string;
  category_id: string | null;
  paid_by: string | null;
  status: TransactionStatus;
  notes: string;
  splits: Omit<Split, "id">[];
  share_mode?: ShareMode;
  shares?: Share[];
};

export type TransactionPage = { items: Transaction[]; next: string | null };

export type TransferInput = {
  from_account_id: string;
  to_account_id: string;
  date: string;
  amount: string;
  description: string;
  status?: TransactionStatus;
};

export type Transfer = { transfer_id: string; outgoing: Transaction; incoming: Transaction };

export type TransactionFilters = { account_id?: string; category_id?: string; q?: string; start?: string; end?: string };

export type Frequency = "weekly" | "monthly" | "yearly";

export type RecurringInput = {
  name: string;
  /** Negative = a bill, positive = income. */
  amount: string;
  account_id: string;
  category_id: string | null;
  payee: string;
  frequency: Frequency;
  every: number;
  starts_on: string;
  ends_on: string | null;
  create_task: boolean;
  lead_days: number;
  assignee_id: string | null;
  active: boolean;
};

export type Recurring = RecurringInput & {
  id: string;
  ledger_id: string;
  next_due: string | null;
  overdue: number;
  /** Set for a loan's installments (changed under Loans). */
  loan_id?: string | null;
};

export type OccurrenceStatus = "planned" | "paid" | "skipped";

export type Occurrence = {
  id: string;
  ledger_id: string;
  recurring_id: string;
  due_date: string;
  amount: string;
  status: OccurrenceStatus;
  transaction_id: string | null;
  task_id: string | null;
  paid_at: string | null;
  name: string;
  account_id: string;
  category_id: string | null;
};

export type PlanLine = {
  category_id: string;
  name: string;
  kind: CategoryKind;
  color: string;
  planned: string | null;
  actual: string;
  upcoming: string;
};

export type MonthSummary = {
  month: string;
  lines: PlanLine[];
  uncategorized_income: string;
  uncategorized_spending: string;
  totals: {
    income_planned: string;
    income_actual: string;
    income_upcoming: string;
    spending_planned: string;
    spending_actual: string;
    spending_upcoming: string;
  };
};

export type TrendPoint = { month: string; income: string; spending: string };

export type BalancePerson = {
  user_id: string;
  name: string;
  color: string;
  is_me: boolean;
  /** Put into joint accounts. */
  deposited: string;
  /** Paid personally for shared spending. */
  paid: string;
  /** Their part of the spending. */
  share: string;
  /** > 0 ahead, < 0 behind. */
  net: string;
};
export type Debt = { from_user_id: string; from_name: string; to_user_id: string; to_name: string; amount: string };
export type Balances = { people: BalancePerson[]; debts: Debt[]; unspent_deposits: string };

export type SettlementInput = { from_user_id: string; to_user_id: string; amount: string; date: string; note?: string };
export type Settlement = SettlementInput & { id: string; ledger_id: string; note: string; created_at: string };

export type ImportRow = {
  index: number;
  date: string;
  amount: string;
  description: string;
  payee: string;
  dedupe_hash: string;
  /** Already in the account: not imported again. */
  duplicate: boolean;
  /** Suggested category: from a rule (automatic) or Claude (to review). */
  category_id?: string | null;
  source?: "rule" | "claude" | "bill" | null;
  confidence?: "high" | "medium" | "low" | null;
  /** The merchant a confirmed category is remembered under ("" = none). */
  merchant?: string;
  /** Claude's question when it couldn't tell. */
  question?: string | null;
  /** Claude thinks it's money moved between own accounts. */
  own_transfer?: boolean;
  /** The other side of an own transfer, already in another account. */
  transfer_match?: { transaction_id: string; account_id: string; account_name: string; date: string; transfer_id: string | null } | null;
  /** The unpaid bill (or income) it pays. */
  bill_match?: { occurrence_id: string; name: string; due_date: string; amount: string; category_id: string | null } | null;
};

export type StatementImport = {
  id: string;
  ledger_id: string;
  account_id: string;
  file_name: string;
  bank: string;
  status: "review" | "done";
  rows: ImportRow[];
  skipped: number;
  imported: number;
  created_at: string;
  imported_at: string | null;
  warning?: string | null;
};

export type ConfirmRow = {
  index: number;
  include?: boolean;
  category_id?: string | null;
  description?: string;
  /** Remember the category for the row's merchant. */
  remember?: boolean;
  /** Import as an own transfer. */
  as_transfer?: boolean;
  /** Mark the matched bill paid. */
  pay_bill?: boolean;
};

export type Rule = { id: string; ledger_id: string; pattern: string; category_id: string; hits: number };

export type LoanKind = "annuity" | "decreasing";
export type OverpaymentEffect = "shorten" | "lower";

export type LoanInput = {
  name: string;
  principal: string;
  /** Annual rate in percent, e.g. "7.25". */
  rate: string;
  kind: LoanKind;
  /** The first installment's date; its day (1-28) is the payment day. */
  first_payment: string;
  months: number;
  account_id: string;
  category_id: string | null;
};

/** A loan with where it stands today (installments assumed paid as scheduled). */
export type Loan = LoanInput & {
  id: string;
  ledger_id: string;
  balance: string;
  current_rate: string;
  paid_installments: number;
  installments_left: number;
  interest_paid: string;
  interest_left: string;
  total_interest: string;
  next_date: string | null;
  next_amount: string | null;
  end_date: string | null;
  /** Interest saved by overpayments. */
  saved: string;
  overpaid: string;
};

export type LoanInstallment = {
  number: number;
  date: string;
  amount: string;
  principal: string;
  interest: string;
  balance: string;
  rate: string;
};

export type LoanDetail = Loan & {
  rates: { id: string; from_date: string; rate: string }[];
  overpayments: { id: string; date: string; amount: string; effect: OverpaymentEffect; transaction_id: string | null }[];
  schedule: LoanInstallment[];
};

export type LoanOutcome = {
  total_interest: string;
  saved: string;
  end_date: string | null;
  installments_left: number;
  next_amount: string | null;
};

export type LoanSimulation = Record<OverpaymentEffect, LoanOutcome>;

export type InvestmentKind = "ike" | "ikze" | "brokerage" | "deposit" | "bonds" | "crypto" | "other";
export type InvestmentEntryKind = "deposit" | "withdrawal" | "dividend" | "interest" | "fee" | "value";

export type InvestmentInput = { name: string; kind: InvestmentKind; archived: boolean };

/** An investment with its figures as of today. */
export type Investment = InvestmentInput & {
  id: string;
  ledger_id: string;
  value: string;
  /** Deposits − withdrawals. */
  invested: string;
  gain: string;
  /** gain / invested as a fraction ("0.1455"), null without money put in. */
  return_rate: string | null;
  /** Yearly return (0.1 = 10 %), null when too recent. */
  xirr: number | null;
  income: string;
  fees: string;
  last_valued: string | null;
};

export type InvestmentEntry = {
  id: string;
  investment_id: string;
  date: string;
  kind: InvestmentEntryKind;
  amount: string;
  account_id: string | null;
  transaction_id: string | null;
  note: string;
};

export type ValuePoint = { date: string; value: string; invested: string };

export type InvestmentDetail = Investment & { entries: InvestmentEntry[]; history: ValuePoint[] };

export type Portfolio = { investments: Investment[]; value: string; invested: string; gain: string; history: ValuePoint[] };

export type EntryInput = { date: string; kind: InvestmentEntryKind; amount: string; account_id: string | null; note: string };

export type NetWorth = { accounts: string; investments: string; loans: string; total: string };

/** A transaction read from a note by Claude (not saved). Negative amount = money out. */
export type TransactionDraft = {
  date: string;
  amount: string;
  description: string;
  payee: string;
  category_id: string | null;
  account_id: string;
  category_source: "rule" | "claude" | null;
};
