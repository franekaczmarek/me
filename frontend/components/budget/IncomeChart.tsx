"use client";

import { useState } from "react";
import { formatMoney, toCents } from "@/lib/budget/money";
import { monthName } from "@/lib/budget/years";
import type { PayMonth } from "@/lib/budget/types";

// Colours validated with the dataviz checker (light #2f80d1/#e8772f with the month table as relief,
// dark #3d8fe0/#e8772f): spendable = blue, frozen = orange.
const SPEND = "fill-[#2f80d1] dark:fill-[#3d8fe0]";
const FROZEN = "fill-[#e8772f]";
const H = 160;
const BAR = 18;
const STEP = 32;

/** Net pay a month against the flat average: the part above the line is frozen for later months. */
export function IncomeChart({ months, average, currency }: { months: PayMonth[]; average: string; currency: string }) {
  const [focus, setFocus] = useState<number | null>(null);
  const avg = toCents(average) ?? 0;
  const values = months.map((m) => toCents(m.expected) ?? 0);
  const top = Math.max(avg, ...values, 1);
  const y = (cents: number) => H - (cents / top) * (H - 8);
  const width = STEP * 12;
  const shown = focus === null ? null : months[focus - 1];

  return (
    <figure className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-4 text-xs text-stone-600 dark:text-zinc-400">
        <span className="flex items-center gap-1.5">
          <svg width="10" height="10" aria-hidden><rect width="10" height="10" rx="2" className={SPEND} /></svg>Spendable
        </span>
        <span className="flex items-center gap-1.5">
          <svg width="10" height="10" aria-hidden><rect width="10" height="10" rx="2" className={FROZEN} /></svg>Frozen for later
        </span>
        <span className="flex items-center gap-1.5">
          <svg width="16" height="10" aria-hidden><line x1="0" x2="16" y1="5" y2="5" strokeDasharray="3 3" className="stroke-stone-500 dark:stroke-zinc-400" strokeWidth="2" /></svg>
          Average {formatMoney(average, currency)}
        </span>
      </div>
      <div className="relative">
        <svg viewBox={`0 0 ${width} ${H + 18}`} className="w-full max-w-xl" role="img" aria-label="Net pay a month against the average">
          {months.map((m, i) => {
            const value = values[i];
            const x = i * STEP + (STEP - BAR) / 2;
            const spend = Math.min(value, avg);
            const frozen = Math.max(value - avg, 0);
            const spendTop = y(spend);
            return (
              <g
                key={m.month}
                tabIndex={0}
                aria-label={`${monthName(m.month)}: ${formatMoney(m.expected, currency)}`}
                onMouseEnter={() => setFocus(m.month)}
                onMouseLeave={() => setFocus(null)}
                onFocus={() => setFocus(m.month)}
                onBlur={() => setFocus(null)}
                className="outline-none"
              >
                <rect x={i * STEP} y={0} width={STEP} height={H + 18} fill="transparent" />
                {spend > 0 && <rect x={x} y={spendTop} width={BAR} height={H - spendTop} rx={frozen > 0 ? 0 : 4} className={SPEND} />}
                {frozen > 0 && (
                  // 2 px surface gap between the two fills.
                  <rect x={x} y={y(value)} width={BAR} height={Math.max(spendTop - y(value) - 2, 1)} rx={4} className={FROZEN} />
                )}
                <text x={i * STEP + STEP / 2} y={H + 14} textAnchor="middle" className="fill-stone-500 text-[10px] dark:fill-zinc-400">
                  {monthName(m.month)}
                </text>
              </g>
            );
          })}
          <line x1={0} x2={width} y1={y(avg)} y2={y(avg)} strokeDasharray="4 4" strokeWidth={2} className="stroke-stone-500 dark:stroke-zinc-400" />
          <line x1={0} x2={width} y1={H} y2={H} strokeWidth={1} className="stroke-stone-200 dark:stroke-zinc-700" />
        </svg>
        {shown && (
          <div
            role="tooltip"
            className="pointer-events-none absolute top-0 rounded-xl bg-white px-3 py-2 text-xs shadow-lg dark:bg-zinc-800"
            style={{ left: `${Math.min(((shown.month - 0.5) / 12) * 100, 70)}%` }}
          >
            <p className="font-semibold text-stone-800 dark:text-zinc-100">
              {monthName(shown.month)}: {formatMoney(shown.expected, currency)} {shown.actual !== null ? "(arrived)" : "(forecast)"}
            </p>
            <p className="text-stone-500 dark:text-zinc-400">
              {(toCents(shown.to_buffer) ?? 0) >= 0
                ? `${formatMoney(shown.to_buffer, currency)} frozen`
                : `${formatMoney(shown.to_buffer.replace("-", ""), currency)} from the buffer`}
              {" · "}buffer {formatMoney(shown.buffer, currency)}
            </p>
          </div>
        )}
      </div>
    </figure>
  );
}
