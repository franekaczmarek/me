"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { budgetApi } from "@/lib/budget/api";
import { formatMoney, fromCents, toCents } from "@/lib/budget/money";
import { monthOf } from "@/lib/budget/months";
import type { Ledger, MonthSummary, PlanLine } from "@/lib/budget/types";
import { isoDay } from "@/lib/dates";
import { MonthPicker } from "./MonthPicker";
import { card, errorBox, secondary } from "./ui";

const MINT = "bg-[#4cc9a0]";
const CORAL = "bg-[#ff7a6b]";

/** Bar of actual against plan: mint while within it, coral when over (the capacity-bar colours). */
export function PlanBar({ actual, planned, label }: { actual: string; planned: string | null; label: string }) {
  const a = toCents(actual) ?? 0;
  const p = planned === null ? null : (toCents(planned) ?? 0);
  if (p === null) return <div className="h-2 rounded-[4px] bg-stone-100 dark:bg-zinc-800" aria-hidden />;
  const over = a > p;
  const width = p === 0 ? (a > 0 ? 100 : 0) : Math.min(100, (a / p) * 100);
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={p / 100}
      aria-valuenow={a / 100}
      className="h-2 rounded-[4px] bg-stone-100 dark:bg-zinc-800"
    >
      {width > 0 && <div className={`h-2 rounded-[4px] ${over ? CORAL : MINT}`} style={{ width: `${width}%` }} />}
    </div>
  );
}

function PlanInput({ line, currency, onSave }: { line: PlanLine; currency: string; onSave: (amount: string | null) => Promise<void> }) {
  const shown = line.planned === null ? "" : line.planned.replace(".", ",").replace(/,00$/, "");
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
      aria-label={`Plan for ${line.name} (${currency})`}
      inputMode="decimal"
      placeholder="—"
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      className={`w-24 rounded-lg border bg-stone-50 px-2 py-1 dark:bg-zinc-800/60 text-right text-sm tabular-nums outline-none focus:border-[#ff7a6b] ${
        invalid ? "border-[#e0475e]" : "border-transparent hover:border-stone-200 dark:hover:border-zinc-700"
      }`}
    />
  );
}

