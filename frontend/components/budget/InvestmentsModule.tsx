"use client";

import { useCallback, useEffect, useState } from "react";
import { budgetApi } from "@/lib/budget/api";
import { formatMoney, fromCents, toCents } from "@/lib/budget/money";
import type {
  Account,
  EntryInput,
  Investment,
  InvestmentDetail,
  InvestmentEntryKind,
  InvestmentInput,
  InvestmentKind,
  Ledger,
  Portfolio,
} from "@/lib/budget/types";
import { isoDay } from "@/lib/dates";
import { card, errorBox, incomeText, input, label, primary, secondary, textButton } from "./ui";
import { ValueChart } from "./ValueChart";

// Budget → Investments: accounts like IKE, IKZE, brokerage, deposits, bonds, crypto, tracked by their
// money flows and values entered by hand. Figures come from the backend (portfolio.py).

export const KINDS: Record<InvestmentKind, { label: string; icon: string }> = {
  ike: { label: "IKE", icon: "🧓" },
  ikze: { label: "IKZE", icon: "🧾" },
  brokerage: { label: "Brokerage account", icon: "📈" },
  deposit: { label: "Term deposit", icon: "🏦" },
  bonds: { label: "Bonds", icon: "📜" },
  crypto: { label: "Crypto", icon: "🪙" },
  other: { label: "Other", icon: "💼" },
};

export const ENTRY_KINDS: Record<InvestmentEntryKind, string> = {
  value: "Value today",
  deposit: "Deposit",
  withdrawal: "Withdrawal",
  dividend: "Dividend",
  interest: "Interest",
  fee: "Fee",
};

const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
const STALE_DAYS = 90;
const lossText = "text-[#c2412f] dark:text-[#ffb3a8]";

/** 0.1455 → "+14.6%"; null → "—". */
export function formatPercent(rate: string | number | null): string {
  if (rate === null) return "—";
  const value = Math.round(Number(rate) * 1000 + Math.sign(Number(rate)) * 1e-6) / 10; // 0.1455 → 14.6, not 14.5
  return `${value > 0 ? "+" : ""}${value.toLocaleString("en-GB", { maximumFractionDigits: 1, minimumFractionDigits: 1 })}%`;
}

/** Whether its value hasn't been updated for a while (or ever, once money is in). */
export function needsValue(item: Investment, today: string): boolean {
  if (!item.last_valued) return Number(item.invested) > 0;
  return (new Date(`${today}T12:00:00`).getTime() - new Date(`${item.last_valued}T12:00:00`).getTime()) / 86_400_000 > STALE_DAYS;
}

function InvestmentForm({
  item,
  onSave,
  onCancel,
  onDelete,
}: {
  item?: Investment;
  onSave: (input: InvestmentInput) => Promise<void>;
  onCancel: () => void;
  onDelete?: () => Promise<void>;
}) {
  const [name, setName] = useState(item?.name ?? "");
  const [kind, setKind] = useState<InvestmentKind>(item?.kind ?? "ike");
  const [archived, setArchived] = useState(item?.archived ?? false);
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

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return setError("Give it a name, e.g. IKE at mBank.");
        run(() => onSave({ name: name.trim(), kind, archived }));
      }}
    >
      {error && <p className={errorBox}>{error}</p>}
      <label className={label}>
        Name
        <input className={input} value={name} onChange={(e) => setName(e.target.value)} placeholder="IKE at mBank" />
      </label>
      <label className={label}>
        Kind
        <select className={input} value={kind} onChange={(e) => setKind(e.target.value as InvestmentKind)}>
          {Object.entries(KINDS).map(([value, k]) => (
            <option key={value} value={value}>
              {k.label}
            </option>
          ))}
        </select>
      </label>
      {item && (
        <label className="flex items-center gap-2 text-sm text-stone-600 dark:text-zinc-300">
          <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} />
          Closed (kept in the history, left out of the totals chart)
        </label>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" className={primary} disabled={pending}>
          {item ? "Save" : "Add investment"}
        </button>
        <button type="button" className={secondary} onClick={onCancel}>
          Cancel
        </button>
        {onDelete &&
          (confirmDelete ? (
            <span className="ml-auto flex items-center gap-2 text-xs">
              Delete it and its entries?
              <button type="button" className="font-semibold text-[#c2412f]" onClick={() => run(onDelete)}>
                Delete
              </button>
              <button type="button" className={textButton} onClick={() => setConfirmDelete(false)}>
                Keep
              </button>
            </span>
          ) : (
            <button type="button" className={`${textButton} ml-auto`} onClick={() => setConfirmDelete(true)}>
              Delete
            </button>
          ))}
      </div>
    </form>
  );
}

