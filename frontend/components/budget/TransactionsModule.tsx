"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { budgetApi } from "@/lib/budget/api";
import { categoryLabel } from "@/lib/budget/categories";
import { formatMoney, sumMoney } from "@/lib/budget/money";
import type { Account, Category, Ledger, Transaction, TransactionInput, TransferInput } from "@/lib/budget/types";
import { isoDay } from "@/lib/dates";
import { useHousehold } from "@/lib/useHousehold";
import { SmartTransactionAdd } from "./SmartTransactionAdd";
import { TransactionForm } from "./TransactionForm";
import { TransferForm } from "./TransferForm";
import { list } from "@/components/styles";
import { card, errorBox, incomeText, input, primary, secondary, tile } from "./ui";

type Panel =
  | { mode: "new" }
  | { mode: "edit"; transaction: Transaction }
  | { mode: "transfer"; transfer?: { id: string; input: TransferInput } }
  | null;

type Data = { accounts: Account[]; categories: Category[]; items: Transaction[]; next: string | null };

const DAY = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long" });
const dayTitle = (day: string, today: string) =>
  day === today ? "Today" : DAY.format(new Date(`${day}T12:00:00`));

/** Without an account filter a transfer shows once, as its outgoing side. */
function visible(items: Transaction[], filtered: boolean): Transaction[] {
  if (filtered) return items;
  const outgoing = new Set(items.filter((t) => t.transfer_id && t.amount.startsWith("-")).map((t) => t.transfer_id));
  return items.filter((t) => !t.transfer_id || t.amount.startsWith("-") || !outgoing.has(t.transfer_id));
}

function byDay(items: Transaction[]): [string, Transaction[]][] {
  const groups = new Map<string, Transaction[]>();
  for (const t of items) groups.set(t.date, [...(groups.get(t.date) ?? []), t]);
  return [...groups.entries()];
}

