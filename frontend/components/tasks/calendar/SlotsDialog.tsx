"use client";

import { useEffect, useRef, useState } from "react";
import { meta, primary, secondary, sectionTitle } from "@/components/styles";
import { Message } from "@/components/ui";
import { calendarApi } from "@/lib/tasks/calendar/api";
import { formatTime, longDay, shortDay } from "@/lib/tasks/calendar/format";
import { clock } from "@/lib/tasks/calendar/plan";
import type { SickProposal, SlotProposal } from "@/lib/tasks/calendar/types";
import { formatMinutes } from "@/lib/tasks/todo/format";

type Props = {
  today: string;
  /** Sick days (first, last): offers to clear them. Without it: hours for tasks that have none. */
  sick?: { start: string; end: string };
  onClose: () => void;
  onApplied: () => void;
};

const nowTime = () => new Date().toTimeString().slice(0, 5);

/** A proposal of hours for tasks, or of what to let go of when sick. Everything can be unticked; nothing changes before "Apply". */
export function SlotsDialog({ today, sick, onClose, onApplied }: Props) {
  const [found, setFound] = useState<(SlotProposal & Partial<SickProposal>) | null>(null);
  const [off, setOff] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [start, end] = [sick?.start, sick?.end];
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    let current = true;
    const load: Promise<SlotProposal & Partial<SickProposal>> =
      start && end ? calendarApi.sickProposal(start, end, today, nowTime()).then((p) => ({ ...p, has_plan: true })) : calendarApi.taskSlots(today, nowTime());
    load
      .then((p) => {
        if (!current) return;
        // Nothing gives way on these sick days: there is nothing to ask about.
        if (start && (p.blocks?.length ?? 0) + p.changes.length + p.unplaced.length === 0) close.current();
        else setFound(p);
      })
      .catch((e: Error) => current && setError(e.message));
    return () => {
      current = false;
    };
  }, [today, start, end]);

  // After sick days are saved the question comes only if there is one.
  if (sick && !found && !error) return null;

  const toggle = (key: string) =>
    setOff((s) => {
      const next = new Set(s);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  const blockKey = (b: SickProposal["blocks"][number]) => `${b.block_id}|${b.day}`;
  const blocks = found?.blocks ?? [];
  const changes = found?.changes ?? [];
  const pickedBlocks = blocks.filter((b) => !off.has(blockKey(b)));
  const pickedChanges = changes.filter((c) => !off.has(c.task_id));
  const days = [...new Set(changes.map((c) => c.to_date))].sort();

  async function apply() {
    setBusy(true);
    setError(null);
    try {
      if (pickedChanges.length) await calendarApi.applyTaskSlots(today, pickedChanges);
      await Promise.all(pickedBlocks.map((b) => calendarApi.changeBlockOn(b.block_id, b.day, null)));
      onApplied();
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
      onApplied(); // some of it may be saved already
    }
  }

  const tick = (key: string, label: string, content: React.ReactNode) => (
    <li key={key}>
      <label className="flex min-h-11 items-center gap-3 rounded-xl px-2 py-1.5 text-sm hover:bg-[#f7f7f9] md:min-h-9 dark:hover:bg-zinc-800/60">
        <input type="checkbox" aria-label={label} className="size-4 shrink-0 accent-[#ff6b57]" checked={!off.has(key)} onChange={() => toggle(key)} />
        {content}
      </label>
    </li>
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={sick ? "Sick days" : "Schedule tasks"}
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/40 p-2 backdrop-blur-sm md:p-4"
      onKeyDown={(e) => e.key === "Escape" && !busy && onClose()}
    >
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col gap-4 overflow-y-auto rounded-2xl bg-white p-4 shadow-2xl md:p-6 dark:bg-zinc-900">
        <header className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold text-stone-900 dark:text-zinc-100">{sick ? "Get well soon" : "Schedule tasks"}</h2>
            <p className={meta}>
              {sick ? "Work is off already. Untick what you still want to do." : "Hours in the chores time of your week plan, for the next 14 days. Nothing changes until you apply it."}
            </p>
          </div>
          <button type="button" aria-label="Close" autoFocus onClick={onClose} disabled={busy} className="grid size-8 shrink-0 place-items-center rounded-lg text-lg text-[#6e6e73] hover:bg-[#f4f4f6] dark:hover:bg-zinc-800">
            ×
          </button>
        </header>
        {error && <Message kind="error">{error}</Message>}
        {!found && !error && <p className={meta}>Looking for room…</p>}
        {found && !found.has_plan && <p className="text-sm text-stone-700 dark:text-zinc-300">Make a week plan in the calendar first: tasks get their hours in its chores time.</p>}

        {blocks.length > 0 && (
          <section aria-label="Leave out">
            <h3 className={sectionTitle}>Leave out</h3>
            <ul>
              {blocks.map((b) =>
                tick(
                  blockKey(b),
                  `Leave out ${b.title} on ${shortDay(b.day)}`,
                  <>
                    <span className="min-w-0 flex-1 truncate text-stone-800 dark:text-zinc-100">{b.title}</span>
                    <span className={`tabular-nums ${meta}`}>
                      {shortDay(b.day)}, {clock(b.start_min)}–{clock(b.end_min)}
                    </span>
                  </>,
                ),
              )}
            </ul>
          </section>
        )}
        {days.map((day) => (
          <section key={day} aria-label={longDay(day)}>
            <h3 className={sectionTitle}>
              {sick && "Move to "}
              {longDay(day)}
            </h3>
            <ul>
              {changes
                .filter((c) => c.to_date === day)
                .map((c) =>
                  tick(
                    c.task_id,
                    `${c.title}, ${c.to_time ? formatTime(c.to_time) : "any time"}`,
                    <>
                      <span className="w-12 shrink-0 text-[#6e6e73] tabular-nums dark:text-zinc-400">{c.to_time ? formatTime(c.to_time) : ""}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-stone-800 dark:text-zinc-100">{c.title}</span>
                        {c.from_date !== c.to_date && <span className={meta}>{c.from_date ? `from ${shortDay(c.from_date)}` : "from the inbox"}</span>}
                      </span>
                      <span className={`tabular-nums ${meta}`}>
                        {c.estimated && "~"}
                        {formatMinutes(c.minutes)}
                      </span>
                    </>,
                  ),
                )}
            </ul>
          </section>
        ))}
        {found && found.unplaced.length > 0 && (
          <section aria-label="Didn't fit" className="rounded-xl bg-[#fdf3d8] px-3 py-2 text-sm text-[#8a6610] dark:bg-[#f2c14e]/15 dark:text-[#f2d58a]">
            <h3 className="font-semibold">Didn&apos;t fit</h3>
            <ul>
              {found.unplaced.map((u) => (
                <li key={u.task_id}>
                  {u.title} ({formatMinutes(u.minutes)}). {u.reason}
                </li>
              ))}
            </ul>
          </section>
        )}
        {found?.has_plan && blocks.length + changes.length + found.unplaced.length === 0 && (
          <p className="text-sm text-stone-700 dark:text-zinc-300">Every task has its hour already.</p>
        )}

        <footer className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy} className={secondary}>
            {blocks.length + changes.length ? (sick ? "Leave as it is" : "Cancel") : "Close"}
          </button>
          {blocks.length + changes.length > 0 && (
            <button type="button" onClick={apply} disabled={busy || pickedBlocks.length + pickedChanges.length === 0} className={primary}>
              {busy ? "Saving…" : "Apply"}
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}
