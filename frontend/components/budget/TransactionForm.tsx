"use client";

import { useState } from "react";
import { categoryTree } from "@/lib/budget/categories";
import { formatMoney, fromCents, toCents } from "@/lib/budget/money";
import type { Account, Category, Ledger, ShareMode, Transaction, TransactionInput, TransactionStatus } from "@/lib/budget/types";
import type { Member } from "@/lib/households";
import { errorBox, input, label, primary, textButton } from "./ui";

type Props = {
  ledger: Ledger;
  accounts: Account[];
  categories: Category[];
  /** People who can have paid (shared budgets). */
  people: Member[];
  transaction?: Transaction;
  defaultDate: string;
  onSave: (input: TransactionInput) => Promise<void>;
  onCancel: () => void;
  onDelete?: () => Promise<void>;
};

type SplitRow = { category_id: string; amount: string; note: string };

const abs = (amount: string) => amount.replace(/^-/, "");

function CategorySelect({
  categories,
  kind,
  value,
  onChange,
  name,
}: {
  categories: Category[];
  kind: "expense" | "income";
  value: string;
  onChange: (id: string) => void;
  name: string;
}) {
  return (
    <select aria-label={name} className={input} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Uncategorized</option>
      {categoryTree(
        categories.filter((c) => !c.archived || c.id === value),
        kind,
      ).map((parent) =>
        parent.children.length ? (
          <optgroup key={parent.id} label={parent.name}>
            <option value={parent.id}>{parent.name} (general)</option>
            {parent.children.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </optgroup>
        ) : (
          <option key={parent.id} value={parent.id}>
            {parent.name}
          </option>
        ),
      )}
    </select>
  );
}

// Add or edit one transaction: expense or income, its account and category (or split across several).
export function TransactionForm({ ledger, accounts, categories, people, transaction, defaultDate, onSave, onCancel, onDelete }: Props) {
  const t = transaction;
  const [kind, setKind] = useState<"expense" | "income">(t && !t.amount.startsWith("-") ? "income" : "expense");
  const [amount, setAmount] = useState(t ? abs(t.amount).replace(".", ",") : "");
  const [date, setDate] = useState(t?.date ?? defaultDate);
  const openAccounts = accounts.filter((a) => !a.archived || a.id === t?.account_id);
  const [accountId, setAccountId] = useState(t?.account_id ?? openAccounts[0]?.id ?? "");
  const [categoryId, setCategoryId] = useState(t?.category_id ?? "");
  const [description, setDescription] = useState(t?.description ?? "");
  const [payee, setPayee] = useState(t?.payee ?? "");
  const [paidBy, setPaidBy] = useState(t?.paid_by ?? "");
  const [status, setStatus] = useState<TransactionStatus>(t?.status ?? "actual");
  const [notes, setNotes] = useState(t?.notes ?? "");
  const [splits, setSplits] = useState<SplitRow[]>(
    t?.splits.map((s) => ({ category_id: s.category_id ?? "", amount: abs(s.amount).replace(".", ","), note: s.note })) ?? [],
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [shareMode, setShareMode] = useState<ShareMode>(t?.share_mode ?? "equal");
  const [shares, setShares] = useState<Record<string, string>>(
    Object.fromEntries((t?.shares ?? []).map((s) => [s.user_id, abs(s.amount).replace(".", ",")])),
  );

  const totalCents = toCents(amount);
  const splitCents = splits.map((s) => toCents(s.amount));
  const remaining = totalCents !== null && splitCents.every((c) => c !== null)
    ? totalCents - splitCents.reduce<number>((sum, c) => sum + (c ?? 0), 0)
    : null;
  const signed = (cents: number) => fromCents(kind === "expense" ? -cents : cents);
  const shareCents = people.map((m) => toCents(shares[m.user_id] || "0"));
  const shareLeft =
    totalCents !== null && shareCents.every((c) => c !== null)
      ? totalCents - shareCents.reduce<number>((sum, c) => sum + (c ?? 0), 0)
      : null;
  // Shared budgets: an account is someone's or joint (owner_id null). Spending from someone's account
  // is theirs to be paid back for; income into a joint account is a deposit by "Paid by".
  const shared = people.length > 1;
  const account = accounts.find((a) => a.id === accountId);
  const jointAccount = shared && !!account && account.owner_id === null;
  const payer = paidBy || account?.owner_id || "";
  const deposit = jointAccount && kind === "income";
  const me = people.find((m) => m.is_me)?.user_id ?? "";
  // Whose share it is matters for spending (and for income nobody deposited).
  const splitsPeople = shared && !deposit && (kind === "expense" || !payer);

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
    if (totalCents === null || totalCents <= 0) return setError("Enter an amount, e.g. 54,20.");
    if (!accountId) return setError("Choose an account.");
    if (splits.length) {
      if (splits.length < 2) return setError("A split needs at least two parts.");
      if (splitCents.some((c) => c === null || c <= 0)) return setError("Give every part a positive amount.");
      if (remaining !== 0) return setError("The parts must add up to the amount.");
    }
    if (splitsPeople && shareMode === "custom" && shareLeft !== 0) return setError("The shares must add up to the amount.");
    if (deposit && !paidBy) return setError("Say who deposited the money.");
    run(() =>
      onSave({
        account_id: accountId,
        date,
        amount: signed(totalCents),
        description: description.trim(),
        payee: payee.trim(),
        category_id: splits.length ? null : categoryId || null,
        paid_by: paidBy || null,
        status,
        notes,
        splits: splits.map((s, i) => ({ category_id: s.category_id || null, amount: signed(splitCents[i]!), note: s.note.trim() })),
        ...(people.length > 1
          ? {
              share_mode: splitsPeople && !(shareMode === "payer" && !payer) ? shareMode : "equal",
              shares:
                splitsPeople && shareMode === "custom"
                  ? people.map((m, i) => ({ user_id: m.user_id, amount: signed(shareCents[i] ?? 0) })).filter((s) => toCents(s.amount) !== 0)
                  : [],
            }
          : {}),
      }),
    );
  }

  const setSplit = (i: number, change: Partial<SplitRow>) =>
    setSplits((rows) => rows.map((row, j) => (j === i ? { ...row, ...change } : row)));

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3">
      {error && <p className={errorBox}>{error}</p>}
      <div role="group" aria-label="Type" className="flex rounded-full bg-stone-100 p-0.5 dark:bg-zinc-800">
        {(["expense", "income"] as const).map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={kind === k}
            onClick={() => {
              setKind(k);
              setCategoryId("");
              // Money into a joint account is someone's deposit: by default the user's.
              if (k === "income" && jointAccount && !paidBy && !t) setPaidBy(me);
              setSplits((rows) => rows.map((r) => ({ ...r, category_id: "" })));
            }}
            className="flex-1 rounded-full px-3 py-1.5 text-sm font-medium text-stone-500 capitalize aria-pressed:bg-white aria-pressed:text-stone-800 aria-pressed:shadow-sm dark:text-zinc-400 dark:aria-pressed:bg-zinc-900 dark:aria-pressed:text-zinc-100"
          >
            {k}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className={label}>
          Amount ({ledger.currency})
          <input className={`${input} text-base font-semibold tabular-nums`} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0,00" autoFocus={!t} />
        </label>
        <label className={label}>
          Date
          <input className={input} type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
        </label>
      </div>
      <label className={label}>
        Description
        <input className={input} value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. Weekly shopping" />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className={label}>
          Account
          <select className={input} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            {openAccounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <label className={label}>
          Payee
          <input className={input} value={payee} maxLength={200} onChange={(e) => setPayee(e.target.value)} placeholder="Shop, person…" />
        </label>
      </div>

      {splits.length === 0 ? (
        <div className="flex items-end gap-2">
          <label className={`${label} flex-1`}>
            Category
            <CategorySelect name="Category" categories={categories} kind={kind} value={categoryId} onChange={setCategoryId} />
          </label>
          <button
            type="button"
            className={`${textButton} pb-2.5`}
            onClick={() =>
              setSplits([
                { category_id: categoryId, amount: amount, note: "" },
                { category_id: "", amount: "", note: "" },
              ])
            }
          >
            Several categories
          </button>
        </div>
      ) : (
        <fieldset className="flex flex-col gap-2 rounded-2xl bg-stone-50 p-3 dark:bg-zinc-800/60">
          <legend className="sr-only">Split</legend>
          <div className="flex items-center justify-between text-xs font-medium text-stone-600 dark:text-zinc-400">
            <span>Split across categories</span>
            <span className={remaining === 0 ? "" : "text-[#c2412f] dark:text-[#ffb3a8]"}>
              {remaining === null ? "Check the amounts" : remaining === 0 ? "Adds up ✓" : `${formatMoney(fromCents(remaining), ledger.currency)} left`}
            </span>
          </div>
          {splits.map((s, i) => (
            <div key={i} className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <CategorySelect name={`Part ${i + 1} category`} categories={categories} kind={kind} value={s.category_id} onChange={(id) => setSplit(i, { category_id: id })} />
              </div>
              <div className="w-28 shrink-0">
                <input aria-label={`Part ${i + 1} amount`} className={`${input} tabular-nums`} inputMode="decimal" value={s.amount} onChange={(e) => setSplit(i, { amount: e.target.value })} placeholder="0,00" />
              </div>
              <button type="button" aria-label={`Remove part ${i + 1}`} className={textButton} onClick={() => setSplits((rows) => rows.filter((_, j) => j !== i))}>
                ✕
              </button>
            </div>
          ))}
          <div className="flex gap-3">
            <button
              type="button"
              className={textButton}
              onClick={() => setSplits((rows) => [...rows, { category_id: "", amount: remaining && remaining > 0 ? fromCents(remaining).replace(".", ",") : "", note: "" }])}
            >
              + Add part
            </button>
            <button type="button" className={textButton} onClick={() => setSplits([])}>
              Don&apos;t split
            </button>
          </div>
        </fieldset>
      )}

      {shared && (
        <label className={label}>
          {deposit ? "Deposited by" : kind === "income" ? "Received by" : "Paid by"}
          <select className={input} value={paidBy} onChange={(e) => setPaidBy(e.target.value)}>
            <option value="">
              {account?.owner_id
                ? `From the account's owner (${people.find((m) => m.user_id === account.owner_id)?.name ?? "them"})`
                : deposit
                  ? "Choose who"
                  : "The joint account"}
            </option>
            {people.map((m) => (
              <option key={m.user_id} value={m.user_id}>
                {m.is_me ? `Me (${m.name})` : m.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {splitsPeople && (
        <fieldset className="flex flex-col gap-2 text-sm">
          <legend className={`${label} mb-1`}>Whose is it</legend>
          <div className="flex rounded-full bg-stone-100 p-0.5 dark:bg-zinc-800">
            {(
              [
                ["equal", "Split equally"],
                ...(payer ? ([["payer", "Only the payer's"]] as const) : []),
                ["custom", "Custom"],
              ] as const
            ).map(([mode, text]) => (
              <button
                key={mode}
                type="button"
                aria-pressed={shareMode === mode}
                onClick={() => setShareMode(mode)}
                className="flex-1 rounded-full px-2 py-1 text-xs font-medium text-stone-500 aria-pressed:bg-white aria-pressed:text-stone-800 aria-pressed:shadow-sm dark:text-zinc-400 dark:aria-pressed:bg-zinc-900 dark:aria-pressed:text-zinc-100"
              >
                {text}
              </button>
            ))}
          </div>
          {shareMode === "custom" && (
            <div className="flex flex-col gap-2 rounded-2xl bg-stone-50 p-3 dark:bg-zinc-800/60">
              {people.map((m) => (
                <label key={m.user_id} className="flex items-center justify-between gap-3 text-sm">
                  <span>{m.is_me ? `Me (${m.name})` : m.name}</span>
                  <span className="w-28 shrink-0">
                    <input
                      aria-label={`Share of ${m.name}`}
                      inputMode="decimal"
                      className={`${input} tabular-nums`}
                      placeholder="0,00"
                      value={shares[m.user_id] ?? ""}
                      onChange={(e) => setShares((all) => ({ ...all, [m.user_id]: e.target.value }))}
                    />
                  </span>
                </label>
              ))}
              <p className={`text-xs ${shareLeft === 0 ? "text-stone-500" : "text-[#c2412f] dark:text-[#ffb3a8]"}`}>
                {shareLeft === null ? "Check the amounts" : shareLeft === 0 ? "Adds up ✓" : `${formatMoney(fromCents(shareLeft), ledger.currency)} left`}
              </p>
            </div>
          )}
        </fieldset>
      )}
      <label className="flex items-center gap-2 text-sm text-stone-700 dark:text-zinc-300">
        <input type="checkbox" checked={status === "planned"} onChange={(e) => setStatus(e.target.checked ? "planned" : "actual")} />
        Planned (not paid yet; doesn&apos;t change balances)
      </label>
      <label className={label}>
        Notes
        <textarea className={input} rows={2} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>

      <div className="flex flex-wrap items-center gap-3 pt-1">
        <button type="submit" className={primary} disabled={pending}>
          {pending ? "Saving…" : t ? "Save changes" : "Add transaction"}
        </button>
        <button type="button" className="text-sm text-stone-500 hover:underline" onClick={onCancel}>
          Cancel
        </button>
        {onDelete &&
          (confirmDelete ? (
            <span className="ml-auto flex items-center gap-2 text-xs">
              <span className="text-stone-500">Delete it?</span>
              <button type="button" className="font-semibold text-[#e0475e]" disabled={pending} onClick={() => run(onDelete)}>
                Delete
              </button>
              <button type="button" className={textButton} onClick={() => setConfirmDelete(false)}>
                Keep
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
