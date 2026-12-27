"use client";

import { LONG_WEEKDAYS, WEEKDAYS } from "@/lib/tasks/calendar/plan";

/** Seven round toggles, Monday first. */
export function WeekdayPicker({ label, days, onChange }: { label: string; days: number[]; onChange: (days: number[]) => void }) {
  return (
    <div role="group" aria-label={label} className="flex gap-1">
      {WEEKDAYS.map((name, i) => {
        const on = days.includes(i + 1);
        return (
          <button
            key={name}
            type="button"
            aria-label={LONG_WEEKDAYS[i]}
            aria-pressed={on}
            onClick={() => onChange(on ? days.filter((d) => d !== i + 1) : [...days, i + 1].sort())}
            className={`grid size-9 place-items-center rounded-full text-xs font-medium md:size-7 ${
              on ? "bg-[#ff6b57] text-white" : "bg-[#ececf0] text-[#6e6e73] dark:bg-zinc-800 dark:text-zinc-400"
            }`}
          >
            {name[0]}
          </button>
        );
      })}
    </div>
  );
}
