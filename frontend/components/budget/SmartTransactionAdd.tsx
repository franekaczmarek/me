"use client";

import { useState } from "react";
import { budgetApi } from "@/lib/budget/api";
import { categoryTree } from "@/lib/budget/categories";
import { formatMoney } from "@/lib/budget/money";
import type { Account, Category, Ledger, TransactionDraft } from "@/lib/budget/types";
import { errorBox, incomeText, input, primary, secondary } from "./ui";

const SHORT = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short" });

type Row = TransactionDraft & { include: boolean };

/** "Type it the way you'd say it": Claude turns a note into transactions, shown for review before adding. */
export function SmartTransactionAdd({
  ledger,
  accounts,
  categories,
  onAdded,
}: {
  ledger: Ledger;
  accounts: Account[];
  categories: Category[];
  onAdded: () => void;
}) {
  const [text, setText] = useState("");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<"reading" | "adding" | null>(null);

  async function read(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim() || pending) return;
    setError(null);
    setPending("reading");
    try {
      const result = await budgetApi.parse(ledger.id, text.trim());
      setRows(result.transactions.map((t) => ({ ...t, include: true })));
      setWarnings(result.warnings);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setPending(null);
    }
  }

  async function add() {
    const chosen = (rows ?? []).filter((r) => r.include);
    setPending("adding");
    setError(null);
    try {
      for (const r of chosen) {
        await budgetApi.createTransaction(ledger.id, {
          account_id: r.account_id,
          date: r.date,
          amount: r.amount,
          description: r.description,
          payee: r.payee,
          category_id: r.category_id,
          paid_by: null,
          status: "actual",
          notes: "",
          splits: [],
        });
      }
      setRows(null);
      setText("");
      setWarnings([]);
      onAdded();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setPending(null);
    }
  }

  const set = (i: number, change: Partial<Row>) => setRows((rs) => rs!.map((r, j) => (j === i ? { ...r, ...change } : r)));
  const chosen = rows?.filter((r) => r.include).length ?? 0;
  const open = accounts.filter((a) => !a.archived);

  return (
    <section
      aria-label="Quick add"
      className="rounded-xl bg-[#f4f4f6] px-2 py-1 dark:bg-zinc-900"
    >
      <form onSubmit={read} className="flex items-center gap-2">
        <span aria-hidden className="pl-2 text-[15px]">
          ✨
        </span>
        <input
          aria-label="Describe transactions"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="e.g. biedronka 54,20 wczoraj, fuel 250 on Monday, salary 8450"
          className="min-h-10 min-w-0 flex-1 bg-transparent px-1 text-sm text-stone-800 outline-none placeholder:text-[#8e8e93] dark:text-zinc-100 dark:placeholder:text-zinc-500"
        />
        <button type="submit" className="h-8 rounded-lg bg-[#ff6b57] px-3 text-[13px] font-semibold text-white hover:bg-[#f25a46] disabled:bg-transparent disabled:text-[#8e8e93] dark:disabled:text-zinc-500" disabled={!text.trim() || pending !== null}>
          {pending === "reading" ? "Reading…" : "Read"}
        </button>
      </form>
      {error && <p className={`${errorBox} mt-3`}>{error}</p>}
      {rows && (
        <div className="mt-1 flex flex-col gap-2 px-1 pb-2">
          {warnings.map((w) => (
            <p key={w} className="text-xs text-[#9a7414] dark:text-[#f5d77a]">
              {w}
            </p>
          ))}
          {rows.length === 0 && <p className="text-sm text-[#6e6e73] dark:text-zinc-400">No transactions found in that note.</p>}
          <ul aria-label="Drafts" className="flex flex-col divide-y divide-stone-100 dark:divide-zinc-800">
            {rows.map((r, i) => {
              const income = !r.amount.startsWith("-");
              return (
                <li key={i} aria-label={r.description} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                  <input
                    type="checkbox"
                    aria-label={`Add ${r.description}`}
                    checked={r.include}
                    onChange={(e) => set(i, { include: e.target.checked })}
                  />
                  <span className="w-24 shrink-0 text-xs text-[#6e6e73] dark:text-zinc-400">{SHORT.format(new Date(`${r.date}T12:00:00`))}</span>
                  <span className="min-w-32 flex-1 truncate text-sm text-stone-800 dark:text-zinc-100">
                    {r.description}
                    {r.payee && r.payee !== r.description ? <span className="text-[#6e6e73]"> · {r.payee}</span> : null}
                  </span>
                  <span className="w-44 shrink-0">
                    <select
                      aria-label={`Category of ${r.description}`}
                      className={`${input} py-1 text-xs`}
                      value={r.category_id ?? ""}
                      onChange={(e) => set(i, { category_id: e.target.value || null, category_source: null })}
                    >
                      <option value="">Uncategorized</option>
                      {categoryTree(categories.filter((c) => !c.archived), income ? "income" : "expense").flatMap((parent) => [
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
                  </span>
                  {open.length > 1 && (
                    <span className="w-32 shrink-0">
                      <select
                        aria-label={`Account of ${r.description}`}
                        className={`${input} py-1 text-xs`}
                        value={r.account_id}
                        onChange={(e) => set(i, { account_id: e.target.value })}
                      >
                        {open.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                      </select>
                    </span>
                  )}
                  <span className={`w-28 shrink-0 text-right text-sm font-semibold tabular-nums ${income ? incomeText : "text-stone-800 dark:text-zinc-100"}`}>
                    {formatMoney(r.amount, ledger.currency, { sign: income })}
                  </span>
                </li>
              );
            })}
          </ul>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              className={secondary}
              onClick={() => {
                setRows(null);
                setWarnings([]);
              }}
            >
              Cancel
            </button>
            {rows.length > 0 && (
              <button type="button" className={primary} disabled={chosen === 0 || pending !== null} onClick={add}>
                {pending === "adding" ? "Adding…" : `Add ${chosen} ${chosen === 1 ? "transaction" : "transactions"}`}
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
