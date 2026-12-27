"use client";

import { useEffect, useRef, useState } from "react";
import { meta, primary, secondary } from "@/components/styles";
import { Message } from "@/components/ui";
import { calendarApi } from "@/lib/tasks/calendar/api";
import { KINDS } from "@/lib/tasks/calendar/plan";
import type { Priorities, RankedKind } from "@/lib/tasks/calendar/types";
import { localToday } from "@/lib/tasks/todo/api";

type Props = { onClose: () => void; onSaved: () => void };

const moved = (list: RankedKind[], from: number, to: number) => {
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
};

/** The ranking of kinds: what the automatic plan keeps, and what gives way. */
export function PrioritiesDialog({ onClose, onSaved }: Props) {
  const [value, setValue] = useState<Priorities | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [held, setHeld] = useState<RankedKind | null>(null);
  const list = useRef<HTMLOListElement>(null);

  useEffect(() => {
    let current = true;
    calendarApi
      .priorities()
      .then((p) => current && setValue(p))
      .catch((e: Error) => current && setError(e.message));
    return () => {
      current = false;
    };
  }, []);

  const move = (from: number, to: number) => setValue((v) => (v && to >= 0 && to < v.ranking.length ? { ...v, ranking: moved(v.ranking, from, to) } : v));

  /** The held row takes the place of the one under the pointer. */
  function drag(e: React.PointerEvent) {
    if (!held || !list.current) return;
    const rows = [...list.current.children].map((r) => r.getBoundingClientRect());
    const over = rows.findIndex((r) => e.clientY >= r.top && e.clientY < r.bottom);
    setValue((v) => {
      const from = v ? v.ranking.indexOf(held) : -1;
      return v && over >= 0 && over !== from ? { ...v, ranking: moved(v.ranking, from, over) } : v;
    });
  }

  async function save() {
    if (!value) return;
    setBusy(true);
    setError(null);
    try {
      await calendarApi.savePriorities(value, localToday(), new Date().toTimeString().slice(0, 5));
      onSaved();
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  const arrow = "grid size-11 place-items-center rounded-lg text-[#6e6e73] hover:bg-[#e6e6ea] disabled:opacity-30 md:size-8 dark:text-zinc-400 dark:hover:bg-zinc-700";
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Priorities"
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/40 p-2 backdrop-blur-sm md:p-4"
      onKeyDown={(e) => e.key === "Escape" && !busy && onClose()}
    >
      <div className="flex max-h-[90vh] w-full max-w-md flex-col gap-4 overflow-y-auto rounded-2xl bg-white p-4 shadow-2xl md:p-6 dark:bg-zinc-900">
        <header className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold text-stone-900 dark:text-zinc-100">Priorities</h2>
            <p className={meta}>When something has no free time, it takes the place of what is lower here. Important tasks and close deadlines go before the whole list.</p>
          </div>
          <button type="button" aria-label="Close" autoFocus onClick={onClose} disabled={busy} className="grid size-8 shrink-0 place-items-center rounded-lg text-lg text-[#6e6e73] hover:bg-[#f4f4f6] dark:hover:bg-zinc-800">
            ×
          </button>
        </header>
        {error && <Message kind="error">{error}</Message>}
        {!value && !error && <p className={meta}>Loading…</p>}
        {value && (
          <>
            <ol ref={list} aria-label="Ranking" className="flex flex-col gap-1.5">
              {value.ranking.map((kind, i) => (
                <li key={kind} className={`flex items-center gap-1 rounded-xl bg-[#f4f4f6] pr-1 pl-3 dark:bg-zinc-800 ${held === kind ? "ring-2 ring-[#ffa36c]" : ""}`}>
                  <div
                    data-testid={`drag-${kind}`}
                    onPointerDown={(e) => {
                      e.currentTarget.setPointerCapture?.(e.pointerId);
                      setHeld(kind);
                    }}
                    onPointerMove={drag}
                    onPointerUp={() => setHeld(null)}
                    onPointerCancel={() => setHeld(null)}
                    className="flex min-h-11 min-w-0 flex-1 cursor-grab touch-none items-center gap-3 text-sm select-none active:cursor-grabbing"
                  >
                    <span className="w-4 text-[#6e6e73] tabular-nums dark:text-zinc-400">{i + 1}</span>
                    <span aria-hidden className="size-2.5 rounded-full" style={{ background: KINDS[kind].color }} />
                    <span className="truncate font-medium text-stone-800 dark:text-zinc-100">{KINDS[kind].label}</span>
                  </div>
                  <button type="button" aria-label={`Move ${KINDS[kind].label} up`} disabled={i === 0} onClick={() => move(i, i - 1)} className={arrow}>
                    ↑
                  </button>
                  <button type="button" aria-label={`Move ${KINDS[kind].label} down`} disabled={i === value.ranking.length - 1} onClick={() => move(i, i + 1)} className={arrow}>
                    ↓
                  </button>
                </li>
              ))}
            </ol>
            <label className="flex min-h-11 items-center gap-3 text-sm text-stone-800 dark:text-zinc-100">
              <input type="checkbox" className="size-4 shrink-0 accent-[#ff6b57]" checked={value.auto} onChange={(e) => setValue({ ...value, auto: e.target.checked })} />
              Move things on its own when I don&apos;t get to them
            </label>
          </>
        )}
        <footer className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy} className={secondary}>
            Cancel
          </button>
          <button type="button" onClick={save} disabled={busy || !value} className={primary}>
            {busy ? "Saving…" : "Save"}
          </button>
        </footer>
      </div>
    </div>
  );
}
