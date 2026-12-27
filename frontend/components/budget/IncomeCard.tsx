"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { budgetApi } from "@/lib/budget/api";
import { formatMoney, fromCents, toCents } from "@/lib/budget/money";
import { monthName, monthRange } from "@/lib/budget/years";
import type {
  AbsenceKind,
  Account,
  Category,
  IncomeItem,
  IncomeItemInput,
  IncomeItemKind,
  IncomePlan,
  IncomeSettings,
  Ledger,
  LeaveInput,
} from "@/lib/budget/types";
import { IncomeChart } from "./IncomeChart";
import { card, errorBox, input, label, primary, secondary, textButton } from "./ui";

// The form input without its full width (for the compact days-off row).
const inline = input.replace("w-full ", "");

const KIND_LABEL: Record<IncomeItemKind, string> = { salary: "Salary", bonus: "Bonus", net: "Other income (net)" };
const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);

type Draft = IncomeItemInput & { id?: string; replaces?: IncomeItem };

function draftFor(kind: IncomeItemKind): Draft {
  return { kind, label: "", amount: "", from_month: 1, to_month: 12, months: kind === "bonus" ? [12] : [], creative_pct: "0", employer: "" };
}

function describe(item: IncomeItem, currency: string): string {
  const amount = formatMoney(String(item.amount), currency);
  const when = item.kind === "bonus" ? (item.months.length ? item.months.map(monthName).join(", ") : monthName(item.from_month)) : monthRange(item.from_month, item.to_month);
  const what = item.kind === "salary" ? `${amount} gross a month` : item.kind === "bonus" ? `${amount} gross` : `${amount} net a month`;
  const extras = [Number(item.creative_pct) > 0 ? `${Number(item.creative_pct)}% creative` : "", item.employer ? item.employer : ""].filter(Boolean);
  return [what, when, ...extras].join(" · ");
}

