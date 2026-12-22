"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { budgetApi } from "@/lib/budget/api";
import { formatMoney, fromCents, toCents } from "@/lib/budget/money";
import { defaultPlanYear, monthName } from "@/lib/budget/years";
import type { BudgetSide, Ledger, PlanSuggestion, YearLine, YearPlan } from "@/lib/budget/types";
import { isoDay } from "@/lib/dates";
import { IncomeCard } from "./IncomeCard";
import { PlanBar } from "./PlanBar";
import { card, errorBox, incomeText, secondary, textButton } from "./ui";

const arrow = "flex size-8 items-center justify-center rounded-full text-stone-600 hover:bg-stone-100 dark:text-zinc-300 dark:hover:bg-zinc-800";

function MonthlyInput({ line, currency, onSave }: { line: YearLine; currency: string; onSave: (amount: string | null) => Promise<void> }) {
  const shown = line.monthly === null ? "" : line.monthly.replace(".", ",").replace(/,00$/, "");
  const [value, setValue] = useState(shown);
  const [invalid, setInvalid] = useState(false);
  const last = useRef(shown);

  async function commit() {
    if (value.trim() === last.current) return;
    if (value.trim() === "") {
      last.current = "";
      return onSave(null);
    }
    const cents = toCents(value);
    if (cents === null || cents < 0) return setInvalid(true);
    setInvalid(false);
    last.current = value.trim();
    await onSave(fromCents(cents));
  }

  return (
    <input
      aria-label={`Plan a month for ${line.name} (${currency})`}
      inputMode="decimal"
      placeholder="—"
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      className={`w-24 rounded-lg border bg-stone-50 px-2 py-1 text-right text-sm tabular-nums outline-none focus:border-[#ff7a6b] dark:bg-zinc-800/60 ${
        invalid ? "border-[#e0475e]" : "border-transparent hover:border-stone-200 dark:hover:border-zinc-700"
      }`}
    />
  );
}

