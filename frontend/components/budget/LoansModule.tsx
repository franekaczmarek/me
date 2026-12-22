"use client";

import { useCallback, useEffect, useState } from "react";
import { budgetApi } from "@/lib/budget/api";
import { categoryTree } from "@/lib/budget/categories";
import { formatMoney, fromCents, toCents } from "@/lib/budget/money";
import type {
  Account,
  Category,
  Ledger,
  Loan,
  LoanDetail,
  LoanInput,
  LoanInstallment,
  LoanKind,
  LoanSimulation,
  OverpaymentEffect,
} from "@/lib/budget/types";
import { isoDay } from "@/lib/dates";
import { card, errorBox, input, label, primary, secondary, textButton } from "./ui";

// Budget → Loans: each loan's schedule (computed by the backend), where it stands today, rate changes
// and overpayments (with a "what if" for both effects). Installments show up in Bills & income and To-do.

const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
const MONTH = new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric" });
const UPCOMING_ROWS = 12;

export function formatDay(day: string | null): string {
  return day ? DAY.format(new Date(`${day}T12:00:00`)) : "—";
}

export function formatRate(rate: string): string {
  return `${Number(rate).toLocaleString("en-GB", { maximumFractionDigits: 3 })}%`;
}

/** "7,25" / "7.25" → "7.25"; null when not a rate. */
export function parseRate(text: string): string | null {
  const value = text.trim().replace(",", ".").replace(/%$/, "").trim();
  if (!/^\d{1,2}(\.\d{1,3})?$/.test(value)) return null;
  return value;
}

/** 360 → "30 years", 125 → "10 years 5 months". */
export function formatTerm(months: number): string {
  const years = Math.floor(months / 12);
  const rest = months % 12;
  const parts = [years ? `${years} ${years === 1 ? "year" : "years"}` : "", rest ? `${rest} ${rest === 1 ? "month" : "months"}` : ""];
  return parts.filter(Boolean).join(" ") || "0 months";
}

/** How much of the amount borrowed is paid back, 0-100. */
export function paidShare(loan: Loan): number {
  const principal = Number(loan.principal);
  return principal > 0 ? Math.min(100, Math.max(0, Math.round(((principal - Number(loan.balance)) / principal) * 100))) : 0;
}