function ItemForm({ draft, currency, onSave, onCancel }: { draft: Draft; currency: string; onSave: (d: Draft) => Promise<void>; onCancel: () => void }) {
  const [d, setD] = useState<Draft>(draft);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<Draft>) => setD((old) => ({ ...old, ...patch }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const cents = toCents(d.amount);
    if (cents === null || cents <= 0) return setError("Enter an amount");
    if (d.kind === "bonus" && d.months.length === 0) return setError("Pick the months it is paid");
    setSaving(true);
    setError(null);
    try {
      await onSave({ ...d, amount: fromCents(cents) });
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} aria-label={`${KIND_LABEL[d.kind]} form`} className="flex flex-col gap-3 rounded-2xl bg-stone-50 p-4 dark:bg-zinc-800/50">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={label}>
          {d.kind === "net" ? `Net a month (${currency})` : d.kind === "bonus" ? `Gross (${currency})` : `Gross a month (${currency})`}
          <input className={input} inputMode="decimal" value={d.amount} onChange={(e) => set({ amount: e.target.value })} autoFocus />
        </label>
        <label className={label}>
          Name
          <input className={input} value={d.label} placeholder={KIND_LABEL[d.kind]} onChange={(e) => set({ label: e.target.value })} />
        </label>
      </div>
      {d.kind === "bonus" ? (
        <fieldset className="flex flex-col gap-1">
          <legend className="text-xs font-medium text-stone-600 dark:text-zinc-400">Paid in</legend>
          <div className="flex flex-wrap gap-1">
            {MONTHS.map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={d.months.includes(m)}
                onClick={() => set({ months: d.months.includes(m) ? d.months.filter((x) => x !== m) : [...d.months, m].sort((a, b) => a - b) })}
                className="rounded-full border border-stone-200 px-2.5 py-0.5 text-xs text-stone-600 aria-pressed:border-[#ff7a6b] aria-pressed:bg-[#ff7a6b] aria-pressed:text-white dark:border-zinc-700 dark:text-zinc-300"
              >
                {monthName(m)}
              </button>
            ))}
          </div>
        </fieldset>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          {!d.replaces && (
          <label className={label}>
            From
            <select className={input} value={d.from_month} onChange={(e) => set({ from_month: Number(e.target.value) })}>
              {MONTHS.map((m) => (
                <option key={m} value={m}>{monthName(m)}</option>
              ))}
            </select>
          </label>
          )}
          <label className={label}>
            To
            <select className={input} value={d.to_month} onChange={(e) => set({ to_month: Number(e.target.value) })}>
              {MONTHS.map((m) => (
                <option key={m} value={m}>{monthName(m)}</option>
              ))}
            </select>
          </label>
        </div>
      )}
      {d.replaces && (
        <label className={label}>
          Changes from
          <select className={input} value={d.from_month} onChange={(e) => set({ from_month: Number(e.target.value) })}>
            {MONTHS.filter((m) => m > d.replaces!.from_month && m <= d.replaces!.to_month).map((m) => (
              <option key={m} value={m}>{monthName(m)}</option>
            ))}
          </select>
        </label>
      )}
      {d.kind !== "net" && (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={label}>
            Creative work, autorskie koszty (%)
            <input className={input} inputMode="decimal" value={d.creative_pct} onChange={(e) => set({ creative_pct: e.target.value })} />
          </label>
          <label className={label}>
            Employer (a new job starts the tax bracket again)
            <input className={input} value={d.employer} onChange={(e) => set({ employer: e.target.value })} />
          </label>
        </div>
      )}
      {error && <p className={errorBox}>{error}</p>}
      <div className="flex gap-2">
        <button type="submit" className={primary} disabled={saving}>
          {saving ? "Saving…" : "Save"}
        </button>
        <button type="button" className={secondary} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function ContributionInput({ ledger, percent, onSave }: { ledger: Ledger; percent: string | null; onSave: (p: string | null) => Promise<void> }) {
  const shown = percent === null ? "" : String(Number(percent));
  const [value, setValue] = useState(shown);
  const last = useRef(shown);
  async function commit() {
    const text = value.trim().replace(",", ".");
    if (text === last.current) return;
    if (text !== "" && (Number.isNaN(Number(text)) || Number(text) < 0 || Number(text) > 100)) return setValue(last.current);
    last.current = text;
    await onSave(text === "" ? null : text);
  }
  return (
    <input
      aria-label={`Percent of my pay to ${ledger.name}`}
      inputMode="decimal"
      placeholder="0"
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      className="w-16 rounded-lg border border-transparent bg-stone-50 px-2 py-1 text-right text-sm tabular-nums outline-none hover:border-stone-200 focus:border-[#ff7a6b] dark:bg-zinc-800/60"
    />
  );
}

const LEAVE_DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const leaveDates = (d: LeaveInput) =>
  [...new Set([d.start_date, d.end_date])].map((day) => LEAVE_DAY.format(new Date(`${day}T12:00:00`))).join(" – ");

/** Adds sick or unpaid leave by dates. */
function LeaveForm({ year, onAdd }: { year: number; onAdd: (leave: LeaveInput) => Promise<void> }) {
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [kind, setKind] = useState<AbsenceKind>("sick");
  const [problem, setProblem] = useState<string | null>(null);

  async function add() {
    const last = end || start;
    if (!start) return setProblem("Choose the first day.");
    if (last < start) return setProblem("The last day can't be before the first one.");
    setProblem(null);
    try {
      await onAdd({ start_date: start, end_date: last, kind });
      setStart("");
      setEnd("");
    } catch {
      // The card shows the error; keep the dates for another try.
    }
  }

  return (
    <>
      <select aria-label="Kind of days" className={`${inline} w-36`} value={kind} onChange={(e) => setKind(e.target.value as AbsenceKind)}>
        <option value="sick">Sick (80%)</option>
        <option value="unpaid">Unpaid</option>
      </select>
      <input type="date" aria-label="First day" className={`${inline} w-36`} min={`${year}-01-01`} max={`${year}-12-31`} value={start} onChange={(e) => setStart(e.target.value)} />
      <input type="date" aria-label="Last day" className={`${inline} w-36`} min={start || `${year}-01-01`} value={end} onChange={(e) => setEnd(e.target.value)} />
      <button type="button" className={secondary} onClick={add}>
        Add days
      </button>
      {problem && <p role="alert" className="w-full text-xs text-red-600">{problem}</p>}
    </>
  );
}