function Lines({
  title,
  lines,
  ledger,
  onPlan,
}: {
  title: string;
  lines: PlanLine[];
  ledger: Ledger;
  onPlan: (line: PlanLine, amount: string | null) => Promise<void>;
}) {
  const income = lines[0]?.kind === "income";
  return (
    <section aria-label={title} className={`${card} p-5`}>
      <header className="mb-2 grid grid-cols-[1fr_6rem_6rem] items-baseline gap-3 text-xs font-medium text-stone-500 dark:text-zinc-400">
        <h2 className="text-lg font-semibold text-stone-800 dark:text-zinc-100">{title}</h2>
        <span className="text-right">Plan</span>
        <span className="text-right">{income ? "Received" : "Spent"}</span>
      </header>
      <ul className="flex flex-col gap-3">
        {lines.map((line) => {
          const actual = toCents(line.actual) ?? 0;
          const planned = line.planned === null ? null : (toCents(line.planned) ?? 0);
          const left = planned === null ? null : planned - actual;
          return (
            <li key={line.category_id} aria-label={line.name}>
              <div className="grid grid-cols-[1fr_6rem_6rem] items-center gap-3">
                <span className="flex min-w-0 items-center gap-2">
                  <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ background: line.color }} />
                  <span className="truncate text-sm font-medium text-stone-800 dark:text-zinc-100">{line.name}</span>
                </span>
                <span className="text-right">
                  <PlanInput key={line.planned ?? "none"} line={line} currency={ledger.currency} onSave={(amount) => onPlan(line, amount)} />
                </span>
                <span className="text-right text-sm font-semibold text-stone-800 tabular-nums dark:text-zinc-100">
                  {formatMoney(line.actual, ledger.currency)}
                </span>
              </div>
              <div className="mt-1.5">
                <PlanBar actual={line.actual} planned={line.planned} label={`${line.name}: ${income ? "received" : "spent"} of plan`} />
              </div>
              <p className="mt-1 flex justify-between text-xs text-stone-500 dark:text-zinc-400">
                <span>
                  {left === null
                    ? "Not planned"
                    : left >= 0
                      ? `${formatMoney(fromCents(left), ledger.currency)} ${income ? "still to come" : "left"}`
                      : income
                        ? `${formatMoney(fromCents(-left), ledger.currency)} more than planned`
                        : `${formatMoney(fromCents(-left), ledger.currency)} over`}
                </span>
                {line.upcoming !== "0.00" && (
                  <span>
                    {formatMoney(line.upcoming, ledger.currency)} {income ? "expected" : "in bills due"}
                  </span>
                )}
              </p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// Budget → Plan: how much each category may take this month, and how much it has.
export function PlanModule({ ledger }: { ledger: Ledger }) {
  const [month, setMonth] = useState(monthOf(isoDay(new Date())));
  const [summary, setSummary] = useState<MonthSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copying, setCopying] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const latestLoad = useRef(0);

  const load = useCallback(() => {
    const id = ++latestLoad.current;
    return budgetApi.month(ledger.id, month).then((s) => {
      if (id !== latestLoad.current) return;
      setSummary(s);
      setError(null);
    });
  }, [ledger.id, month]);

  useEffect(() => {
    let current = true;
    load().catch((e: Error) => current && setError(e.message));
    return () => {
      current = false;
    };
  }, [load, attempt]);

  async function plan(line: PlanLine, amount: string | null) {
    setError(null);
    // Show it right away; the server's summary replaces it.
    setSummary((s) => s && { ...s, lines: s.lines.map((l) => (l.category_id === line.category_id ? { ...l, planned: amount } : l)) });
    try {
      const id = ++latestLoad.current;
      const fresh = await budgetApi.setPlan(ledger.id, month, line.category_id, amount);
      if (id === latestLoad.current) setSummary(fresh);
    } catch (e) {
      setError((e as Error).message);
      await load();
    }
  }

  async function copyPrevious() {
    setCopying(true);
    setError(null);
    try {
      setSummary(await budgetApi.copyPreviousPlan(ledger.id, month));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setCopying(false);
    }
  }

  const spending = summary?.lines.filter((l) => l.kind === "expense") ?? [];
  const income = summary?.lines.filter((l) => l.kind === "income") ?? [];
  const nothingPlanned = summary !== null && summary.lines.every((l) => l.planned === null);
  const t = summary?.totals;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <MonthPicker month={month} onChange={setMonth} />
        {nothingPlanned && (
          <button type="button" className={secondary} disabled={copying} onClick={copyPrevious}>
            {copying ? "Copying…" : "Copy last month's plan"}
          </button>
        )}
      </div>
      {error && <p className={errorBox}>{error}</p>}
      {!summary && !error && <p className="text-sm text-stone-500">Loading the plan…</p>}
      {!summary && error && (
        <button type="button" className={`${secondary} self-start`} onClick={() => setAttempt((n) => n + 1)}>
          Try again
        </button>
      )}
      {summary && t && (
        <>
          <section aria-label="Month totals" className={`${card} grid gap-4 p-5 sm:grid-cols-2`}>
            {(
              [
                ["Spending", t.spending_actual, t.spending_planned, "spent"],
                ["Income", t.income_actual, t.income_planned, "received"],
              ] as const
            ).map(([name, actual, planned, verb]) => (
              <div key={name}>
                <p className="text-xs font-medium text-stone-500 dark:text-zinc-400">{name}</p>
                <p className="text-2xl font-semibold text-stone-800 tabular-nums dark:text-zinc-100">
                  {formatMoney(actual, ledger.currency)}
                  <span className="ml-2 text-sm font-normal text-stone-500 dark:text-zinc-400">
                    of {formatMoney(planned, ledger.currency)} planned
                  </span>
                </p>
                <div className="mt-2">
                  <PlanBar actual={actual} planned={planned === "0.00" ? null : planned} label={`${name}: ${verb} of plan`} />
                </div>
              </div>
            ))}
          </section>
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
            <div className="flex-1">
              <Lines title="Spending" lines={spending} ledger={ledger} onPlan={plan} />
            </div>
            <div className="flex-1">
              <Lines title="Income" lines={income} ledger={ledger} onPlan={plan} />
              {summary.uncategorized_spending !== "0.00" && (
                <p className="mt-3 px-2 text-xs text-stone-500 dark:text-zinc-400">
                  Uncategorized spending this month: {formatMoney(summary.uncategorized_spending, ledger.currency)}
                </p>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