function LoanForm({
  loan,
  accounts,
  categories,
  today,
  onSave,
  onCancel,
  onDelete,
}: {
  loan?: Loan;
  accounts: Account[];
  categories: Category[];
  today: string;
  onSave: (input: LoanInput) => Promise<void>;
  onCancel: () => void;
  onDelete?: () => Promise<void>;
}) {
  const [name, setName] = useState(loan?.name ?? "");
  const [principal, setPrincipal] = useState(loan ? loan.principal.replace(".", ",") : "");
  const [rate, setRate] = useState(loan ? String(Number(loan.rate)).replace(".", ",") : "");
  const [kind, setKind] = useState<LoanKind>(loan?.kind ?? "annuity");
  const [firstPayment, setFirstPayment] = useState(loan?.first_payment ?? today);
  const [months, setMonths] = useState(String(loan?.months ?? 360));
  const [accountId, setAccountId] = useState(loan?.account_id ?? accounts.find((a) => !a.archived)?.id ?? "");
  const [categoryId, setCategoryId] = useState(loan?.category_id ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  async function run(action: () => Promise<void>) {
    setError(null);
    setPending(true);
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
      setPending(false);
    }
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const cents = toCents(principal);
    const parsedRate = parseRate(rate);
    const count = Number(months);
    if (!name.trim()) return setError("Give it a name, e.g. Mortgage.");
    if (cents === null || cents <= 0) return setError("Enter the amount borrowed, e.g. 300000.");
    if (parsedRate === null) return setError("Enter the yearly rate in percent, e.g. 7,25.");
    if (!firstPayment || Number(firstPayment.slice(8)) > 28) return setError("Pick a first payment on day 1 to 28.");
    if (!Number.isInteger(count) || count < 1 || count > 600) return setError("Enter the number of installments (1 to 600).");
    if (!accountId) return setError("Choose the account it's paid from.");
    run(() =>
      onSave({
        name: name.trim(),
        principal: fromCents(cents),
        rate: parsedRate,
        kind,
        first_payment: firstPayment,
        months: count,
        account_id: accountId,
        category_id: categoryId || null,
      }),
    );
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      {error && <p className={errorBox}>{error}</p>}
      <label className={label}>
        Name
        <input className={input} value={name} onChange={(e) => setName(e.target.value)} placeholder="Mortgage" />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className={label}>
          Amount borrowed
          <input className={input} inputMode="decimal" value={principal} onChange={(e) => setPrincipal(e.target.value)} />
        </label>
        <label className={label}>
          Yearly rate (%)
          <input className={input} inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="7,25" />
        </label>
      </div>
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-xs font-medium text-stone-600 dark:text-zinc-400">Installments</legend>
        <div className="flex gap-2">
          {(
            [
              ["annuity", "Equal"],
              ["decreasing", "Decreasing"],
            ] as const
          ).map(([value, text]) => (
            <label
              key={value}
              className={`flex-1 cursor-pointer rounded-full border px-3 py-1.5 text-center text-sm ${
                kind === value
                  ? "border-[#ff7a6b] bg-[#ff7a6b]/10 font-semibold text-[#c2412f] dark:text-[#ffb3a8]"
                  : "border-stone-200 text-stone-600 dark:border-zinc-700 dark:text-zinc-300"
              }`}
            >
              <input type="radio" className="sr-only" name="kind" checked={kind === value} onChange={() => setKind(value)} />
              {text}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid grid-cols-2 gap-3">
        <label className={label}>
          First payment
          <input className={input} type="date" value={firstPayment} onChange={(e) => setFirstPayment(e.target.value)} />
        </label>
        <label className={label}>
          Number of installments
          <input className={input} inputMode="numeric" value={months} onChange={(e) => setMonths(e.target.value)} />
        </label>
      </div>
      <p className="text-xs text-[#6e6e73] dark:text-zinc-400">
        {Number(months) > 0 ? `${formatTerm(Number(months))}. ` : ""}For a loan you already pay, enter the original amount and first
        payment: installments before today count as paid.
      </p>
      <label className={label}>
        Paid from
        <select className={input} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
          {accounts
            .filter((a) => !a.archived || a.id === accountId)
            .map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
        </select>
      </label>
      <label className={label}>
        Category
        <select className={input} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
          <option value="">Uncategorized</option>
          {categoryTree(categories.filter((c) => !c.archived), "expense").flatMap((parent) => [
            <option key={parent.id} value={parent.id}>
              {parent.name}
            </option>,
            ...parent.children.map((child) => (
              <option key={child.id} value={child.id}>
                {"  "}
                {child.name}
              </option>
            )),
          ])}
        </select>
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" className={primary} disabled={pending}>
          {loan ? "Save" : "Add loan"}
        </button>
        <button type="button" className={secondary} onClick={onCancel}>
          Cancel
        </button>
        {onDelete &&
          (confirmDelete ? (
            <span className="ml-auto flex items-center gap-2 text-xs">
              Delete it and its upcoming installments?
              <button type="button" className="font-semibold text-[#c2412f]" onClick={() => run(onDelete)}>
                Delete
              </button>
              <button type="button" className={textButton} onClick={() => setConfirmDelete(false)}>
                Keep
              </button>
            </span>
          ) : (
            <button type="button" className={`${textButton} ml-auto`} onClick={() => setConfirmDelete(true)}>
              Delete loan
            </button>
          ))}
      </div>
    </form>
  );
}

function RateForm({
  loan,
  onSave,
  onCancel,
}: {
  loan: LoanDetail;
  onSave: (fromDate: string, rate: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [fromDate, setFromDate] = useState(loan.next_date ?? loan.first_payment);
  const [rate, setRate] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const parsed = parseRate(rate);
    if (parsed === null) return setError("Enter the new yearly rate in percent, e.g. 7,5.");
    setError(null);
    setPending(true);
    try {
      await onSave(fromDate, parsed);
    } catch (err) {
      setError((err as Error).message);
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <p className="text-sm text-stone-600 dark:text-zinc-300">
        Now {formatRate(loan.current_rate)}. When your bank changes the rate (e.g. a new WIBOR + your margin), enter the new total
        rate: installments from that date are worked out again.
      </p>
      {error && <p className={errorBox}>{error}</p>}
      <div className="grid grid-cols-2 gap-3">
        <label className={label}>
          From
          <input className={input} type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
        </label>
        <label className={label}>
          New rate (%)
          <input className={input} inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} />
        </label>
      </div>
      <div className="flex gap-2">
        <button type="submit" className={primary} disabled={pending}>
          Save rate
        </button>
        <button type="button" className={secondary} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function Outcome({ title, value, detail, saved, currency }: { title: string; value: string; detail: string; saved: string; currency: string }) {
  return (
    <span className="flex flex-col gap-0.5">
      <span className="text-sm font-semibold text-stone-800 dark:text-zinc-100">{title}</span>
      <span className="text-sm text-stone-700 dark:text-zinc-200">{value}</span>
      <span className="text-xs text-[#6e6e73] dark:text-zinc-400">{detail}</span>
      <span className="text-xs font-semibold text-[#1f8a66] dark:text-[#5fd3aa]">Saves {formatMoney(saved, currency)} in interest</span>
    </span>
  );
}

function OverpayForm({
  loan,
  ledger,
  accountName,
  today,
  onSave,
  onCancel,
}: {
  loan: LoanDetail;
  ledger: Ledger;
  accountName: string;
  today: string;
  onSave: (input: { date: string; amount: string; effect: OverpaymentEffect; record: boolean }) => Promise<void>;
  onCancel: () => void;
}) {
  const [date, setDate] = useState(today);
  const [amount, setAmount] = useState("");
  const [effect, setEffect] = useState<OverpaymentEffect>("shorten");
  const [record, setRecord] = useState(true);
  const [result, setResult] = useState<LoanSimulation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const cents = toCents(amount);
  const valid = cents !== null && cents > 0 && !!date;

  // "What if": both effects for the amount typed (debounced).
  useEffect(() => {
    if (!valid) return;
    let live = true;
    const timer = setTimeout(() => {
      budgetApi
        .simulate(loan.id, date, fromCents(cents))
        .then((r) => live && setResult(r))
        .catch((e: Error) => live && setError(e.message));
    }, 350);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [loan.id, date, cents, valid]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!valid) return setError("Enter how much you overpay, e.g. 20000.");
    setError(null);
    setPending(true);
    try {
      await onSave({ date, amount: fromCents(cents), effect, record });
    } catch (err) {
      setError((err as Error).message);
      setPending(false);
    }
  }

  const shown = valid ? result : null;
  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      {error && <p className={errorBox}>{error}</p>}
      <div className="grid grid-cols-2 gap-3">
        <label className={label}>
          Amount
          <input className={input} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="20000" />
        </label>
        <label className={label}>
          On
          <input className={input} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
      </div>
      <fieldset aria-label="What it changes" className="flex flex-col gap-2">
        {(["shorten", "lower"] as const).map((value) => {
          const o = shown?.[value];
          return (
            <label
              key={value}
              className={`flex cursor-pointer gap-3 rounded-2xl border p-3 ${
                effect === value ? "border-[#ff7a6b] bg-[#ff7a6b]/5" : "border-stone-200 dark:border-zinc-700"
              }`}
            >
              <input type="radio" name="effect" className="mt-1" checked={effect === value} onChange={() => setEffect(value)} />
              {value === "shorten" ? (
                <Outcome
                  title="Shorter loan"
                  value={o ? `Ends ${o.end_date ? MONTH.format(new Date(`${o.end_date}T12:00:00`)) : "now"}` : "Same installment, paid off sooner"}
                  detail={o ? `${loan.installments_left - o.installments_left} fewer installments` : ""}
                  saved={o?.saved ?? "0"}
                  currency={ledger.currency}
                />
              ) : (
                <Outcome
                  title="Lower installment"
                  value={o?.next_amount ? `${formatMoney(o.next_amount, ledger.currency)} a month` : "Same end date, smaller installments"}
                  detail={o?.next_amount && loan.next_amount ? `instead of ${formatMoney(loan.next_amount, ledger.currency)}` : ""}
                  saved={o?.saved ?? "0"}
                  currency={ledger.currency}
                />
              )}
            </label>
          );
        })}
      </fieldset>
      <label className="flex items-center gap-2 text-sm text-stone-600 dark:text-zinc-300">
        <input type="checkbox" checked={record} onChange={(e) => setRecord(e.target.checked)} />
        Record it as spending from {accountName}
      </label>
      <div className="flex gap-2">
        <button type="submit" className={primary} disabled={pending || !valid}>
          Overpay
        </button>
        <button type="button" className={secondary} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function ScheduleTable({ rows, today, currency }: { rows: LoanInstallment[]; today: string; currency: string }) {
  const [all, setAll] = useState(false);
  const firstUpcoming = rows.findIndex((r) => r.date > today);
  const start = firstUpcoming < 0 ? Math.max(0, rows.length - UPCOMING_ROWS) : Math.max(0, firstUpcoming - 1);
  const shown = all ? rows : rows.slice(start, start + UPCOMING_ROWS);
  return (
    <div className="flex flex-col gap-2">
      <div className="overflow-x-auto">
        <table className="w-full text-sm tabular-nums">
          <thead>
            <tr className="text-left text-xs text-[#6e6e73] dark:text-zinc-400">
              <th className="py-1 pr-3 font-medium">#</th>
              <th className="py-1 pr-3 font-medium">Date</th>
              <th className="py-1 pr-3 text-right font-medium">Installment</th>
              <th className="py-1 pr-3 text-right font-medium">Principal</th>
              <th className="py-1 pr-3 text-right font-medium">Interest</th>
              <th className="py-1 text-right font-medium">Left</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr
                key={r.number}
                className={`border-t border-stone-100 dark:border-zinc-800 ${r.date <= today ? "text-stone-400 dark:text-zinc-500" : "text-stone-700 dark:text-zinc-200"}`}
              >
                <td className="py-1.5 pr-3">{r.number}</td>
                <td className="py-1.5 pr-3 whitespace-nowrap">{formatDay(r.date)}</td>
                <td className="py-1.5 pr-3 text-right font-medium">{formatMoney(r.amount, currency)}</td>
                <td className="py-1.5 pr-3 text-right">{formatMoney(r.principal, currency)}</td>
                <td className="py-1.5 pr-3 text-right">{formatMoney(r.interest, currency)}</td>
                <td className="py-1.5 text-right">{formatMoney(r.balance, currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > UPCOMING_ROWS && (
        <button type="button" className={`${textButton} self-start`} onClick={() => setAll(!all)}>
          {all ? "Show the next installments only" : `Show all ${rows.length} installments`}
        </button>
      )}
    </div>
  );
}

function Tile({ title, value, detail }: { title: string; value: string; detail?: string }) {
  return (
    <div className="rounded-2xl bg-stone-50 px-4 py-3 dark:bg-zinc-800/60">
      <p className="text-xs text-[#6e6e73] dark:text-zinc-400">{title}</p>
      <p className="text-[17px] font-semibold text-stone-900 tabular-nums dark:text-zinc-100">{value}</p>
      {detail && <p className="text-xs text-[#6e6e73] dark:text-zinc-400">{detail}</p>}
    </div>
  );
}

type Panel = { mode: "new" } | { mode: "edit" } | { mode: "rate" } | { mode: "overpay" } | null;

export function LoansModule({ ledger }: { ledger: Ledger }) {
  const [loans, setLoans] = useState<Loan[] | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [current, setCurrent] = useState<LoanDetail | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [error, setError] = useState<string | null>(null);
  const today = isoDay(new Date());

  const loadList = useCallback(async () => {
    const [list, accs, cats] = await Promise.all([budgetApi.loans(ledger.id), budgetApi.accounts(ledger.id), budgetApi.categories(ledger.id)]);
    return { list, accs, cats };
  }, [ledger.id]);

  useEffect(() => {
    let live = true;
    loadList()
      .then(({ list, accs, cats }) => {
        if (!live) return;
        setLoans(list);
        setAccounts(accs);
        setCategories(cats);
        setSelected((s) => s ?? list[0]?.id ?? null);
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [loadList]);

  useEffect(() => {
    if (!selected) return;
    let live = true;
    budgetApi
      .loan(selected)
      .then((d) => live && setCurrent(d))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [selected]);

  /** After a change: the changed loan's detail and the list (summaries). */
  async function changed(detail: LoanDetail | null) {
    setPanel(null);
    setCurrent(detail);
    const { list } = await loadList();
    setLoans(list);
    setSelected(detail?.id ?? list[0]?.id ?? null);
  }

  async function act(action: () => Promise<LoanDetail>) {
    setError(null);
    try {
      await changed(await action());
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const shown = current && current.id === selected ? current : null;
  const accountName = (id: string) => accounts.find((a) => a.id === id)?.name ?? "the account";

  function panelBody() {
    if (!panel) return null;
    if (panel.mode === "new" || (panel.mode === "edit" && shown)) {
      const editing = panel.mode === "edit" ? shown! : undefined;
      return (
        <LoanForm
          loan={editing}
          accounts={accounts}
          categories={categories}
          today={today}
          onCancel={() => setPanel(null)}
          onSave={async (input) => changed(await (editing ? budgetApi.updateLoan(editing.id, input) : budgetApi.createLoan(ledger.id, input)))}
          onDelete={
            editing
              ? async () => {
                  await budgetApi.deleteLoan(editing.id);
                  setSelected(null);
                  await changed(null);
                }
              : undefined
          }
        />
      );
    }
    if (!shown) return null;
    if (panel.mode === "rate") {
      return (
        <RateForm
          loan={shown}
          onCancel={() => setPanel(null)}
          onSave={async (fromDate, rate) => changed(await budgetApi.addRate(shown.id, fromDate, rate))}
        />
      );
    }
    return (
      <OverpayForm
        loan={shown}
        ledger={ledger}
        accountName={accountName(shown.account_id)}
        today={today}
        onCancel={() => setPanel(null)}
        onSave={async (input) => changed(await budgetApi.overpay(shown.id, input))}
      />
    );
  }

  const panelTitle = { new: "New loan", edit: "Edit loan", rate: "Rate change", overpay: "Overpay" };

  return (
    <div className="flex flex-col gap-4 md:flex-row md:items-start">
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        {error && <p className={errorBox}>{error}</p>}
        <section aria-label="Loans" className={`${card} p-5`}>
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="text-[17px] font-semibold text-stone-900 dark:text-zinc-100">Loans</h2>
            <button type="button" className={primary} onClick={() => setPanel({ mode: "new" })}>
              Add loan
            </button>
          </div>
          {loans === null && !error && <p className="text-sm text-[#6e6e73]">Loading…</p>}
          {loans?.length === 0 && (
            <p className="text-sm text-[#6e6e73] dark:text-zinc-400">
              No loans yet. Add a mortgage or a car loan to see its schedule, how much is left and what overpaying would save; its
              installments show up in Bills &amp; income and as reminders in To-do.
            </p>
          )}
          <ul className="flex flex-col gap-1">
            {loans?.map((loan) => (
              <li key={loan.id}>
                <button
                  type="button"
                  aria-pressed={loan.id === selected}
                  onClick={() => setSelected(loan.id)}
                  className={`flex w-full flex-col gap-2 rounded-2xl px-3 py-3 text-left ${
                    loan.id === selected ? "bg-[#ff7a6b]/8 ring-1 ring-[#ff7a6b]/40" : "hover:bg-stone-50 dark:hover:bg-zinc-800/60"
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[#9b87f5]/20">
                      🏦
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-stone-800 dark:text-zinc-100">{loan.name}</span>
                      <span className="block truncate text-xs text-[#6e6e73] dark:text-zinc-400">
                        {formatRate(loan.current_rate)} ·{" "}
                        {loan.next_date ? `next ${formatMoney(loan.next_amount ?? "0", ledger.currency)} on ${formatDay(loan.next_date)}` : "paid off"}
                      </span>
                    </span>
                    <span className="text-right">
                      <span className="block text-sm font-semibold text-stone-800 tabular-nums dark:text-zinc-100">
                        {formatMoney(loan.balance, ledger.currency)}
                      </span>
                      <span className="block text-xs text-[#6e6e73] dark:text-zinc-400">left</span>
                    </span>
                  </span>
                  <span
                    role="progressbar"
                    aria-label={`${loan.name} paid back`}
                    aria-valuenow={paidShare(loan)}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    className="block h-2 overflow-hidden rounded-full bg-stone-100 dark:bg-zinc-800"
                  >
                    <span className="block h-full rounded-full bg-[#4cc9a0]" style={{ width: `${paidShare(loan)}%` }} />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>

        {shown && (
          <section aria-label={`${shown.name} details`} className={`${card} flex flex-col gap-4 p-5`}>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="mr-auto text-[17px] font-semibold text-stone-900 dark:text-zinc-100">{shown.name}</h2>
              <button type="button" className={secondary} onClick={() => setPanel({ mode: "overpay" })} disabled={!shown.next_date}>
                Overpay…
              </button>
              <button type="button" className={secondary} onClick={() => setPanel({ mode: "rate" })}>
                Rate change…
              </button>
              <button type="button" className={textButton} onClick={() => setPanel({ mode: "edit" })}>
                Edit
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
              <Tile
                title="Left to repay"
                value={formatMoney(shown.balance, ledger.currency)}
                detail={`${paidShare(shown)}% of ${formatMoney(shown.principal, ledger.currency)} repaid`}
              />
              <Tile
                title="Next installment"
                value={shown.next_amount ? formatMoney(shown.next_amount, ledger.currency) : "—"}
                detail={shown.next_date ? formatDay(shown.next_date) : "Paid off"}
              />
              <Tile title="Rate now" value={formatRate(shown.current_rate)} detail={shown.kind === "annuity" ? "Equal installments" : "Decreasing installments"} />
              <Tile
                title="Ends"
                value={shown.end_date ? MONTH.format(new Date(`${shown.end_date}T12:00:00`)) : "—"}
                detail={`${shown.installments_left} installments left`}
              />
              <Tile
                title="Interest"
                value={formatMoney(shown.interest_paid, ledger.currency)}
                detail={`paid so far · ${formatMoney(shown.interest_left, ledger.currency)} still to pay`}
              />
              <Tile
                title="Saved by overpaying"
                value={formatMoney(shown.saved, ledger.currency)}
                detail={Number(shown.overpaid) > 0 ? `${formatMoney(shown.overpaid, ledger.currency)} overpaid` : "No overpayments yet"}
              />
            </div>

            {(shown.rates.length > 0 || shown.overpayments.length > 0) && (
              <div className="grid gap-4 lg:grid-cols-2">
                {shown.rates.length > 0 && (
                  <div>
                    <h3 className="mb-1 text-sm font-semibold text-stone-700 dark:text-zinc-200">Rate changes</h3>
                    <ul aria-label="Rate changes" className="flex flex-col">
                      {shown.rates.map((r) => (
                        <li key={r.id} className="flex items-center gap-3 py-1 text-sm text-stone-700 dark:text-zinc-200">
                          <span className="flex-1">
                            From {formatDay(r.from_date)}: {formatRate(r.rate)}
                          </span>
                          <button type="button" className={textButton} onClick={() => act(() => budgetApi.deleteRate(r.id))}>
                            Remove
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {shown.overpayments.length > 0 && (
                  <div>
                    <h3 className="mb-1 text-sm font-semibold text-stone-700 dark:text-zinc-200">Overpayments</h3>
                    <ul aria-label="Overpayments" className="flex flex-col">
                      {shown.overpayments.map((o) => (
                        <li key={o.id} className="flex items-center gap-3 py-1 text-sm text-stone-700 dark:text-zinc-200">
                          <span className="flex-1">
                            {formatDay(o.date)}: {formatMoney(o.amount, ledger.currency)} ·{" "}
                            {o.effect === "shorten" ? "shorter loan" : "lower installment"}
                          </span>
                          <button type="button" className={textButton} onClick={() => act(() => budgetApi.deleteOverpayment(o.id))}>
                            Remove
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            <div>
              <h3 className="mb-1 text-sm font-semibold text-stone-700 dark:text-zinc-200">Schedule</h3>
              <ScheduleTable key={shown.id} rows={shown.schedule} today={today} currency={ledger.currency} />
            </div>
          </section>
        )}
      </div>

      {panel && (
        <aside key={`${panel.mode}-${selected}`} aria-label={panelTitle[panel.mode]} className={`${card} w-full self-start p-5 md:w-96`}>
          <p className="mb-3 text-xs font-medium tracking-wide text-[#6e6e73] uppercase">{panelTitle[panel.mode]}</p>
          {panelBody()}
        </aside>
      )}
    </div>
  );
}