/** My income for the year (private: only I see it), the spendable average, frozen pay and contributions. */
export function IncomeCard({
  year,
  ledger,
  shared,
  onChanged,
}: {
  year: number;
  ledger: Ledger;
  shared: Ledger[];
  onChanged: () => void;
}) {
  const cur = ledger.currency;
  const [plan, setPlan] = useState<IncomePlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [showTable, setShowTable] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [categories, setCategories] = useState<Category[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const latest = useRef(0);

  const load = useCallback(() => {
    const id = ++latest.current;
    return budgetApi.incomePlan(year).then((p) => {
      if (id !== latest.current) return;
      setPlan(p);
      setError(null);
    });
  }, [year]);

  useEffect(() => {
    let current = true;
    load().catch((e: Error) => current && setError(e.message));
    return () => {
      current = false;
    };
  }, [load]);

  useEffect(() => {
    if (!showSettings) return;
    let current = true;
    Promise.all([budgetApi.categories(ledger.id), budgetApi.accounts(ledger.id)])
      .then(([c, a]) => {
        if (!current) return;
        setCategories(c.filter((x) => x.kind === "income" && !x.archived));
        setAccounts(a.filter((x) => !x.archived));
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [showSettings, ledger.id]);

  async function act(call: () => Promise<IncomePlan>) {
    setError(null);
    try {
      const id = ++latest.current;
      const fresh = await call();
      if (id === latest.current) setPlan(fresh);
      onChanged();
    } catch (e) {
      setError((e as Error).message);
      throw e;
    }
  }

  async function saveDraft(d: Draft) {
    const { id, replaces, ...body } = d;
    const clean = { ...body, months: d.kind === "bonus" ? d.months : [] };
    if (replaces) {
      // A raise or a new job: the old pay ends the month before.
      await act(() => budgetApi.updateIncome(replaces.id, { ...stripId(replaces), to_month: d.from_month - 1 }));
      await act(() => budgetApi.addIncome(year, { ...clean, to_month: Math.max(clean.to_month, d.from_month) }));
    } else if (id) {
      await act(() => budgetApi.updateIncome(id, clean));
    } else {
      await act(() => budgetApi.addIncome(year, clean));
    }
    setDraft(null);
  }

  function saveSettings(patch: Partial<IncomeSettings>) {
    if (!plan) return;
    act(() => budgetApi.saveIncomeSettings(year, { ...plan.settings, ...patch })).catch(() => {});
  }

  if (!plan) {
    return (
      <section aria-label="My income" className={`${card} p-5`}>
        {error ? <p className={errorBox}>{error}</p> : <p className="text-sm text-[#6e6e73]">Loading your income…</p>}
      </section>
    );
  }

  const settlement = toCents(plan.settlement) ?? 0;
  const frozenNow = plan.buffer?.planned ?? plan.months.filter((m) => m.actual !== null).at(-1)?.buffer ?? "0.00";
  const peak = plan.months.reduce((a, m) => ((toCents(m.buffer) ?? 0) > (toCents(a.buffer) ?? 0) ? m : a), plan.months[0]);
  const percentFor = (l: Ledger) => plan.contributions.find((c) => c.ledger_id === l.id)?.percent ?? null;

  return (
    <section aria-label="My income" className={`${card} flex flex-col gap-4 p-5`}>
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="text-[17px] font-semibold text-stone-900 dark:text-zinc-100">My income in {year}</h2>
          <p className="text-xs text-[#6e6e73] dark:text-zinc-400">
            Only you see this. Umowa o pracę, {plan.params_year} tax rules{plan.params_year !== year ? ` (${year}'s aren't known yet)` : ""}.
          </p>
        </div>
        {!plan.exists && year > 2000 && (
          <button type="button" className={textButton} onClick={() => act(() => budgetApi.copyIncome(year, year - 1)).catch(() => {})}>
            Copy {year - 1}&apos;s income
          </button>
        )}
      </header>

      {plan.items.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <p className="text-xs font-medium text-[#6e6e73] dark:text-zinc-400">Spendable a month</p>
            <p className="text-2xl font-semibold text-stone-800 tabular-nums dark:text-zinc-100">{formatMoney(plan.average, cur)}</p>
            <p className="text-xs text-[#6e6e73] dark:text-zinc-400">
              {formatMoney(plan.net, cur)} net in the year, {formatMoney(plan.gross, cur)} gross
            </p>
          </div>
          <div>
            <p className="text-xs font-medium text-[#6e6e73] dark:text-zinc-400">Frozen for later months</p>
            <p className="text-2xl font-semibold text-stone-800 tabular-nums dark:text-zinc-100">{formatMoney(frozenNow, cur)}</p>
            <p className="text-xs text-[#6e6e73] dark:text-zinc-400">
              {toCents(peak.buffer)! > 0 ? `Peaks at ${formatMoney(peak.buffer, cur)} after ${monthName(peak.month)}, back to 0 in December` : "Pay is even through the year"}
            </p>
          </div>
          <div>
            <p className="text-xs font-medium text-[#6e6e73] dark:text-zinc-400">After the year</p>
            <p className="text-2xl font-semibold text-stone-800 tabular-nums dark:text-zinc-100">
              {Math.abs(settlement) < 2000 ? "—" : formatMoney(fromCents(Math.abs(settlement)), cur)}
            </p>
            <p className="text-xs text-[#6e6e73] dark:text-zinc-400">
              {Math.abs(settlement) < 2000 ? "No tax to pay or get back" : settlement > 0 ? "Tax to pay in spring" : "Tax refund in spring"}
            </p>
          </div>
        </div>
      )}

      {plan.short_from !== null && (
        <p className={errorBox}>
          The money comes late in the year: from {monthName(plan.short_from)} spending the average needs up to{" "}
          {formatMoney(plan.lowest_buffer.replace("-", ""), cur)} you won&apos;t have yet. Keep savings ready or plan less.
        </p>
      )}
      {plan.buffer && (
        <p className="text-sm text-stone-600 dark:text-zinc-300">
          {plan.buffer.name} holds {formatMoney(plan.buffer.balance, cur)}
          {(() => {
            const gap = (toCents(plan.buffer.planned) ?? 0) - (toCents(plan.buffer.balance) ?? 0);
            if (Math.abs(gap) < 100) return " — just right.";
            return gap > 0 ? ` — move ${formatMoney(fromCents(gap), cur)} there.` : ` — ${formatMoney(fromCents(-gap), cur)} more than needed.`;
          })()}
        </p>
      )}

      <ul className="flex flex-col gap-2" aria-label="Income">
        {plan.items.map((item) =>
          draft?.id === item.id ? (
            <li key={item.id}>
              <ItemForm draft={draft} currency={cur} onSave={saveDraft} onCancel={() => setDraft(null)} />
            </li>
          ) : (
            <li key={item.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl bg-stone-50 px-4 py-2 dark:bg-zinc-800/50">
              <span className="text-sm font-medium text-stone-800 dark:text-zinc-100">{item.label || KIND_LABEL[item.kind]}</span>
              <span className="flex-1 text-xs text-[#6e6e73] dark:text-zinc-400">{describe(item, cur)}</span>
              <button type="button" className={textButton} onClick={() => setDraft({ ...stripId(item), amount: String(item.amount), creative_pct: String(item.creative_pct), id: item.id })}>
                Edit
              </button>
              {item.kind === "salary" && item.from_month < item.to_month && (
                <button
                  type="button"
                  className={textButton}
                  onClick={() => setDraft({ ...draftFor("salary"), employer: item.employer, creative_pct: String(item.creative_pct), from_month: Math.min(item.from_month + 1, 12), to_month: item.to_month, replaces: item })}
                >
                  Change from…
                </button>
              )}
              <button type="button" className={textButton} onClick={() => act(() => budgetApi.deleteIncome(item.id)).catch(() => {})}>
                Remove
              </button>
            </li>
          ),
        )}
      </ul>
      {draft && !draft.id && <ItemForm key={draft.kind + (draft.replaces?.id ?? "")} draft={draft} currency={cur} onSave={saveDraft} onCancel={() => setDraft(null)} />}
      {!draft && (
        <div className="flex flex-wrap gap-2">
          {(["salary", "bonus", "net"] as const).map((kind) => (
            <button key={kind} type="button" className={secondary} onClick={() => setDraft(draftFor(kind))}>
              + {KIND_LABEL[kind]}
            </button>
          ))}
        </div>
      )}

      {plan.items.some((i) => i.kind === "salary") && (
        <div className="flex flex-wrap items-end gap-2" aria-label="Days off">
          <span className="w-full text-xs font-medium text-stone-600 dark:text-zinc-400">Sick or unpaid days (less pay those months; also in your calendar)</span>
          {plan.absences.map((a) => (
            <span key={`${a.month}-${a.kind}`} className="flex items-center gap-1 rounded-full bg-[#f2c14e]/20 px-2.5 py-0.5 text-xs text-stone-700 dark:text-zinc-200">
              {monthName(a.month)} · {a.days} {a.kind === "sick" ? "sick" : "unpaid"} {a.days === 1 ? "day" : "days"}
              <button type="button" aria-label={`Remove ${monthName(a.month)} ${a.kind} days`} className="ml-1 text-[#6e6e73]" onClick={() => act(() => budgetApi.setAbsence(year, { ...a, days: 0 })).catch(() => {})}>
                ×
              </button>
            </span>
          ))}
          {plan.days_off.map((d) => (
            <span key={d.id} className="flex items-center gap-1 rounded-full bg-[#f2c14e]/20 px-2.5 py-0.5 text-xs text-stone-700 dark:text-zinc-200">
              {leaveDates(d)} · {d.kind}
              <button type="button" aria-label={`Remove ${d.kind} leave ${leaveDates(d)}`} className="ml-1 text-[#6e6e73]" onClick={() => act(() => budgetApi.deleteLeave(year, d.id)).catch(() => {})}>
                ×
              </button>
            </span>
          ))}
          <LeaveForm year={year} onAdd={(leave) => act(() => budgetApi.addLeave(year, leave))} />
        </div>
      )}

      {shared.length > 0 && plan.items.length > 0 && (
        <div className="flex flex-col gap-2 rounded-2xl bg-stone-50 p-4 dark:bg-zinc-800/50" aria-label="To the household">
          {shared.map((l) => {
            const given = plan.contributions.find((c) => c.ledger_id === l.id);
            return (
              <p key={l.id} className="flex flex-wrap items-center gap-2 text-sm text-stone-700 dark:text-zinc-200">
                To 👥 {l.name}:
                <ContributionInput ledger={l} percent={percentFor(l)} onSave={(p) => act(() => budgetApi.setContribution(l.id, year, p))} />% of my average
                {given && <strong className="tabular-nums">= {formatMoney(given.monthly, cur)} a month</strong>}
              </p>
            );
          })}
          <p className="text-xs text-[#6e6e73] dark:text-zinc-400">
            The household sees only this amount. Left for you: <strong>{formatMoney(plan.spendable, cur)}</strong> a month.
          </p>
        </div>
      )}

      {plan.items.length > 0 && (
        <>
          <IncomeChart months={plan.months} average={plan.average} currency={cur} />
          <div className="flex gap-3">
            <button type="button" className={textButton} onClick={() => setShowTable((v) => !v)}>
              {showTable ? "Hide months" : "Show months"}
            </button>
            <button type="button" className={textButton} onClick={() => setShowSettings((v) => !v)}>
              {showSettings ? "Hide settings" : "Tax settings"}
            </button>
          </div>
        </>
      )}
      {showTable && (
        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs tabular-nums text-stone-700 dark:text-zinc-300">
            <thead className="text-[#6e6e73] dark:text-zinc-400">
              <tr>
                {["Month", "Gross", "ZUS", "Health", "PIT", "PPK", "Net", "Frozen ±", "Buffer"].map((h) => (
                  <th key={h} scope="col" className="px-2 py-1 font-medium first:text-left">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {plan.months.map((m) => (
                <tr key={m.month} className="border-t border-stone-100 dark:border-zinc-800">
                  <th scope="row" className="px-2 py-1 text-left font-medium">{monthName(m.month)}</th>
                  <td className="px-2 py-1">{formatMoney(fromCents((toCents(m.gross) ?? 0) + (toCents(m.sick_pay) ?? 0)), cur)}</td>
                  <td className="px-2 py-1">{formatMoney(m.social, cur)}</td>
                  <td className="px-2 py-1">{formatMoney(m.health, cur)}</td>
                  <td className="px-2 py-1">{formatMoney(m.pit, cur)}</td>
                  <td className="px-2 py-1">{formatMoney(m.ppk_employee, cur)}</td>
                  <td className="px-2 py-1 font-semibold">
                    {formatMoney(m.expected, cur)}
                    {m.actual !== null && <span className="ml-1 font-normal text-[#6e6e73]" title={`Forecast ${formatMoney(m.net, cur)}`}>✓</span>}
                  </td>
                  <td className="px-2 py-1">{formatMoney(m.to_buffer, cur, { sign: true })}</td>
                  <td className="px-2 py-1">{formatMoney(m.buffer, cur)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-1 text-xs text-[#6e6e73] dark:text-zinc-400">✓ = pay that arrived (from your income categories); the rest is the forecast.</p>
        </div>
      )}
      {showSettings && (
        <div className="flex flex-col gap-3 rounded-2xl bg-stone-50 p-4 text-sm dark:bg-zinc-800/50" aria-label="Tax settings">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={plan.settings.pit2} onChange={(e) => saveSettings({ pit2: e.target.checked })} />
            PIT-2 filed (300 zł less tax a month)
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={plan.settings.kup_raised} onChange={(e) => saveSettings({ kup_raised: e.target.checked })} />
            Raised costs (I commute from another town: 300 zł)
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={plan.settings.ppk} onChange={(e) => saveSettings({ ppk: e.target.checked })} />
            PPK ({Number(plan.settings.ppk_employee_pct)}% mine, {Number(plan.settings.ppk_employer_pct)}% employer&apos;s)
          </label>
          {categories.length > 0 && (
            <fieldset className="flex flex-wrap gap-2">
              <legend className="mb-1 text-xs font-medium text-stone-600 dark:text-zinc-400">My pay arrives as (actual pay replaces the forecast)</legend>
              {categories.map((c) => {
                const on = plan.settings.income_category_ids.includes(c.id);
                return (
                  <label key={c.id} className="flex items-center gap-1 text-xs">
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={() =>
                        saveSettings({ income_category_ids: on ? plan.settings.income_category_ids.filter((x) => x !== c.id) : [...plan.settings.income_category_ids, c.id] })
                      }
                    />
                    {c.name}
                  </label>
                );
              })}
            </fieldset>
          )}
          <label className={label}>
            Frozen money is kept in
            <select
              className={`${inline} w-64`}
              value={plan.settings.buffer_account_id ?? ""}
              onChange={(e) => saveSettings({ buffer_account_id: e.target.value || null })}
            >
              <option value="">No particular account</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          </label>
        </div>
      )}
      {error && <p className={errorBox}>{error}</p>}
    </section>
  );
}

function stripId(item: IncomeItem): IncomeItemInput {
  const { id: _id, ...rest } = item;
  void _id;
  return { ...rest, amount: String(rest.amount), creative_pct: String(rest.creative_pct) };
}