/** "8 000 zł over" (coral) / "1 200 zł to spare" (mint). */
function YtdChip({ line, elapsed, currency }: { line: YearLine; elapsed: number; currency: string }) {
  if (elapsed === 0 || (line.planned === "0.00" && line.ytd_actual === "0.00")) return <span className="text-xs text-stone-400">—</span>;
  const diff = toCents(line.ytd_diff) ?? 0;
  const amount = formatMoney(fromCents(Math.abs(diff)), currency);
  const good = diff >= 0;
  const text = line.kind === "income" ? (good ? `${amount} ahead` : `${amount} short`) : good ? `${amount} to spare` : `${amount} over`;
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
        good ? "bg-[#4cc9a0]/15 text-[#1f7a5c] dark:text-[#7fe0bd]" : "bg-[#ff7a6b]/15 text-[#b4392b] dark:text-[#ffb3a8]"
      }`}
    >
      {text}
    </span>
  );
}

function Lines({
  title,
  lines,
  plan,
  currency,
  onPlan,
}: {
  title: string;
  lines: YearLine[];
  plan: YearPlan;
  currency: string;
  onPlan: (line: YearLine, amount: string | null) => Promise<void>;
}) {
  const [open, setOpen] = useState<Set<string>>(() => new Set(lines.filter((l) => l.parent_id && l.monthly !== null).map((l) => l.parent_id!)));
  const tops = lines.filter((l) => l.parent_id === null);
  const subsOf = (id: string) => lines.filter((l) => l.parent_id === id);
  const income = tops[0]?.kind === "income";
  const elapsed = plan.months_elapsed;
  const row = "grid grid-cols-[1fr_6.5rem] items-center gap-3 sm:grid-cols-[1fr_6.5rem_6.5rem_8.5rem]";

  return (
    <section aria-label={title} className={`${card} p-5`}>
      <header className={`${row} mb-2 text-xs font-medium text-[#6e6e73] dark:text-zinc-400`}>
        <h2 className="text-[17px] font-semibold text-stone-900 dark:text-zinc-100">{title}</h2>
        <span className="text-right">A month</span>
        <span className="hidden text-right sm:block">{income ? "This month" : "Spent this month"}</span>
        <span className="hidden text-right sm:block">{elapsed ? `Year so far (${elapsed === 1 ? "Jan" : `Jan–${monthName(elapsed)}`})` : "Year so far"}</span>
      </header>
      <ul className="flex flex-col gap-3">
        {tops.map((top) => {
          const subs = subsOf(top.category_id);
          const expanded = open.has(top.category_id);
          const withSubs = top.planned !== (top.monthly ?? "0.00") ? top.planned : null;
          return (
            <li key={top.category_id} aria-label={top.name}>
              <div className={row}>
                <span className="flex min-w-0 items-center gap-2">
                  <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ background: top.color }} />
                  <span className="truncate text-sm font-medium text-stone-800 dark:text-zinc-100">{top.name}</span>
                  {subs.length > 0 && (
                    <button
                      type="button"
                      aria-expanded={expanded}
                      className={textButton}
                      onClick={() =>
                        setOpen((s) => {
                          const next = new Set(s);
                          if (next.has(top.category_id)) next.delete(top.category_id);
                          else next.add(top.category_id);
                          return next;
                        })
                      }
                    >
                      {expanded ? "▾" : "▸"} {subs.length} sub
                    </button>
                  )}
                </span>
                <span className="text-right">
                  <MonthlyInput key={top.monthly ?? "none"} line={top} currency={currency} onSave={(a) => onPlan(top, a)} />
                </span>
                <span className="hidden text-right text-sm font-semibold tabular-nums text-stone-800 dark:text-zinc-100 sm:block">
                  {formatMoney(top.month_actual, currency)}
                </span>
                <span className="hidden text-right sm:block">
                  <YtdChip line={top} elapsed={elapsed} currency={currency} />
                </span>
              </div>
              <div className="mt-1.5">
                <PlanBar actual={top.month_actual} planned={top.planned === "0.00" ? null : top.planned} label={`${top.name}: this month of plan`} />
              </div>
              <p className="mt-1 flex flex-wrap justify-between gap-2 text-xs text-[#6e6e73] dark:text-zinc-400">
                <span>
                  {[
                    withSubs && `${formatMoney(withSubs, currency)} a month with subcategories`,
                    elapsed > 0 && `${formatMoney(top.ytd_actual, currency)} of ${formatMoney(top.ytd_planned, currency)} so far`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                <span className="sm:hidden">
                  <YtdChip line={top} elapsed={elapsed} currency={currency} />
                </span>
                {top.upcoming !== "0.00" && <span>{formatMoney(top.upcoming, currency)} in bills due this month</span>}
              </p>
              {expanded && (
                <ul className="mt-2 flex flex-col gap-2 border-l-2 border-stone-100 pl-4 dark:border-zinc-800">
                  {subs.map((sub) => (
                    <li key={sub.category_id} aria-label={sub.name} className={row}>
                      <span className="truncate text-sm text-stone-700 dark:text-zinc-300">{sub.name}</span>
                      <span className="text-right">
                        <MonthlyInput key={sub.monthly ?? "none"} line={sub} currency={currency} onSave={(a) => onPlan(sub, a)} />
                      </span>
                      <span className="hidden text-right text-sm tabular-nums text-stone-700 dark:text-zinc-300 sm:block">
                        {formatMoney(sub.month_actual, currency)}
                      </span>
                      <span className="hidden text-right sm:block">
                        <YtdChip line={sub} elapsed={elapsed} currency={currency} />
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Tile({ title, value, note, tone }: { title: string; value: string; note?: string; tone?: "good" | "bad" }) {
  const color = tone === "bad" ? "text-[#c2412f] dark:text-[#ffb3a8]" : tone === "good" ? incomeText : "text-stone-800 dark:text-zinc-100";
  return (
    <div aria-label={title}>
      <p className="text-xs font-medium text-[#6e6e73] dark:text-zinc-400">{title}</p>
      <p className={`text-2xl font-semibold tabular-nums ${color}`}>{value}</p>
      {note && <p className="text-xs text-[#6e6e73] dark:text-zinc-400">{note}</p>}
    </div>
  );
}

function Totals({ plan, currency }: { plan: YearPlan; currency: string }) {
  const t = plan.totals;
  const savings = toCents(t.savings) ?? 0;
  const source =
    plan.income.source === "income_plan"
      ? "Your spendable average"
      : plan.income.source === "contributions"
        ? `What ${plan.income.people.map((p) => p.name).join(" and ")} put in`
        : "From income categories";
  const e = plan.months_elapsed;
  const spentDiff = (toCents(t.ytd_spending_planned) ?? 0) - (toCents(t.ytd_spending_actual) ?? 0);
  return (
    <section aria-label="Year totals" className={`${card} flex flex-col gap-4 p-5`}>
      <div className="grid gap-4 sm:grid-cols-4">
        <Tile title="Income a month" value={formatMoney(t.income, currency)} note={source} />
        <Tile
          title="Planned spending a month"
          value={formatMoney(t.spending, currency)}
          note={t.household !== "0.00" ? `+ ${formatMoney(t.household, currency)} to the household` : undefined}
        />
        <Tile title="Left to save a month" value={formatMoney(t.savings, currency)} tone={savings < 0 ? "bad" : "good"} note={savings < 0 ? "Planned more than comes in" : `${formatMoney(fromCents(savings * 12), currency)} in the year`} />
        {plan.income.source === "contributions" ? (
          <div aria-label="Who puts in">
            <p className="text-xs font-medium text-[#6e6e73] dark:text-zinc-400">Who puts in</p>
            {plan.income.people.map((p) => (
              <p key={p.user_id} className="text-sm text-stone-700 dark:text-zinc-200">
                <span aria-hidden className="mr-1 inline-block size-2 rounded-full" style={{ background: p.color }} />
                {p.is_me ? "You" : p.name}: {Number(p.percent)}% = <span className="tabular-nums">{formatMoney(p.monthly, currency)}</span>
              </p>
            ))}
          </div>
        ) : (
          plan.income.frozen !== "0.00" && <Tile title="Frozen pay now" value={formatMoney(plan.income.frozen, currency)} note="Not to spend: it tops up later months" />
        )}
      </div>
      {e > 0 && (
        <div className="grid gap-4 border-t border-stone-100 pt-4 sm:grid-cols-3 dark:border-zinc-800" aria-label="Year so far">
          <Tile
            title={`Spent ${e === 1 ? "in January" : `Jan–${monthName(e)}`}`}
            value={formatMoney(t.ytd_spending_actual, currency)}
            note={`of ${formatMoney(t.ytd_spending_planned, currency)} planned · ${formatMoney(fromCents(Math.abs(spentDiff)), currency)} ${spentDiff >= 0 ? "to spare" : "over"}`}
            tone={spentDiff < 0 ? "bad" : undefined}
          />
          <Tile title="Came in" value={formatMoney(t.ytd_income_actual, currency)} note={`of ${formatMoney(t.ytd_income_planned, currency)} planned`} />
          <Tile
            title="Saved"
            value={formatMoney(t.ytd_savings_actual, currency)}
            note={`of ${formatMoney(t.ytd_savings_planned, currency)} planned${plan.income.frozen !== "0.00" ? ", frozen pay not counted" : ""}`}
            tone={(toCents(t.ytd_savings_actual) ?? 0) < 0 ? "bad" : undefined}
          />
        </div>
      )}
    </section>
  );
}

function BothBudgets({ year, currency }: { year: number; currency: string }) {
  const [sides, setSides] = useState<BudgetSide[] | null>(null);
  useEffect(() => {
    let current = true;
    budgetApi
      .bothBudgets(year)
      .then((s) => current && setSides(s))
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [year]);
  if (!sides || sides.length < 2) return null;
  return (
    <section aria-label="Both budgets" className={`${card} p-5`}>
      <h2 className="mb-3 text-[17px] font-semibold text-stone-900 dark:text-zinc-100">Both budgets</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        {sides.map((s) => (
          <div key={s.ledger_id} className="flex flex-col gap-1 rounded-2xl bg-stone-50 p-4 dark:bg-zinc-800/50" aria-label={s.name}>
            <p className="font-medium text-stone-800 dark:text-zinc-100">
              {s.shared ? "👥 " : ""}
              {s.name}
            </p>
            <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-0.5 text-sm text-stone-600 dark:text-zinc-300">
              <dt>Income a month</dt>
              <dd className="text-right tabular-nums">{formatMoney(s.totals.income, currency)}</dd>
              <dt>Spending a month</dt>
              <dd className="text-right tabular-nums">{formatMoney(fromCents((toCents(s.totals.spending) ?? 0) + (toCents(s.totals.household) ?? 0)), currency)}</dd>
              <dt>Saving a month</dt>
              <dd className="text-right font-semibold tabular-nums">{formatMoney(s.totals.savings, currency)}</dd>
              <dt>Spent this year</dt>
              <dd className="text-right tabular-nums">{formatMoney(s.totals.ytd_spending_actual, currency)}</dd>
              <dt>Saved this year</dt>
              <dd className="text-right tabular-nums">{formatMoney(s.totals.ytd_savings_actual, currency)}</dd>
              <dt className="mt-2 border-t border-stone-200 pt-2 dark:border-zinc-700">On savings accounts</dt>
              <dd className="mt-2 border-t border-stone-200 pt-2 text-right font-semibold tabular-nums dark:border-zinc-700">{formatMoney(s.savings_balance, currency)}</dd>
              <dt>On other accounts</dt>
              <dd className="text-right tabular-nums">{formatMoney(s.other_balance, currency)}</dd>
            </dl>
          </div>
        ))}
      </div>
    </section>
  );
}

// Budget → Year plan: income, average monthly plans per category, and how the year is going.
export function YearPlanModule({ ledger, ledgers }: { ledger: Ledger; ledgers: Ledger[] }) {
  const [year, setYear] = useState(() => defaultPlanYear(isoDay(new Date())));
  const [plan, setPlan] = useState<YearPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [suggested, setSuggested] = useState<PlanSuggestion[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [bothKey, setBothKey] = useState(0);
  const latestLoad = useRef(0);
  const cur = ledger.currency;

  const load = useCallback(() => {
    const id = ++latestLoad.current;
    return budgetApi.year(ledger.id, year).then((p) => {
      if (id !== latestLoad.current) return;
      setPlan(p);
      setError(null);
    });
  }, [ledger.id, year]);

  useEffect(() => {
    let current = true;
    load().catch((e: Error) => current && setError(e.message));
    return () => {
      current = false;
    };
  }, [load, attempt]);

  async function apply(call: () => Promise<YearPlan>) {
    setError(null);
    try {
      const id = ++latestLoad.current;
      const fresh = await call();
      if (id === latestLoad.current) setPlan(fresh);
      setBothKey((k) => k + 1);
    } catch (e) {
      setError((e as Error).message);
      await load().catch(() => {});
    }
  }

  async function planLine(line: YearLine, amount: string | null) {
    setPlan((p) => p && { ...p, lines: p.lines.map((l) => (l.category_id === line.category_id ? { ...l, monthly: amount } : l)) });
    await apply(() => budgetApi.setYearPlan(ledger.id, year, line.category_id, amount));
  }

  async function suggest() {
    setBusy(true);
    try {
      setSuggested(await budgetApi.suggestYear(ledger.id, year));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function applySuggestions(items: PlanSuggestion[]) {
    for (const s of items) await apply(() => budgetApi.setYearPlan(ledger.id, year, s.category_id, s.monthly));
    setSuggested((all) => (all ?? []).filter((s) => !items.includes(s)));
  }

  const nothingPlanned = plan !== null && plan.lines.every((l) => l.monthly === null);
  const spending = plan?.lines.filter((l) => l.kind === "expense") ?? [];
  const income = plan?.lines.filter((l) => l.kind === "income") ?? [];
  const shared = ledgers.filter((l) => l.shared);
  const mine = !ledger.shared && ledgers.find((l) => !l.shared)?.id === ledger.id;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1">
          <button type="button" aria-label="Previous year" className={arrow} onClick={() => setYear((y) => y - 1)}>
            ‹
          </button>
          <h2 className="min-w-16 text-center text-[17px] font-semibold text-stone-900 dark:text-zinc-100">{year}</h2>
          <button type="button" aria-label="Next year" className={arrow} onClick={() => setYear((y) => y + 1)}>
            ›
          </button>
        </div>
        {nothingPlanned && (
          <button type="button" className={secondary} disabled={busy} onClick={() => apply(() => budgetApi.copyYear(ledger.id, year, year - 1))}>
            Copy {year - 1}&apos;s plan
          </button>
        )}
        <button type="button" className={secondary} disabled={busy} onClick={suggest}>
          {busy ? "Looking…" : "Fill from bills & loans"}
        </button>
      </div>
      {error && <p className={errorBox}>{error}</p>}
      {suggested && (
        <section aria-label="Suggested plans" className={`${card} flex flex-col gap-2 p-5`}>
          <h2 className="text-sm font-semibold text-stone-800 dark:text-zinc-100">From your bills and loans in {year}</h2>
          {suggested.length === 0 && <p className="text-sm text-[#6e6e73]">No bills or loan installments in {year} yet.</p>}
          {suggested.map((s) => (
            <p key={s.category_id} className="flex flex-wrap items-center gap-2 text-sm text-stone-700 dark:text-zinc-200">
              <span className="font-medium">{s.name}</span>
              <span className="tabular-nums">{formatMoney(s.monthly, cur)} a month</span>
              <span className="flex-1 text-xs text-[#6e6e73]">{s.sources.join(", ")}</span>
              <button type="button" className={textButton} onClick={() => applySuggestions([s])}>
                Use
              </button>
            </p>
          ))}
          <div className="flex gap-2">
            {suggested.length > 1 && (
              <button type="button" className={secondary} onClick={() => applySuggestions(suggested)}>
                Use all
              </button>
            )}
            <button type="button" className={textButton} onClick={() => setSuggested(null)}>
              Close
            </button>
          </div>
        </section>
      )}
      {!plan && !error && <p className="text-sm text-[#6e6e73]">Loading the plan…</p>}
      {!plan && error && (
        <button type="button" className={`${secondary} self-start`} onClick={() => setAttempt((n) => n + 1)}>
          Try again
        </button>
      )}
      {plan && (
        <>
          <Totals plan={plan} currency={cur} />
          {mine && <IncomeCard key={year} year={year} ledger={ledger} shared={shared} onChanged={() => load().catch(() => {})} />}
          {ledger.shared && plan.income.source !== "contributions" && (
            <p className="px-2 text-sm text-[#6e6e73] dark:text-zinc-400">
              Each of you can set how much of your pay goes here in your own budget&apos;s Year plan.
            </p>
          )}
          {/* Side by side only on wide screens: each table needs ~32rem to show its category names. */}
          <div className="flex flex-col gap-4 2xl:flex-row 2xl:items-start">
            <div className="min-w-0 flex-[3]">
              <Lines key={`${year}-spending`} title="Spending" lines={spending} plan={plan} currency={cur} onPlan={planLine} />
              {plan.uncategorized_ytd_spending !== "0.00" && (
                <p className="mt-3 px-2 text-xs text-[#6e6e73] dark:text-zinc-400">
                  Uncategorized spending this year: {formatMoney(plan.uncategorized_ytd_spending, cur)}
                </p>
              )}
            </div>
            {plan.income.source === "categories" && income.length > 0 && (
              <div className="min-w-0 flex-[2]">
                <Lines key={`${year}-income`} title="Income" lines={income} plan={plan} currency={cur} onPlan={planLine} />
              </div>
            )}
          </div>
          <BothBudgets key={`${year}-${bothKey}`} year={year} currency={cur} />
        </>
      )}
    </div>
  );
}