function EntryForm({
  first,
  accounts,
  today,
  onSave,
  onCancel,
}: {
  first: InvestmentEntryKind;
  accounts: Account[];
  today: string;
  onSave: (input: EntryInput) => Promise<void>;
  onCancel: () => void;
}) {
  const [kind, setKind] = useState<InvestmentEntryKind>(first);
  const [date, setDate] = useState(today);
  const [amount, setAmount] = useState("");
  const [accountId, setAccountId] = useState(accounts.find((a) => !a.archived)?.id ?? "");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const moves = kind === "deposit" || kind === "withdrawal";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const cents = toCents(amount);
    if (cents === null || cents < 0 || (cents === 0 && kind !== "value")) return setError("Enter an amount, e.g. 1000.");
    setError(null);
    setPending(true);
    try {
      await onSave({ date, kind, amount: fromCents(cents), account_id: moves && accountId ? accountId : null, note: note.trim() });
    } catch (err) {
      setError((err as Error).message);
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      {error && <p className={errorBox}>{error}</p>}
      <label className={label}>
        What
        <select className={input} value={kind} onChange={(e) => setKind(e.target.value as InvestmentEntryKind)}>
          {Object.entries(ENTRY_KINDS).map(([value, text]) => (
            <option key={value} value={value}>
              {text}
            </option>
          ))}
        </select>
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className={label}>
          {kind === "value" ? "Total value" : "Amount"}
          <input className={input} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        <label className={label}>
          Date
          <input className={input} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
      </div>
      {kind === "value" && (
        <p className="text-xs text-[#6e6e73] dark:text-zinc-400">What the whole investment is worth that day, as your broker or bank shows it.</p>
      )}
      {moves && (
        <label className={label}>
          {kind === "deposit" ? "From account" : "Into account"}
          <select className={input} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            <option value="">Not from a budget account</option>
            {accounts
              .filter((a) => !a.archived)
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
          </select>
        </label>
      )}
      {moves && (
        <p className="-mt-2 text-xs text-[#6e6e73] dark:text-zinc-400">
          Recorded in that account as money moved, not as {kind === "deposit" ? "spending" : "income"}.
        </p>
      )}
      <label className={label}>
        Note
        <input className={input} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional" />
      </label>
      <div className="flex gap-2">
        <button type="submit" className={primary} disabled={pending}>
          Save
        </button>
        <button type="button" className={secondary} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function Tile({ title, value, detail, tone }: { title: string; value: string; detail?: string; tone?: string }) {
  return (
    <div className="rounded-2xl bg-stone-50 px-4 py-3 dark:bg-zinc-800/60">
      <p className="text-xs text-[#6e6e73] dark:text-zinc-400">{title}</p>
      <p className={`text-lg font-semibold tabular-nums ${tone ?? "text-stone-800 dark:text-zinc-100"}`}>{value}</p>
      {detail && <p className="text-xs text-[#6e6e73] dark:text-zinc-400">{detail}</p>}
    </div>
  );
}

const toneOf = (gain: string) => (Number(gain) > 0 ? incomeText : Number(gain) < 0 ? lossText : undefined);

type Panel = { mode: "new" } | { mode: "edit" } | { mode: "entry"; kind: InvestmentEntryKind } | null;

export function InvestmentsModule({ ledger }: { ledger: Ledger }) {
  const [portfolio, setPortfolio] = useState<Portfolio | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [current, setCurrent] = useState<InvestmentDetail | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [error, setError] = useState<string | null>(null);
  const today = isoDay(new Date());

  const loadAll = useCallback(() => Promise.all([budgetApi.investments(ledger.id), budgetApi.accounts(ledger.id)]), [ledger.id]);

  useEffect(() => {
    let live = true;
    loadAll()
      .then(([p, accs]) => {
        if (!live) return;
        setPortfolio(p);
        setAccounts(accs);
        setSelected((s) => s ?? p.investments[0]?.id ?? null);
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [loadAll]);

  useEffect(() => {
    if (!selected) return;
    let live = true;
    budgetApi
      .investment(selected)
      .then((d) => live && setCurrent(d))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [selected]);

  async function changed(detail: InvestmentDetail | null) {
    setPanel(null);
    setCurrent(detail);
    const [p, accs] = await loadAll();
    setPortfolio(p);
    setAccounts(accs);
    setSelected(detail?.id ?? p.investments[0]?.id ?? null);
  }

  async function act(action: () => Promise<InvestmentDetail>) {
    setError(null);
    try {
      await changed(await action());
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const shown = current && current.id === selected ? current : null;
  const accountName = (id: string | null) => accounts.find((a) => a.id === id)?.name;

  function panelBody() {
    if (!panel) return null;
    if (panel.mode === "new" || (panel.mode === "edit" && shown)) {
      const editing = panel.mode === "edit" ? shown! : undefined;
      return (
        <InvestmentForm
          item={editing}
          onCancel={() => setPanel(null)}
          onSave={async (input) =>
            changed(await (editing ? budgetApi.updateInvestment(editing.id, input) : budgetApi.createInvestment(ledger.id, input)))
          }
          onDelete={
            editing
              ? async () => {
                  await budgetApi.deleteInvestment(editing.id);
                  setSelected(null);
                  await changed(null);
                }
              : undefined
          }
        />
      );
    }
    if (panel.mode !== "entry" || !shown) return null;
    return (
      <EntryForm
        first={panel.kind}
        accounts={accounts}
        today={today}
        onCancel={() => setPanel(null)}
        onSave={async (input) => changed(await budgetApi.addEntry(shown.id, input))}
      />
    );
  }

  const panelTitle = panel?.mode === "new" ? "New investment" : panel?.mode === "edit" ? "Edit investment" : "New entry";

  return (
    <div className="flex flex-col gap-4 md:flex-row md:items-start">
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        {error && <p className={errorBox}>{error}</p>}
        <section aria-label="Investments" className={`${card} flex flex-col gap-4 p-5`}>
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-[17px] font-semibold text-stone-900 dark:text-zinc-100">Investments</h2>
            <button type="button" className={primary} onClick={() => setPanel({ mode: "new" })}>
              Add investment
            </button>
          </div>
          {portfolio === null && !error && <p className="text-sm text-[#6e6e73]">Loading…</p>}
          {portfolio?.investments.length === 0 && (
            <p className="text-sm text-[#6e6e73] dark:text-zinc-400">
              No investments yet. Add an IKE, a brokerage account or a deposit, record what you put in and enter its value now and
              then: you&apos;ll see the gain, the yearly return and how it grows. It counts towards your net worth on the Overview.
            </p>
          )}
          {portfolio && portfolio.investments.length > 0 && (
            <>
              <div className="grid grid-cols-3 gap-3">
                <Tile title="Worth now" value={formatMoney(portfolio.value, ledger.currency)} />
                <Tile title="Put in" value={formatMoney(portfolio.invested, ledger.currency)} />
                <Tile
                  title="Gain"
                  value={formatMoney(portfolio.gain, ledger.currency, { sign: true })}
                  detail={Number(portfolio.invested) > 0 ? formatPercent(Number(portfolio.gain) / Number(portfolio.invested)) : undefined}
                  tone={toneOf(portfolio.gain)}
                />
              </div>
              <ul className="flex flex-col gap-1">
                {portfolio.investments.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      aria-pressed={item.id === selected}
                      onClick={() => setSelected(item.id)}
                      className={`flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left ${
                        item.id === selected ? "bg-[#ff7a6b]/8 ring-1 ring-[#ff7a6b]/40" : "hover:bg-stone-50 dark:hover:bg-zinc-800/60"
                      } ${item.archived ? "opacity-60" : ""}`}
                    >
                      <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[#56a8f5]/15">
                        {KINDS[item.kind].icon}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-stone-800 dark:text-zinc-100">{item.name}</span>
                        <span className="block truncate text-xs text-[#6e6e73] dark:text-zinc-400">
                          {KINDS[item.kind].label}
                          {item.archived ? " · closed" : needsValue(item, today) ? " · update its value" : ""}
                        </span>
                      </span>
                      <span className="text-right">
                        <span className="block text-sm font-semibold text-stone-800 tabular-nums dark:text-zinc-100">
                          {formatMoney(item.value, ledger.currency)}
                        </span>
                        <span className={`block text-xs tabular-nums ${toneOf(item.gain) ?? "text-[#6e6e73] dark:text-zinc-400"}`}>
                          {formatMoney(item.gain, ledger.currency, { sign: true })}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              <ValueChart points={portfolio.history} currency={ledger.currency} label="All investments" />
            </>
          )}
        </section>

        {shown && (
          <section aria-label={`${shown.name} details`} className={`${card} flex flex-col gap-4 p-5`}>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="mr-auto text-[17px] font-semibold text-stone-900 dark:text-zinc-100">{shown.name}</h2>
              <button type="button" className={secondary} onClick={() => setPanel({ mode: "entry", kind: "value" })}>
                Update value…
              </button>
              <button type="button" className={secondary} onClick={() => setPanel({ mode: "entry", kind: "deposit" })}>
                Add entry…
              </button>
              <button type="button" className={textButton} onClick={() => setPanel({ mode: "edit" })}>
                Edit
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
              <Tile
                title="Worth now"
                value={formatMoney(shown.value, ledger.currency)}
                detail={shown.last_valued ? `valued ${DAY.format(new Date(`${shown.last_valued}T12:00:00`))}` : "no value entered yet"}
              />
              <Tile title="Put in" value={formatMoney(shown.invested, ledger.currency)} detail="deposits − withdrawals" />
              <Tile
                title="Gain"
                value={formatMoney(shown.gain, ledger.currency, { sign: true })}
                detail={formatPercent(shown.return_rate)}
                tone={toneOf(shown.gain)}
              />
              <Tile title="Yearly return" value={formatPercent(shown.xirr)} detail={shown.xirr === null ? "after a month of history" : "money-weighted (XIRR)"} />
              <Tile title="Dividends & interest" value={formatMoney(shown.income, ledger.currency)} />
              <Tile title="Fees" value={formatMoney(shown.fees, ledger.currency)} />
            </div>
            <ValueChart points={shown.history} currency={ledger.currency} label={shown.name} />
            <div>
              <h3 className="mb-1 text-sm font-semibold text-stone-700 dark:text-zinc-200">Entries</h3>
              {shown.entries.length === 0 ? (
                <p className="text-sm text-[#6e6e73] dark:text-zinc-400">Nothing yet: add a deposit, then update its value now and then.</p>
              ) : (
                <ul aria-label="Entries" className="flex flex-col divide-y divide-stone-100 dark:divide-zinc-800">
                  {shown.entries.map((e) => (
                    <li key={e.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                      <span className="w-28 shrink-0 text-[#6e6e73] dark:text-zinc-400">{DAY.format(new Date(`${e.date}T12:00:00`))}</span>
                      <span className="min-w-0 flex-1 text-stone-700 dark:text-zinc-200">
                        {ENTRY_KINDS[e.kind]}
                        {e.account_id && accountName(e.account_id)
                          ? ` · ${e.kind === "deposit" ? "from" : "into"} ${accountName(e.account_id)}`
                          : ""}
                        {e.note ? ` · ${e.note}` : ""}
                      </span>
                      <span className="font-medium text-stone-800 tabular-nums dark:text-zinc-100">
                        {e.kind === "value" ? "= " : e.kind === "withdrawal" || e.kind === "fee" ? "− " : "+ "}
                        {formatMoney(e.amount, ledger.currency)}
                      </span>
                      <button type="button" className={textButton} onClick={() => act(() => budgetApi.deleteEntry(e.id))}>
                        Remove
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        )}
      </div>

      {panel && (
        <aside key={`${panel.mode}-${selected}`} aria-label={panelTitle} className={`${card} w-full self-start p-5 md:w-96`}>
          <p className="mb-3 text-xs font-medium tracking-wide text-[#6e6e73] uppercase">{panelTitle}</p>
          {panelBody()}
        </aside>
      )}
    </div>
  );
}