// Budget → Transactions: the newest first, by day; add, edit, split and move money between accounts.
export function TransactionsModule({ ledger }: { ledger: Ledger }) {
  const today = isoDay(new Date());
  const household = useHousehold();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [accountFilter, setAccountFilter] = useState("");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const latestLoad = useRef(0);

  // Search after a short pause in typing.
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const filters = { account_id: accountFilter || undefined, q: query || undefined };
  const load = useCallback(() => {
    const id = ++latestLoad.current;
    return Promise.all([
      budgetApi.accounts(ledger.id),
      budgetApi.categories(ledger.id),
      budgetApi.transactions(ledger.id, { account_id: accountFilter || undefined, q: query || undefined }),
    ]).then(([accounts, categories, page]) => {
      if (id !== latestLoad.current) return; // a newer load (other filter or budget) wins
      setData({ accounts, categories, items: page.items, next: page.next });
      setError(null);
    });
  }, [ledger.id, accountFilter, query]);

  useEffect(() => {
    let current = true;
    load().catch((e: Error) => current && setError(e.message));
    return () => {
      current = false;
    };
  }, [load, attempt]);

  async function loadMore() {
    if (!data?.next) return;
    setLoadingMore(true);
    try {
      const page = await budgetApi.transactions(ledger.id, filters, data.next);
      setData((d) => d && { ...d, items: [...d.items, ...page.items], next: page.next });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoadingMore(false);
    }
  }

  async function afterChange() {
    await load();
    setPanel(null);
  }

  if (error && !data) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p className={errorBox}>Could not load transactions: {error}</p>
        <button type="button" className={secondary} onClick={() => setAttempt((n) => n + 1)}>
          Try again
        </button>
      </div>
    );
  }
  if (!data) return <p className="text-sm text-[#6e6e73]">Loading transactions…</p>;

  const accountName = (id: string) => data.accounts.find((a) => a.id === id)?.name ?? "";
  const people = ledger.shared ? (household?.members ?? []) : [];
  const total = sumMoney(data.accounts.filter((a) => !a.archived).map((a) => a.balance));

  function open(t: Transaction) {
    if (t.investment_id) return setNotice("Money moved to or from an investment: change it under Investments.");
    if (!t.transfer_id) return setPanel({ mode: "edit", transaction: t });
    const sides = data!.items.filter((x) => x.transfer_id === t.transfer_id);
    const out = sides.find((x) => x.amount.startsWith("-")) ?? t;
    const into = sides.find((x) => !x.amount.startsWith("-"));
    setPanel({
      mode: "transfer",
      transfer: {
        id: t.transfer_id,
        input: {
          from_account_id: out.account_id,
          to_account_id: into?.account_id ?? "",
          amount: out.amount.replace(/^-/, ""),
          date: t.date,
          description: t.description,
        },
      },
    });
  }

  function what(t: Transaction): { text: string; color: string } {
    if (t.investment_id) return { text: t.amount.startsWith("-") ? "To investments" : "From investments", color: "#a8a29e" };
    if (t.transfer_id) {
      const other = data!.items.find((x) => x.transfer_id === t.transfer_id && x.id !== t.id);
      const [from, to] = t.amount.startsWith("-") ? [t, other] : [other, t];
      const route = from && to ? ` · ${accountName(from.account_id)} → ${accountName(to.account_id)}` : "";
      return { text: `Transfer${route}`, color: "#a8a29e" };
    }
    if (t.splits.length) return { text: `Split · ${t.splits.length} categories`, color: "#a8a29e" };
    const category = data!.categories.find((c) => c.id === t.category_id);
    return category
      ? { text: categoryLabel(data!.categories, category.id)!, color: category.color }
      : { text: "Uncategorized", color: "#d6d3d1" };
  }

  return (
    <div className="flex flex-1 flex-col gap-4 md:flex-row">
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <SmartTransactionAdd
          ledger={ledger}
          accounts={data.accounts}
          categories={data.categories}
          onAdded={() => load().catch((e: Error) => setError(e.message))}
        />
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={primary} onClick={() => setPanel({ mode: "new" })}>
            Add transaction
          </button>
          <button type="button" className={secondary} onClick={() => setPanel({ mode: "transfer" })}>
            ⇄ Transfer
          </button>
          <input
            aria-label="Search transactions"
            className={`${input} max-w-56 rounded-full`}
            placeholder="Search…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select
            aria-label="Account filter"
            className={`${input} max-w-48 rounded-full`}
            value={accountFilter}
            onChange={(e) => setAccountFilter(e.target.value)}
          >
            <option value="">All accounts</option>
            {data.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </div>
        {error && <p className={errorBox}>{error}</p>}
        {notice && (
          <p role="status" className="flex items-center gap-3 rounded-2xl bg-stone-100 px-4 py-2 text-sm text-stone-600 dark:bg-zinc-800 dark:text-zinc-300">
            <span className="flex-1">{notice}</span>
            <a href="/budget/investments" className="font-semibold text-[#c2412f] dark:text-[#ffb3a8]">
              Open Investments
            </a>
            <button type="button" aria-label="Dismiss" className="text-stone-400" onClick={() => setNotice(null)}>
              ×
            </button>
          </p>
        )}

        {data.items.length === 0 ? (
          <div className={`${card} p-8 text-center`}>
            <p className="text-sm text-[#6e6e73] dark:text-zinc-400">
              {query || accountFilter ? "Nothing matches." : "No transactions yet. Add your first one."}
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-5">
            {byDay(visible(data.items, !!accountFilter)).map(([day, items]) => (
              <section key={day} aria-label={dayTitle(day, today)} className="flex flex-col gap-2">
                <header className="flex items-baseline justify-between px-1">
                  <h2 className="text-[15px] font-semibold text-stone-900 dark:text-zinc-100">{dayTitle(day, today)}</h2>
                  <span className="text-xs text-[#6e6e73] tabular-nums">
                    {formatMoney(sumMoney(items.filter((t) => !t.transfer_id && t.status === "actual").map((t) => t.amount)), ledger.currency, { sign: true })}
                  </span>
                </header>
                <ul className={list}>
                  {items.map((t) => {
                    const w = what(t);
                    // A transfer seen from all accounts is neither in nor out.
                    const neutral = !!t.transfer_id && !accountFilter;
                    const income = !neutral && !t.amount.startsWith("-");
                    return (
                      <li key={t.id}>
                        <button
                          type="button"
                          onClick={() => open(t)}
                          className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-[#fafafb] dark:hover:bg-zinc-800/50"
                        >
                          <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ background: w.color }} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium text-stone-800 dark:text-zinc-100">
                              {t.description || t.payee || w.text}
                            </span>
                            <span className="block truncate text-xs text-[#6e6e73] dark:text-zinc-400">
                              {t.transfer_id && !accountFilter ? w.text : `${w.text} · ${accountName(t.account_id)}`}
                            </span>
                          </span>
                          {t.status === "planned" && (
                            <span className="rounded-full bg-[#f2c14e]/20 px-2 py-0.5 text-[11px] font-medium text-[#8a6a10] dark:text-[#f5d98a]">
                              Planned
                            </span>
                          )}
                          <span
                            className={`text-sm font-semibold tabular-nums ${
                              income ? incomeText : "text-stone-800 dark:text-zinc-100"
                            } ${t.status === "planned" ? "opacity-60" : ""}`}
                          >
                            {formatMoney(neutral ? t.amount.replace(/^-/, "") : t.amount, ledger.currency, { sign: income })}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
            {data.next && (
              <button type="button" className={`${secondary} self-center`} disabled={loadingMore} onClick={loadMore}>
                {loadingMore ? "Loading…" : "Load more"}
              </button>
            )}
          </div>
        )}
      </div>

      <div className="flex w-full flex-col gap-4 md:w-80 md:shrink-0">
        {panel ? (
          <aside
            aria-label={panel.mode === "new" ? "New transaction" : panel.mode === "edit" ? "Edit transaction" : "Transfer"}
            className={`${card} p-5`}
          >
            <p className="mb-3 text-xs font-medium tracking-wide text-[#6e6e73] uppercase">
              {panel.mode === "new" ? "New transaction" : panel.mode === "edit" ? "Edit transaction" : "Transfer between accounts"}
            </p>
            {panel.mode === "transfer" ? (
              <TransferForm
                key={panel.transfer?.id ?? "new"}
                ledger={ledger}
                accounts={data.accounts}
                transfer={panel.transfer?.input}
                defaultDate={today}
                onCancel={() => setPanel(null)}
                onSave={async (body) => {
                  if (panel.transfer) await budgetApi.replaceTransfer(panel.transfer.id, body);
                  else await budgetApi.createTransfer(ledger.id, body);
                  await afterChange();
                }}
                onDelete={
                  panel.transfer
                    ? async () => {
                        const side = data.items.find((t) => t.transfer_id === panel.transfer!.id);
                        if (side) await budgetApi.deleteTransaction(side.id);
                        await afterChange();
                      }
                    : undefined
                }
              />
            ) : (
              <TransactionForm
                key={panel.mode === "edit" ? panel.transaction.id : "new"}
                ledger={ledger}
                accounts={data.accounts}
                categories={data.categories}
                people={people}
                transaction={panel.mode === "edit" ? panel.transaction : undefined}
                defaultDate={today}
                onCancel={() => setPanel(null)}
                onSave={async (body: TransactionInput) => {
                  if (panel.mode === "edit") await budgetApi.replaceTransaction(panel.transaction.id, body);
                  else await budgetApi.createTransaction(ledger.id, body);
                  await afterChange();
                }}
                onDelete={
                  panel.mode === "edit"
                    ? async () => {
                        await budgetApi.deleteTransaction(panel.transaction.id);
                        await afterChange();
                      }
                    : undefined
                }
              />
            )}
          </aside>
        ) : (
          <section aria-label="Balances" className={`${tile} p-5`}>
            <header className="flex items-baseline justify-between">
              <h2 className="text-[17px] font-semibold text-stone-900 dark:text-zinc-100">Balances</h2>
              <span className="text-sm font-semibold text-stone-800 tabular-nums dark:text-zinc-100">
                {formatMoney(total, ledger.currency)}
              </span>
            </header>
            <ul className="mt-3 flex flex-col gap-2">
              {data.accounts
                .filter((a) => !a.archived)
                .map((a) => (
                  <li key={a.id} className="flex items-baseline justify-between text-sm">
                    <span className="text-stone-600 dark:text-zinc-300">{a.name}</span>
                    <span className="font-medium text-stone-800 tabular-nums dark:text-zinc-100">
                      {formatMoney(a.balance, a.currency)}
                    </span>
                  </li>
                ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
