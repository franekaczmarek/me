"use client";

import { useState } from "react";
import { meta, primary, secondary, sectionTitle } from "@/components/styles";
import { Message } from "@/components/ui";
import { longDay, shortDay } from "@/lib/tasks/calendar/format";
import { minutesOf, timeOf } from "@/lib/tasks/calendar/grid";
import { KINDS, LONG_WEEKDAYS, RANKED, TICKED } from "@/lib/tasks/calendar/plan";
import type { DayBlock, Importance } from "@/lib/tasks/calendar/types";
import { formatMinutes, parseDay } from "@/lib/tasks/todo/format";

export type BlockTimes = { start_min: number; end_min: number };

type Props = {
  day: string;
  block: DayBlock;
  /** Another time on this day only; null leaves the block out. */
  onDay: (times: BlockTimes | null) => Promise<void>;
  /** Another time every week. */
  onEveryWeek: (times: BlockTimes) => Promise<void>;
  /** Back to the usual time. */
  onRestore: () => Promise<void>;
  onCheck: (done: boolean) => Promise<void>;
  onImportance: (importance: Importance) => Promise<void>;
  onClose: () => void;
};

/** A block of the week plan: change it on this day or every week. */
export function BlockPanel({ day, block, onDay, onEveryWeek, onRestore, onCheck, onImportance, onClose }: Props) {
  const [start, setStart] = useState(timeOf(block.start_min));
  const [end, setEnd] = useState(block.end_min === 1440 ? "00:00" : timeOf(block.end_min));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const weekday = LONG_WEEKDAYS[(parseDay(day).getDay() + 6) % 7];
  const field = "h-9 rounded-[10px] border border-[#e6e6ea] bg-white px-2.5 text-sm outline-none focus:border-[#ff6b57] dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100";

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function save(to: (times: BlockTimes) => Promise<void>) {
    // Midnight as the end means the end of this day.
    const times = { start_min: start ? minutesOf(start) : NaN, end_min: end === "00:00" ? 1440 : end ? minutesOf(end) : NaN };
    if (!(times.end_min > times.start_min)) return setError("It must end after it starts.");
    run(() => to(times));
  }

  return (
    <>
      <header className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className={`break-words ${sectionTitle}`}>{block.title}</h2>
          <p className={meta}>
            {KINDS[block.kind].label} · {longDay(day)} · {formatMinutes(block.end_min - block.start_min)}
            {block.block_id && block.override_id && " · changed on this day"}
            {block.source_day && ` · instead of ${shortDay(block.source_day)}`}
          </p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="grid size-8 shrink-0 place-items-center rounded-lg text-lg text-[#6e6e73] hover:bg-[#f4f4f6] dark:hover:bg-zinc-800">
          ×
        </button>
      </header>
      {TICKED.includes(block.kind) && (
        <button type="button" role="checkbox" aria-checked={!!block.done} disabled={busy} onClick={() => run(() => onCheck(!block.done))} className={`${block.done ? secondary : primary} self-start`}>
          {block.done ? "✓ Done" : "Mark as done"}
        </button>
      )}
      <div className="flex items-center gap-2 text-sm text-stone-700 dark:text-zinc-300">
        <input type="time" aria-label="Starts at" value={start} onChange={(e) => setStart(e.target.value)} className={field} />
        –
        <input type="time" aria-label="Ends at" value={end} onChange={(e) => setEnd(e.target.value)} className={field} />
      </div>
      {error && <Message kind="error">{error}</Message>}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => save(onDay)} className={secondary}>
          {block.block_id ? "Only this day" : "Save time"}
        </button>
        {block.block_id && (
          <button type="button" disabled={busy} onClick={() => save(onEveryWeek)} className={secondary}>
            Every {weekday}
          </button>
        )}
        <button type="button" disabled={busy} onClick={() => run(() => onDay(null))} className={secondary}>
          Leave out this day
        </button>
        {block.block_id && block.override_id && (
          <button type="button" disabled={busy} onClick={() => run(onRestore)} className={secondary}>
            Back to the usual time
          </button>
        )}
      </div>
      {block.block_id && RANKED.includes(block.kind) && (
        <label className="flex flex-col gap-1 text-sm text-stone-700 dark:text-zinc-300">
          When time runs short
          <select value={block.importance ?? "normal"} disabled={busy} onChange={(e) => run(() => onImportance(e.target.value as Importance))} className={field}>
            <option value="high">Keep it before everything else</option>
            <option value="normal">Follow the priorities</option>
            <option value="low">It gives way first</option>
          </select>
        </label>
      )}
    </>
  );
}
