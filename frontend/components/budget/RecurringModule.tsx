"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ROUTES } from "@/lib/apps";
import { budgetApi } from "@/lib/budget/api";
import { categoryTree } from "@/lib/budget/categories";
import { formatMoney, fromCents, toCents } from "@/lib/budget/money";
import { describeSchedule, dueLabel } from "@/lib/budget/recurring";
import type { Account, Category, Frequency, Ledger, Occurrence, Recurring, RecurringInput } from "@/lib/budget/types";
import { isoDay } from "@/lib/dates";
import { useHousehold } from "@/lib/useHousehold";
import { card, errorBox, incomeText, input, label, primary, secondary, textButton } from "./ui";

const UPCOMING_DAYS = 60;

type Data = { recurring: Recurring[]; occurrences: Occurrence[]; accounts: Account[]; categories: Category[] };

function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00`);
  d.setDate(d.getDate() + n);
  return isoDay(d);
}

function RecurringForm({
  ledger,
  data,
  item,
  today,
  onSave,
  onCancel,
  onDelete,
}: {
  ledger: Ledger;
  data: Data;
  item?: Recurring;
  today: string;
  onSave: (input: RecurringInput) => Promise<void>;
  onCancel: () => void;
  onDelete?: () => Promise<void>;
}) {
  const household = useHousehold();
  const [kind, setKind] = useState<"bill" | "income">(item && !item.amount.startsWith("-") ? "income" : "bill");
  const [name, setName] = useState(item?.name ?? "");
  const [amount, setAmount] = useState(item ? item.amount.replace(/^-/, "").replace(".", ",") : "");
  const [accountId, setAccountId] = useState(item?.account_id ?? data.accounts.find((a) => !a.archived)?.id ?? "");
  const [categoryId, setCategoryId] = useState(item?.category_id ?? "");
  const [frequency, setFrequency] = useState<Frequency>(item?.frequency ?? "monthly");
  const [every, setEvery] = useState(String(item?.every ?? 1));
  const [startsOn, setStartsOn] = useState(item?.starts_on ?? today);
  const [endsOn, setEndsOn] = useState(item?.ends_on ?? "");
  const [createTask, setCreateTask] = useState(item?.create_task ?? true);
  const [lead, setLead] = useState(String(item?.lead_days ?? 3));
  const [assignee, setAssignee] = useState(item?.assignee_id ?? "");
  const [active, setActive] = useState(item?.active ?? true);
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
    const cents = toCents(amount);
    if (!name.trim()) return setError("Give it a name, e.g. Rent.");
    if (cents === null || cents <= 0) return setError("Enter an amount, e.g. 2500.");
    if (!accountId) return setError("Choose an account.");
    run(() =>
      onSave({
        name: name.trim(),
        amount: fromCents(kind === "bill" ? -cents : cents),
        account_id: accountId,
        category_id: categoryId || null,
        payee: item?.payee ?? "",
        frequency,
        every: Math.min(24, Math.max(1, Number(every) || 1)),
        starts_on: startsOn,
        ends_on: endsOn || null,
        create_task: createTask,
        lead_days: Math.min(60, Math.max(0, Number(lead) || 0)),
        assignee_id: ledger.shared && assignee ? assignee : null,
        active,
      }),
    );
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3">
      {error && <p className={errorBox}>{error}</p>}
      <div role="group" aria-label="Type" className="flex rounded-full bg-stone-100 p-0.5 dark:bg-zinc-800">
        {(
          [
            ["bill", "Bill"],
            ["income", "Income"],
          ] as const
        ).map(([value, text]) => (
          <button
            key={value}
            type="button"
            aria-pressed={kind === value}
            onClick={() => {
              setKind(value);
              setCategoryId("");
              if (!item) setCreateTask(value === "bill");
            }}
            className="flex-1 rounded-full px-3 py-1.5 text-sm font-medium text-[#6e6e73] aria-pressed:bg-white aria-pressed:text-stone-800 aria-pressed:shadow-sm dark:text-zinc-400 dark:aria-pressed:bg-zinc-900 dark:aria-pressed:text-zinc-100"
          >
            {text}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className={label}>
          Name
          <input className={input} value={name} maxLength={100} onChange={(e) => setName(e.target.value)} placeholder={kind === "bill" ? "Rent" : "Salary"} autoFocus={!item} />
        </label>
        <label className={label}>
          Amount ({ledger.currency})
          <input className={`${input} font-semibold tabular-nums`} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0,00" />
        </label>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className={label}>
          Account
          <select className={input} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            {data.accounts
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
            {categoryTree(data.categories, kind === "bill" ? "expense" : "income").flatMap((parent) => [
              <option key={parent.id} value={parent.id}>
                {parent.name}
              </option>,
              ...parent.children.map((c) => (
                <option key={c.id} value={c.id}>
                  {"  "}
                  {c.name}
                </option>
              )),
            ])}
          </select>
        </label>
      </div>
      <div className="grid grid-cols-3 gap-3">
        <label className={label}>
          Every
          <input className={input} type="number" min={1} max={24} value={every} onChange={(e) => setEvery(e.target.value)} />
        </label>
        <label className={`${label} col-span-2`}>
          Repeats
          <select className={input} value={frequency} onChange={(e) => setFrequency(e.target.value as Frequency)}>
            <option value="weekly">Week(s)</option>
            <option value="monthly">Month(s)</option>
            <option value="yearly">Year(s)</option>
          </select>
        </label>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className={label}>
          First due date
          <input className={input} type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
        </label>
        <label className={label}>
          Ends (optional)
          <input className={input} type="date" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} />
        </label>
      </div>
      <p className="text-xs text-[#6e6e73] dark:text-zinc-400">{describeSchedule(frequency, Number(every) || 1, startsOn)}</p>
      <label className="flex items-center gap-2 text-sm text-stone-700 dark:text-zinc-300">
        <input type="checkbox" checked={createTask} onChange={(e) => setCreateTask(e.target.checked)} />
        Remind me in To-do
      </label>
      {createTask && (
        <div className="grid grid-cols-2 gap-3">
          <label className={label}>
            Days before it&apos;s due
            <input className={input} type="number" min={0} max={60} value={lead} onChange={(e) => setLead(e.target.value)} />
          </label>
          {ledger.shared && household && (
            <label className={label}>
              Reminder for
              <select className={input} value={assignee} onChange={(e) => setAssignee(e.target.value)}>
                <option value="">Anyone</option>
                {household.members.map((m) => (
                  <option key={m.user_id} value={m.user_id}>
                    {m.is_me ? `Me (${m.name})` : m.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}
      {item && (
        <label className="flex items-center gap-2 text-sm text-stone-700 dark:text-zinc-300">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          Active
        </label>
      )}
      <div className="flex flex-wrap items-center gap-3 pt-1">
        <button type="submit" className={primary} disabled={pending}>
          {pending ? "Saving…" : item ? "Save changes" : kind === "bill" ? "Add bill" : "Add income"}
        </button>
        <button type="button" className="text-sm text-[#6e6e73] hover:underline" onClick={onCancel}>
          Cancel
        </button>
        {onDelete &&
          (confirmDelete ? (
            <span className="ml-auto flex items-center gap-2 text-xs">
              <span className="text-[#6e6e73]">Delete it? Payments made stay.</span>
              <button type="button" className="font-semibold text-[#e0475e]" disabled={pending} onClick={() => run(onDelete)}>
                Delete
              </button>
            </span>
          ) : (
            <button type="button" className={`${textButton} ml-auto`} onClick={() => setConfirmDelete(true)}>
              Delete…
            </button>
          ))}
      </div>
    </form>
  );
}

// Budget → Bills & income: what repeats, what's due soon (pay, skip, undo) and reminders in To-do.
export function RecurringModule({ ledger }: { ledger: Ledger }) {
  const today = isoDay(new Date());
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [panel, setPanel] = useState<{ item?: Recurring } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const latestLoad = useRef(0);

  const load = useCallback(() => {
    const id = ++latestLoad.current;
    // The list first: it also brings occurrences and reminders up to date.
    return budgetApi.recurring(ledger.id).then(async (recurring) => {
      const [occurrences, accounts, categories] = await Promise.all([
        budgetApi.occurrences(ledger.id, today, addDays(today, UPCOMING_DAYS)),
        budgetApi.accounts(ledger.id),
        budgetApi.categories(ledger.id),
      ]);
      if (id !== latestLoad.current) return;
      setData({ recurring, occurrences, accounts, categories });
      setError(null);
    });
  }, [ledger.id, today]);

  useEffect(() => {
    let current = true;
    load().catch((e: Error) => current && setError(e.message));
    return () => {
      current = false;
    };
  }, [load, attempt]);

  async function act(id: string, action: () => Promise<unknown>) {
    setBusy(id);
    setError(null);
    try {
      await action();
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  if (!data) {
    return error ? (
      <div className="flex flex-col items-start gap-3">
        <p className={errorBox}>Could not load bills and income: {error}</p>
        <button type="button" className={secondary} onClick={() => setAttempt((n) => n + 1)}>
          Try again
        </button>
      </div>
    ) : (
      <p className="text-sm text-[#6e6e73]">Loading bills and income…</p>
    );
  }

  const accountName = (id: string) => data.accounts.find((a) => a.id === id)?.name ?? "";
  const shown = data.occurrences.filter((o) => o.status !== "skipped" || o.due_date >= today);

  return (
    <div className="flex flex-1 flex-col gap-4 md:flex-row">
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <div className="flex items-center gap-2">
          <button type="button" className={primary} onClick={() => setPanel({})}>
            Add bill or income
          </button>
        </div>
        {error && <p className={errorBox}>{error}</p>}

        <section aria-label="Coming up" className={`${card} p-5`}>
          <header className="mb-2 flex items-baseline justify-between">
            <h2 className="text-[17px] font-semibold text-stone-900 dark:text-zinc-100">Coming up</h2>
            <span className="text-xs text-[#6e6e73]">next {UPCOMING_DAYS} days</span>
          </header>
          {shown.length === 0 ? (
            <p className="text-sm text-[#6e6e73] dark:text-zinc-400">Nothing due. Add your rent, bills and salary to see them here.</p>
          ) : (
            <ul className="flex flex-col">
              {shown.map((o) => {
                const late = o.status === "planned" && o.due_date < today;
                const income = !o.amount.startsWith("-");
                return (
                  <li key={o.id} aria-label={`${o.name}, ${o.due_date}`} className="flex flex-wrap items-center gap-3 rounded-2xl px-2 py-2 hover:bg-stone-50 dark:hover:bg-zinc-800/60">
                    <span className="w-24 shrink-0 text-xs text-[#6e6e73] tabular-nums dark:text-zinc-400">
                      {new Date(`${o.due_date}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}
                      <span className={`block ${late ? "font-semibold text-[#c2412f] dark:text-[#ffb3a8]" : ""}`}>{dueLabel(o.due_date, today)}</span>
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-stone-800 dark:text-zinc-100">
                        {o.task_id && (
                          <span role="img" aria-label="Reminder in To-do" title="There's a reminder in To-do">
                            🔔{" "}
                          </span>
                        )}
                        {o.name}
                      </span>
                      <span className="block truncate text-xs text-[#6e6e73] dark:text-zinc-400">{accountName(o.account_id)}</span>
                    </span>
                    <span className={`text-sm font-semibold tabular-nums ${income ? incomeText : "text-stone-800 dark:text-zinc-100"}`}>
                      {formatMoney(o.amount, ledger.currency, { sign: income })}
                    </span>
                    {o.status === "planned" ? (
                      <span className="flex gap-2">
                        <button type="button" className={secondary} disabled={busy === o.id} onClick={() => act(o.id, () => budgetApi.pay(o.id))}>
                          {income ? "Mark received" : "Mark paid"}
                        </button>
                        <button type="button" className={textButton} disabled={busy === o.id} onClick={() => act(o.id, () => budgetApi.skip(o.id))}>
                          Skip
                        </button>
                      </span>
                    ) : (
                      <span className="flex items-center gap-2">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                            o.status === "paid" ? "bg-[#2fb88a]/15 text-[#1f8a66] dark:text-[#5fd3aa]" : "bg-stone-100 text-[#6e6e73] dark:bg-zinc-800"
                          }`}
                        >
                          {o.status === "paid" ? (income ? "Received" : "Paid") : "Skipped"}
                        </span>
                        <button type="button" className={textButton} disabled={busy === o.id} onClick={() => act(o.id, () => budgetApi.reopenOccurrence(o.id))}>
                          Undo
                        </button>
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section aria-label="Bills and income" className={`${card} p-5`}>
          <h2 className="mb-2 text-[17px] font-semibold text-stone-900 dark:text-zinc-100">Bills and income</h2>
          {data.recurring.length === 0 ? (
            <p className="text-sm text-[#6e6e73] dark:text-zinc-400">None yet.</p>
          ) : (
            <ul className="flex flex-col">
              {data.recurring.map((r) => {
                const income = !r.amount.startsWith("-");
                const rowClass = `flex w-full items-center gap-3 rounded-2xl px-2 py-2 text-left hover:bg-stone-50 dark:hover:bg-zinc-800/60 ${r.active ? "" : "opacity-50"}`;
                const body = (
                  <>
                    <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[#f2c14e]/20">
                      {r.loan_id ? "🏦" : income ? "💵" : "🧾"}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-stone-800 dark:text-zinc-100">{r.name}</span>
                      <span className="block truncate text-xs text-[#6e6e73] dark:text-zinc-400">
                        {describeSchedule(r.frequency, r.every, r.starts_on)}
                        {r.next_due ? ` · next ${dueLabel(r.next_due, today)}` : r.active ? "" : " · paused"}
                        {r.overdue > 0 ? ` · ${r.overdue} unpaid` : ""}
                      </span>
                    </span>
                    <span className={`text-sm font-semibold tabular-nums ${income ? incomeText : "text-stone-800 dark:text-zinc-100"}`}>
                      {formatMoney(r.amount, ledger.currency, { sign: income })}
                    </span>
                  </>
                );
                return (
                  <li key={r.id}>
                    {r.loan_id ? (
                      <Link href={ROUTES.loans} className={rowClass} title="Loan installments: change them under Loans">
                        {body}
                      </Link>
                    ) : (
                      <button type="button" onClick={() => setPanel({ item: r })} className={rowClass}>
                        {body}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      {panel && (
        <aside aria-label={panel.item ? "Edit bill or income" : "New bill or income"} className={`${card} w-full self-start p-5 md:w-96`}>
          <p className="mb-3 text-xs font-medium tracking-wide text-[#6e6e73] uppercase">{panel.item ? "Edit" : "New bill or income"}</p>
          <RecurringForm
            key={panel.item?.id ?? "new"}
            ledger={ledger}
            data={data}
            item={panel.item}
            today={today}
            onCancel={() => setPanel(null)}
            onSave={async (body) => {
              if (panel.item) await budgetApi.replaceRecurring(panel.item.id, body);
              else await budgetApi.createRecurring(ledger.id, body);
              await load();
              setPanel(null);
            }}
            onDelete={
              panel.item
                ? async () => {
                    await budgetApi.deleteRecurring(panel.item!.id);
                    await load();
                    setPanel(null);
                  }
                : undefined
            }
          />
        </aside>
      )}
    </div>
  );
}
