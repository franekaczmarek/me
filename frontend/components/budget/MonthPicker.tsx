"use client";

import { monthOf, monthTitle, shiftMonth } from "@/lib/budget/months";
import { isoDay } from "@/lib/dates";

// ‹ March 2026 › with a jump back to this month.
export function MonthPicker({ month, onChange }: { month: string; onChange: (month: string) => void }) {
  const current = monthOf(isoDay(new Date()));
  const arrow =
    "flex size-8 items-center justify-center rounded-full text-stone-600 hover:bg-stone-100 dark:text-zinc-300 dark:hover:bg-zinc-800";
  return (
    <div className="flex items-center gap-1">
      <button type="button" aria-label="Previous month" className={arrow} onClick={() => onChange(shiftMonth(month, -1))}>
        ‹
      </button>
      <h2 className="min-w-36 text-center text-lg font-semibold text-stone-800 dark:text-zinc-100">{monthTitle(month)}</h2>
      <button type="button" aria-label="Next month" className={arrow} onClick={() => onChange(shiftMonth(month, 1))}>
        ›
      </button>
      {month !== current && (
        <button type="button" className="ml-1 text-xs font-medium text-[#e0574a] hover:underline" onClick={() => onChange(current)}>
          This month
        </button>
      )}
    </div>
  );
}
