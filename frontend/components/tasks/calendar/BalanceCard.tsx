"use client";

import { card, meta, secondary, sectionTitle } from "@/components/styles";
import { shortDay } from "@/lib/tasks/calendar/format";
import { clock, doneMinutes, KINDS, TICKED, totals } from "@/lib/tasks/calendar/plan";
import type { PlanDay } from "@/lib/tasks/calendar/types";
import { formatMinutes } from "@/lib/tasks/todo/format";

/** Where the planned time goes, and how much is left on each day. */
export function BalanceCard({ days, onRestore, onSchedule, onPriorities }: { days: PlanDay[]; onRestore: (day: string, blockId: string) => void; onSchedule: () => void; onPriorities: () => void }) {
  const sum = (pick: (d: PlanDay) => number) => days.reduce((n, d) => n + pick(d), 0);
  const one = days.length === 1 ? days[0] : null;
  const skipped = days.flatMap((d) => d.skipped.map((s) => ({ ...s, day: d.date })));
  const line = (label: string, minutes: number, color?: string) => (
    <div key={label} className="flex items-center gap-2">
      <span aria-hidden className="size-2 rounded-full" style={{ background: color ?? "transparent" }} />
      <dt className="flex-1 text-stone-600 dark:text-zinc-300">{label}</dt>
      <dd className="font-medium text-stone-900 tabular-nums dark:text-zinc-100">{formatMinutes(minutes)}</dd>
    </div>
  );

  return (
    <section aria-label="Time balance" className={`p-5 ${card}`}>
      <h2 className={sectionTitle}>{formatMinutes(sum((d) => d.free_min))} free {one ? "this day" : "this week"}</h2>
      <dl aria-label="Free time" className="mt-3 flex flex-col gap-1.5 text-sm">
        {one
          ? one.gaps.map(([from, to]) => line(`${clock(from)} – ${clock(to)}`, to - from))
          : days.map((d) => line(shortDay(d.date), d.free_min))}
      </dl>
      <h3 className={`mt-4 ${meta}`}>Planned</h3>
      <dl aria-label="Planned time" className="mt-1.5 flex flex-col gap-1.5 text-sm">
        {totals(days).map((t) => {
          const done = TICKED.includes(t.kind) ? doneMinutes(days, t.kind) : 0;
          return line(done ? `${KINDS[t.kind].label} · ${formatMinutes(done)} done` : KINDS[t.kind].label, t.minutes, KINDS[t.kind].color);
        })}
        {sum((d) => d.event_min) > 0 && line("Events", sum((d) => d.event_min))}
        {sum((d) => d.break_min) > 0 && line("Breaks", sum((d) => d.break_min))}
      </dl>
      {skipped.length > 0 && (
        <ul aria-label="Left out" className="mt-4 flex flex-col gap-1 text-sm">
          {skipped.map((s) => (
            <li key={`${s.day}-${s.block_id}`} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-[#6e6e73] dark:text-zinc-400">
                {s.title} left out{one ? "" : ` on ${shortDay(s.day)}`}
              </span>
              <button type="button" aria-label={`Put back ${s.title} on ${shortDay(s.day)}`} onClick={() => onRestore(s.day, s.block_id)} className="min-h-9 text-xs font-medium text-[#d9472f] hover:underline dark:text-[#ff8a7a]">
                Put back
              </button>
            </li>
          ))}
        </ul>
      )}
      <button type="button" onClick={onSchedule} className={`mt-4 w-full ${secondary}`}>
        Schedule tasks
      </button>
      <button type="button" onClick={onPriorities} className={`mt-2 w-full ${secondary}`}>
        Priorities
      </button>
    </section>
  );
}
