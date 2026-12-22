"use client";

import { useCallback, useEffect, useState } from "react";
import { budgetApi } from "@/lib/budget/api";
import { formatMoney, fromCents, sumMoney, toCents } from "@/lib/budget/money";
import type { Account, AccountInput, AccountKind, Ledger } from "@/lib/budget/types";
import type { Member } from "@/lib/households";
import { useHousehold } from "@/lib/useHousehold";
import { card, errorBox, input, label, primary, secondary, textButton } from "./ui";

const KINDS: { value: AccountKind; label: string; icon: string }[] = [
  { value: "checking", label: "Current account", icon: "🏦" },
  { value: "savings", label: "Savings", icon: "🐷" },
  { value: "card", label: "Credit card", icon: "💳" },
  { value: "cash", label: "Cash", icon: "👛" },
  { value: "other", label: "Other", icon: "📦" },
];
const kindOf = (kind: AccountKind) => KINDS.find((k) => k.value === kind) ?? KINDS[4];

function AccountForm({
  account,
  people,
  submitLabel,
  onSave,
  onCancel,
}: {
  account?: Account;
  /** Shared budgets: whose the account can be. */
  people: Member[];
  submitLabel: string;
  onSave: (input: AccountInput) => Promise<void>;
  onCancel: () => void;
}) {
  const [name, setName] = useState(account?.name ?? "");
  const [kind, setKind] = useState<AccountKind>(account?.kind ?? "checking");
  const [opening, setOpening] = useState((account?.opening_balance ?? "0.00").replace(".", ","));
  const [owner, setOwner] = useState(account?.owner_id ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const cents = toCents(opening);
    if (!name.trim()) return setError("Give the account a name.");
    if (cents === null) return setError("The opening balance must be an amount, e.g. 1200,00.");
    setError(null);
    setPending(true);
    try {
      await onSave({
        name: name.trim(),
        kind,
        opening_balance: fromCents(cents),
        ...(people.length > 1 ? { owner_id: owner || null } : {}),
      });
    } catch (err) {
      setError((err as Error).message);
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3">
      {error && <p className={errorBox}>{error}</p>}
      <label className={label}>
        Name
        <input className={input} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} autoFocus />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className={label}>
          Kind
          <select className={input} value={kind} onChange={(e) => setKind(e.target.value as AccountKind)}>
            {KINDS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
        </label>
        <label className={label}>
          Opening balance
          <input className={`${input} tabular-nums`} inputMode="decimal" value={opening} onChange={(e) => setOpening(e.target.value)} />
        </label>
      </div>
      {people.length > 1 && (
        <label className={label}>
          Whose account
          <select className={input} value={owner} onChange={(e) => setOwner(e.target.value)}>
            <option value="">Joint (shared by everyone)</option>
            {people.map((m) => (
              <option key={m.user_id} value={m.user_id}>
                {m.is_me ? `Mine (${m.name})` : `${m.name}'s`}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="flex items-center gap-3">
        <button type="submit" className={primary} disabled={pending}>
          {pending ? "Saving…" : submitLabel}
        </button>
        <button type="button" className="text-sm text-[#6e6e73] hover:underline" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

// Budget → Accounts: each account with its balance; add, edit, archive or delete.
export function AccountsModule({ ledger }: { ledger: Ledger }) {
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null); // account id, or "new"
  const [confirm, setConfirm] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const household = useHousehold();
  const people = ledger.shared ? (household?.members ?? []) : [];
  const ownerName = (id: string | null) => {
    if (!id) return "Joint";
    const m = people.find((p) => p.user_id === id);
    return m ? (m.is_me ? "Mine" : `${m.name}'s`) : "Someone's";
  };

  const load = useCallback(() => budgetApi.accounts(ledger.id), [ledger.id]);
  useEffect(() => {
    let current = true;
    load()
      .then((list) => current && (setAccounts(list), setError(null)))
      .catch((e: Error) => current && setError(e.message));
    return () => {
      current = false;
    };
  }, [load, attempt]);

  async function act(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
      setAccounts(await load());
      setEditing(null);
      setConfirm(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  if (!accounts) {
    return error ? (
      <div className="flex flex-col items-start gap-3">
        <p className={errorBox}>Could not load accounts: {error}</p>
        <button type="button" className={secondary} onClick={() => setAttempt((n) => n + 1)}>
          Try again
        </button>
      </div>
    ) : (
      <p className="text-sm text-[#6e6e73]">Loading accounts…</p>
    );
  }

  const open = accounts.filter((a) => !a.archived);
  const archived = accounts.filter((a) => a.archived);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <p className="text-sm text-[#6e6e73] dark:text-zinc-400">
          Total{" "}
          <span className="text-[17px] font-semibold text-stone-900 tabular-nums dark:text-zinc-100">
            {formatMoney(sumMoney(open.map((a) => a.balance)), ledger.currency)}
          </span>
        </p>
        {editing !== "new" && (
          <button type="button" className={primary} onClick={() => setEditing("new")}>
            Add account
          </button>
        )}
      </div>
      {error && <p className={errorBox}>{error}</p>}
      <ul aria-label="Accounts" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {editing === "new" && (
          <li className={`${card} p-5`}>
            <AccountForm people={people} submitLabel="Add account" onCancel={() => setEditing(null)} onSave={(body) => act(() => budgetApi.createAccount(ledger.id, body))} />
          </li>
        )}
        {[...open, ...archived].map((a) => (
          <li key={a.id} aria-label={a.name} className={`${card} p-5 ${a.archived ? "opacity-60" : ""}`}>
            {editing === a.id ? (
              <AccountForm account={a} people={people} submitLabel="Save changes" onCancel={() => setEditing(null)} onSave={(body) => act(() => budgetApi.updateAccount(a.id, body))} />
            ) : (
              <div className="flex flex-col gap-3">
                <div className="flex items-center gap-3">
                  <span aria-hidden className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#f2c14e]/20 text-xl">
                    {kindOf(a.kind).icon}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold text-stone-800 dark:text-zinc-100">{a.name}</p>
                    <p className="text-xs text-[#6e6e73] dark:text-zinc-400">
                      {kindOf(a.kind).label}
                      {a.archived ? " · archived" : ""}
                      {ledger.shared && (
                        <span className="ml-2 rounded-full bg-[#9b87f5]/15 px-2 py-0.5 text-[11px] font-medium text-[#5b4bb0] dark:text-[#c9bdfb]">
                          {ownerName(a.owner_id)}
                        </span>
                      )}
                    </p>
                  </div>
                </div>
                <p className="text-2xl font-semibold text-stone-800 tabular-nums dark:text-zinc-100">{formatMoney(a.balance, a.currency)}</p>
                <p className="text-xs text-[#6e6e73] dark:text-zinc-400">Opening balance {formatMoney(a.opening_balance, a.currency)}</p>
                <div className="flex flex-wrap items-center gap-3">
                  <button type="button" className={textButton} onClick={() => setEditing(a.id)}>
                    Edit
                  </button>
                  <button type="button" className={textButton} onClick={() => act(() => budgetApi.updateAccount(a.id, { archived: !a.archived }))}>
                    {a.archived ? "Unarchive" : "Archive"}
                  </button>
                  {confirm === a.id ? (
                    <span className="flex items-center gap-2 text-xs">
                      <span className="text-[#6e6e73]">Delete {a.name}?</span>
                      <button type="button" className="font-semibold text-[#e0475e]" onClick={() => act(() => budgetApi.deleteAccount(a.id))}>
                        Delete
                      </button>
                      <button type="button" className={textButton} onClick={() => setConfirm(null)}>
                        Keep
                      </button>
                    </span>
                  ) : (
                    <button type="button" className={textButton} onClick={() => setConfirm(a.id)}>
                      Delete…
                    </button>
                  )}
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
