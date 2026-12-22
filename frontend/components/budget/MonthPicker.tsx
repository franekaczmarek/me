"use client";

import { monthOf, monthTitle, shiftMonth } from "@/lib/budget/months";
import { isoDay } from "@/lib/dates";

// ‹ March 2026 › with a jump back to this month.
export function MonthPicker({ month, onChange }: { month: string; onChange: (month: string) => void }) {
  const current = monthOf(isoDay(new Date()));
  const arrow =
    "flex size-9 items-center justify-center rounded-[10px] text-lg text-stone-700 hover:bg-[#f4f4f6] dark:text-zinc-300 dark:hover:bg-zinc-800";
  return (
    <div className="flex items-center gap-1">
      <button type="button" aria-label="Previous month" className={arrow} onClick={() => onChange(shiftMonth(month, -1))}>
        ‹
      </button>
      <h2 className="min-w-36 text-center text-[15px] font-semibold text-stone-900 dark:text-zinc-100">{monthTitle(month)}</h2>
      <button type="button" aria-label="Next month" className={arrow} onClick={() => onChange(shiftMonth(month, 1))}>
        ›
      </button>
      {month !== current && (
        <button type="button" className="ml-1 text-xs font-medium text-[#d9472f] hover:underline" onClick={() => onChange(current)}>
          This month
        </button>
      )}
    </div>
  );
}
