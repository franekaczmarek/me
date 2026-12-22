"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ROUTES } from "@/lib/apps";
import { budgetApi } from "@/lib/budget/api";
import { categoryTree } from "@/lib/budget/categories";
import { formatMoney } from "@/lib/budget/money";
import type { Account, Category, Ledger, StatementImport } from "@/lib/budget/types";
import { card, errorBox, incomeText, input, label, primary, secondary, textButton } from "./ui";

type Choice = { include: boolean; category_id: string; remember: boolean; transfer: boolean; payBill: boolean };
const SHORT = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

function CategoryPicker({ categories, value, onChange, income, name }: {
  categories: Category[];
  value: string;
  onChange: (id: string) => void;
  income: boolean;
  name: string;
}) {
  return (
    <select aria-label={name} className={`${input} py-1 text-xs`} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Uncategorized</option>
      {categoryTree(categories.filter((c) => !c.archived), income ? "income" : "expense").flatMap((parent) => [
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
  );
}

// Budget → Import: a bank statement (CSV, or PDF read by Claude) → rows to review → transactions.
export function ImportModule({ ledger }: { ledger: Ledger }) {
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [recent, setRecent] = useState<StatementImport[]>([]);
  const [accountId, setAccountId] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [current, setCurrent] = useState<StatementImport | null>(null);
  const [choices, setChoices] = useState<Record<number, Choice>>({});
  const [busy, setBusy] = useState<"reading" | "importing" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadRecent = useCallback(() => budgetApi.imports(ledger.id).then(setRecent), [ledger.id]);

  useEffect(() => {
    let live = true;
    Promise.all([budgetApi.accounts(ledger.id), budgetApi.categories(ledger.id), budgetApi.imports(ledger.id)])
      .then(([a, c, r]) => {
        if (!live) return;
        setAccounts(a);
        setCategories(c);
        setRecent(r);
        setAccountId((id) => id || a.find((x) => !x.archived)?.id || "");
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [ledger.id]);

  async function read(e: React.FormEvent) {
    e.preventDefault();
    if (!file || !accountId) return setError("Choose the account and the statement file.");
    setBusy("reading");
    setError(null);
    try {
      const result = await budgetApi.uploadStatement(ledger.id, accountId, file);
      setCurrent(result);
      setChoices(
        Object.fromEntries(
          result.rows.map((r) => [
            r.index,
            {
              include: !r.duplicate,
              category_id: r.category_id ?? "",
              remember: true,
              transfer: !!(r.transfer_match || r.own_transfer),
              payBill: !!r.bill_match,
            },
          ]),
        ),
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function confirm() {
    if (!current) return;
    setBusy("importing");
    setError(null);
    try {
      const done = await budgetApi.confirmImport(
        current.id,
        current.rows.map((r) => ({
          index: r.index,
          include: choices[r.index]?.include ?? false,
          category_id: choices[r.index]?.category_id || null,
          remember: choices[r.index]?.remember ?? true,
          as_transfer: choices[r.index]?.transfer ?? false,
          pay_bill: choices[r.index]?.payBill ?? false,
        })),
      );
      setCurrent(done);
      await loadRecent();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function cancel() {
    if (current?.status === "review") await budgetApi.deleteImport(current.id).catch(() => {});
    setCurrent(null);
    setFile(null);
    await loadRecent().catch(() => {});
  }

  const set = (index: number, change: Partial<Choice>) => setChoices((all) => ({ ...all, [index]: { ...all[index], ...change } }));
  const chosen = current?.rows.filter((r) => !r.duplicate && choices[r.index]?.include) ?? [];
  const accountName = (id: string) => accounts?.find((a) => a.id === id)?.name ?? "";

  if (!accounts) {
    return error ? <p className={errorBox}>Could not load: {error}</p> : <p className="text-sm text-[#6e6e73]">Loading…</p>;
  }

  if (current?.status === "done") {
    return (
      <section aria-label="Import finished" className={`${card} flex flex-col items-start gap-3 p-6`}>
        <h2 className="text-[17px] font-semibold text-stone-900 dark:text-zinc-100">
          Imported {current.imported} {current.imported === 1 ? "transaction" : "transactions"} into {accountName(current.account_id)}
        </h2>
        <div className="flex gap-3">
          <Link href={ROUTES.transactions} className={primary}>
            See transactions
          </Link>
          <button type="button" className={secondary} onClick={cancel}>
            Import another file
          </button>
        </div>
      </section>
    );
  }

  if (current) {
    const duplicates = current.rows.filter((r) => r.duplicate).length;
    const questions = current.rows.filter(
      (r) => !r.duplicate && r.question && !choices[r.index]?.category_id && !choices[r.index]?.transfer,
    ).length;
    return (
      <section aria-label="Review import" className={`${card} flex flex-col gap-4 p-5`}>
        <header className="flex flex-wrap items-baseline justify-between gap-3">
          <div>
            <h2 className="text-[17px] font-semibold text-stone-900 dark:text-zinc-100">
              {current.file_name || "Statement"} {current.bank && <span className="text-sm font-normal text-[#6e6e73]">· {current.bank}</span>}
            </h2>
            <p className="text-xs text-[#6e6e73] dark:text-zinc-400">
              {current.rows.length} rows into {accountName(current.account_id)}
              {duplicates > 0 && ` · ${duplicates} already imported`}
              {current.skipped > 0 && ` · ${current.skipped} ${current.skipped === 1 ? "line" : "lines"} skipped (not transactions)`}
            </p>
          </div>
          <div className="flex items-center gap-3">
            <button type="button" className={textButton} onClick={cancel}>
              Cancel
            </button>
            <button type="button" className={primary} disabled={busy !== null || chosen.length === 0} onClick={confirm}>
              {busy === "importing" ? "Importing…" : `Import ${chosen.length} ${chosen.length === 1 ? "transaction" : "transactions"}`}
            </button>
          </div>
        </header>
        {error && <p className={errorBox}>{error}</p>}
        {current.warning && (
          <p role="status" className="rounded-2xl bg-[#f2c14e]/15 px-4 py-2 text-sm text-[#6b4f00] dark:text-[#f5d77a]">
            {current.warning}
          </p>
        )}
        {questions > 0 && (
          <p className="text-sm text-stone-600 dark:text-zinc-300">
            Claude has {questions} {questions === 1 ? "question" : "questions"}: pick a category where asked. Your choices are
            remembered for next time.
          </p>
        )}
        <ul aria-label="Rows" className="flex flex-col divide-y divide-stone-100 dark:divide-zinc-800">
          {current.rows.map((r) => {
            const income = !r.amount.startsWith("-");
            const choice = choices[r.index];
            return (
              <li key={r.index} aria-label={r.description || r.payee} className={`flex flex-wrap items-center gap-3 py-2 ${r.duplicate || !choice?.include ? "opacity-50" : ""}`}>
                <input
                  type="checkbox"
                  aria-label={`Import ${r.description || r.payee}`}
                  checked={!r.duplicate && !!choice?.include}
                  disabled={r.duplicate}
                  onChange={(e) => set(r.index, { include: e.target.checked })}
                />
                <span className="w-24 shrink-0 text-xs text-[#6e6e73] tabular-nums dark:text-zinc-400">{DAY.format(new Date(`${r.date}T12:00:00`))}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-stone-800 dark:text-zinc-100" title={r.description}>
                    {r.payee || r.description}
                  </span>
                  {r.payee && <span className="block truncate text-xs text-[#6e6e73] dark:text-zinc-400">{r.description}</span>}
                  {r.duplicate && <span className="text-xs font-medium text-[#6e6e73]">Already imported</span>}
                  {!r.duplicate && r.question && !choice?.transfer && (
                    <span className="block text-xs font-medium text-[#c2412f] dark:text-[#ffb3a8]">{r.question}</span>
                  )}
                  {!r.duplicate && (r.transfer_match || r.own_transfer) && (
                    <label className="mt-0.5 flex items-center gap-1.5 text-xs text-stone-600 dark:text-zinc-300">
                      <input type="checkbox" checked={!!choice?.transfer} onChange={(e) => set(r.index, { transfer: e.target.checked })} />⇄{" "}
                      {r.transfer_match
                        ? `Transfer ${income ? "from" : "to"} ${r.transfer_match.account_name} (${SHORT.format(new Date(`${r.transfer_match.date}T12:00:00`))})`
                        : "Transfer between your accounts"}
                    </label>
                  )}
                  {!r.duplicate && r.bill_match && !choice?.transfer && (
                    <label className="mt-0.5 flex items-center gap-1.5 text-xs text-stone-600 dark:text-zinc-300">
                      <input type="checkbox" checked={!!choice?.payBill} onChange={(e) => set(r.index, { payBill: e.target.checked })} />🧾{" "}
                      {income ? "Receives" : "Pays"} {r.bill_match.name} (due {SHORT.format(new Date(`${r.bill_match.due_date}T12:00:00`))})
                    </label>
                  )}
                </span>
                {!r.duplicate && choice?.transfer && (
                  <span className="w-60 shrink-0 text-xs text-[#6e6e73] dark:text-zinc-400">Not spending or income</span>
                )}
                {!r.duplicate && !choice?.transfer && (
                  <span className="flex w-60 shrink-0 flex-col gap-1">
                    <CategoryPicker
                      name={`Category of ${r.description || r.payee}`}
                      categories={categories}
                      income={income}
                      value={choice?.category_id ?? ""}
                      onChange={(id) => set(r.index, { category_id: id })}
                    />
                    <span className="flex items-center justify-between gap-2 text-[11px] text-[#6e6e73] dark:text-zinc-400">
                      <span>
                        {choice?.category_id && choice.category_id === r.category_id
                          ? r.source === "rule"
                            ? "From your rule"
                            : r.source === "bill"
                              ? "From the bill"
                              : `Claude's ${r.confidence === "low" ? "guess" : "suggestion"}`
                          : ""}
                      </span>
                      {r.merchant && choice?.category_id && !(r.source === "rule" && choice.category_id === r.category_id) && (
                        <label className="flex items-center gap-1" title={`Next time, "${r.merchant}" goes to this category`}>
                          <input
                            type="checkbox"
                            checked={choice.remember}
                            onChange={(e) => set(r.index, { remember: e.target.checked })}
                          />
                          Remember “{r.merchant}”
                        </label>
                      )}
                    </span>
                  </span>
                )}
                <span className={`w-28 shrink-0 text-right text-sm font-semibold tabular-nums ${income ? incomeText : "text-stone-800 dark:text-zinc-100"}`}>
                  {formatMoney(r.amount, ledger.currency, { sign: income })}
                </span>
              </li>
            );
          })}
        </ul>
      </section>
    );
  }

  return (
    <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
      <form onSubmit={read} aria-label="Import a statement" className={`${card} flex flex-1 flex-col gap-4 p-5`}>
        <div>
          <h2 className="text-[17px] font-semibold text-stone-900 dark:text-zinc-100">Import a bank statement</h2>
          <p className="text-xs text-[#6e6e73] dark:text-zinc-400">
            A CSV export from your bank (mBank, PKO BP, ING, Revolut, …) or a PDF statement. Claude works out a new bank&apos;s
            layout once and reads PDFs; you review everything before it&apos;s added, and nothing is imported twice.
          </p>
        </div>
        {error && <p className={errorBox}>{error}</p>}
        <label className={label}>
          Into account
          <select className={input} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            {accounts
              .filter((a) => !a.archived)
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
          </select>
        </label>
        <label className={label}>
          Statement file (CSV or PDF)
          <input
            className={`${input} file:mr-3 file:rounded-full file:border-0 file:bg-stone-100 file:px-3 file:py-1 file:text-xs dark:file:bg-zinc-800`}
            type="file"
            accept=".csv,.pdf,text/csv,text/plain,application/pdf"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        </label>
        <button type="submit" className={`${primary} self-start`} disabled={busy !== null || !file}>
          {busy === "reading" ? "Reading the file…" : "Read the file"}
        </button>
        {busy === "reading" && file?.name.toLowerCase().endsWith(".pdf") && (
          <p className="text-xs text-[#6e6e73] dark:text-zinc-400">Claude is reading the PDF: this can take up to a minute.</p>
        )}
      </form>
      {recent.length > 0 && (
        <section aria-label="Recent imports" className={`${card} w-full p-5 lg:w-96`}>
          <h2 className="mb-2 text-[17px] font-semibold text-stone-900 dark:text-zinc-100">Recent imports</h2>
          <ul className="flex flex-col gap-2 text-sm">
            {recent.map((i) => (
              <li key={i.id} className="flex items-baseline justify-between gap-3">
                <span className="min-w-0">
                  <span className="block truncate text-stone-800 dark:text-zinc-100">{i.file_name || "Statement"}</span>
                  <span className="text-xs text-[#6e6e73] dark:text-zinc-400">
                    {accountName(i.account_id)} · {DAY.format(new Date(i.created_at))}
                  </span>
                </span>
                <span className="shrink-0 text-xs text-[#6e6e73] dark:text-zinc-400">
                  {i.status === "done" ? `${i.imported} added` : "Not finished"}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
