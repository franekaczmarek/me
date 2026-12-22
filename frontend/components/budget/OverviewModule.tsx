"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ROUTES } from "@/lib/apps";
import { budgetApi } from "@/lib/budget/api";
import { formatMoney, fromCents, sumMoney, toCents } from "@/lib/budget/money";
import { monthOf } from "@/lib/budget/months";
import { dueLabel } from "@/lib/budget/recurring";
import type { Account, Ledger, MonthSummary, NetWorth, Occurrence, TrendPoint } from "@/lib/budget/types";
import { isoDay } from "@/lib/dates";
import { MonthPicker } from "./MonthPicker";
import { PlanBar } from "./PlanBar";
import { SettleUpCard } from "./SettleUpCard";
import { TrendChart } from "./TrendChart";
import { card, errorBox, incomeText, secondary, tile } from "./ui";

const SOON_DAYS = 14;

type Data = { summary: MonthSummary; trend: TrendPoint[]; accounts: Account[]; soon: Occurrence[]; worth: NetWorth };

function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00`);
  d.setDate(d.getDate() + n);
  return isoDay(d);
}

function Tile({ title, value, note, children }: { title: string; value: string; note?: string; children?: React.ReactNode }) {
  return (
    <section aria-label={title} className={`${tile} flex flex-col gap-1 p-4`}>
      <p className="text-xs font-medium text-[#6e6e73] dark:text-zinc-400">{title}</p>
      <p className="text-[22px] font-bold tracking-[-0.01em] text-stone-900 tabular-nums dark:text-zinc-100">{value}</p>
      {note && <p className="text-xs text-[#6e6e73] dark:text-zinc-400">{note}</p>}
      {children}
    </section>
  );
}

// Budget → Overview: the month at a glance, what's due soon and the last 12 months.
export function OverviewModule({ ledger }: { ledger: Ledger }) {
  const today = isoDay(new Date());
  const [month, setMonth] = useState(monthOf(today));
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const latestLoad = useRef(0);

  const load = useCallback(() => {
    const id = ++latestLoad.current;
    return Promise.all([
      budgetApi.month(ledger.id, month),
      budgetApi.trend(ledger.id, month, 12),
      budgetApi.accounts(ledger.id),
      budgetApi.occurrences(ledger.id, today, addDays(today, SOON_DAYS)),
      budgetApi.netWorth(ledger.id),
    ]).then(([summary, trend, accounts, soon, worth]) => {
      if (id !== latestLoad.current) return;
      setData({ summary, trend, accounts, soon: soon.filter((o) => o.status === "planned"), worth });
      setError(null);
    });
  }, [ledger.id, month, today]);

  useEffect(() => {
    let current = true;
    load().catch((e: Error) => current && setError(e.message));
    return () => {
      current = false;
    };
  }, [load, attempt]);

  if (!data) {
    return error ? (
      <div className="flex flex-col items-start gap-3">
        <p className={errorBox}>Could not load the overview: {error}</p>
        <button type="button" className={secondary} onClick={() => setAttempt((n) => n + 1)}>
          Try again
        </button>
      </div>
    ) : (
      <p className="text-sm text-[#6e6e73]">Loading the overview…</p>
    );
  }

  const t = data.summary.totals;
  const cur = ledger.currency;
  const left = (toCents(t.income_actual) ?? 0) - (toCents(t.spending_actual) ?? 0);
  const balance = sumMoney(data.accounts.filter((a) => !a.archived).map((a) => a.balance));
  const thisMonth = month === monthOf(today);
  const overPlan = data.summary.lines.filter(
    (l) => l.kind === "expense" && l.planned !== null && (toCents(l.actual) ?? 0) > (toCents(l.planned) ?? 0),
  );

  return (
    <div className="flex flex-col gap-6">
      <MonthPicker month={month} onChange={setMonth} />
      {error && <p className={errorBox}>{error}</p>}
      <section aria-label={thisMonth ? "Left this month" : "Saved this month"} className="flex flex-col gap-1">
        <p className="text-[13px] text-[#6e6e73] dark:text-zinc-400">{thisMonth ? "Left this month" : "Saved this month"}</p>
        <p
          className={`text-[40px] leading-tight font-bold tracking-[-0.03em] tabular-nums md:text-[48px] ${
            left < 0 ? "text-[#d9472f] dark:text-[#ff8a7a]" : "text-stone-900 dark:text-zinc-50"
          }`}
        >
          {formatMoney(fromCents(left), cur, { sign: true })}
        </p>
        <p className="text-[13px] font-medium text-[#6e6e73] dark:text-zinc-400">
          {t.spending_upcoming !== "0.00" ? `${formatMoney(t.spending_upcoming, cur)} in bills still to pay` : "No bills left to pay"}
        </p>
      </section>
      <div className="grid gap-3 sm:grid-cols-3">
        <Tile
          title="Spent"
          value={formatMoney(t.spending_actual, cur)}
          note={t.spending_planned !== "0.00" ? `of ${formatMoney(t.spending_planned, cur)} planned` : "No plan for this month"}
        >
          {t.spending_planned !== "0.00" && (
            <div className="mt-2">
              <PlanBar actual={t.spending_actual} planned={t.spending_planned} label="Spent of plan" />
            </div>
          )}
        </Tile>
        <Tile
          title="Income"
          value={formatMoney(t.income_actual, cur)}
          note={t.income_upcoming !== "0.00" ? `${formatMoney(t.income_upcoming, cur)} still expected` : undefined}
        />
        {data.worth.investments === "0.00" && data.worth.loans === "0.00" ? (
          <Tile title="All accounts" value={formatMoney(balance, cur)} note={`${data.accounts.filter((a) => !a.archived).length} accounts`} />
        ) : (
          <Tile
            title="Net worth"
            value={formatMoney(data.worth.total, cur)}
            note={[
              `Accounts ${formatMoney(data.worth.accounts, cur)}`,
              data.worth.investments !== "0.00" ? `investments ${formatMoney(data.worth.investments, cur)}` : "",
              data.worth.loans !== "0.00" ? `loans −${formatMoney(data.worth.loans, cur)}` : "",
            ]
              .filter(Boolean)
              .join(" · ")}
          />
        )}
      </div>

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:gap-8">
        <section aria-label="Last 12 months" className={`${card} min-w-0 flex-1 p-5`}>
          <h2 className="mb-3 text-[17px] font-semibold text-stone-900 dark:text-zinc-100">Last 12 months</h2>
          <TrendChart points={data.trend} currency={cur} />
        </section>
        <div className="flex w-full flex-col gap-4 lg:w-80 lg:shrink-0">
          {ledger.shared && <SettleUpCard ledger={ledger} />}
          <section aria-label="Due soon" className={`${tile} p-5`}>
            <header className="mb-2 flex items-baseline justify-between">
              <h2 className="text-[17px] font-semibold text-stone-900 dark:text-zinc-100">Due soon</h2>
              <Link href={ROUTES.recurring} className="text-xs font-medium text-[#d9472f] hover:underline">
                Bills & income →
              </Link>
            </header>
            {data.soon.length === 0 ? (
              <p className="text-sm text-[#6e6e73] dark:text-zinc-400">Nothing in the next {SOON_DAYS} days.</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {data.soon.map((o) => {
                  const income = !o.amount.startsWith("-");
                  return (
                    <li key={o.id} className="flex items-baseline justify-between gap-3 text-sm">
                      <span className="min-w-0">
                        <span className="block truncate font-medium text-stone-800 dark:text-zinc-100">{o.name}</span>
                        <span className={`text-xs ${o.due_date < today ? "font-semibold text-[#c2412f] dark:text-[#ffb3a8]" : "text-[#6e6e73] dark:text-zinc-400"}`}>
                          {dueLabel(o.due_date, today)}
                        </span>
                      </span>
                      <span className={`font-semibold tabular-nums ${income ? incomeText : "text-stone-800 dark:text-zinc-100"}`}>
                        {formatMoney(o.amount, cur, { sign: income })}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          {overPlan.length > 0 && (
            <section aria-label="Over plan" className={`${tile} p-5`}>
              <header className="mb-2 flex items-baseline justify-between">
                <h2 className="text-[17px] font-semibold text-stone-900 dark:text-zinc-100">Over plan</h2>
                <Link href={ROUTES.plan} className="text-xs font-medium text-[#d9472f] hover:underline">
                  Plan →
                </Link>
              </header>
              <ul className="flex flex-col gap-2">
                {overPlan.map((l) => (
                  <li key={l.category_id} className="flex items-center justify-between gap-3 text-sm">
                    <span className="flex items-center gap-2">
                      <span aria-hidden className="size-2.5 rounded-full" style={{ background: l.color }} />
                      {l.name}
                    </span>
                    <span className="text-xs text-[#6e6e73] tabular-nums dark:text-zinc-400">
                      {formatMoney(fromCents((toCents(l.actual) ?? 0) - (toCents(l.planned!) ?? 0)), cur)} over
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
