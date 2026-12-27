"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { card, meta, secondary, sectionTitle } from "@/components/styles";
import { Message } from "@/components/ui";
import { calendarApi } from "@/lib/tasks/calendar/api";
import { shortDay } from "@/lib/tasks/calendar/format";
import { clock } from "@/lib/tasks/calendar/plan";
import type { PlanChange, Replanned } from "@/lib/tasks/calendar/types";
import { localToday } from "@/lib/tasks/todo/api";
import { PrioritiesDialog } from "./PrioritiesDialog";

type Props = {
  /** Grows with every change on the page: the plan is checked again. */
  version: number;
  /** The plan moved something (or put it back): load the page again. */
  onChanged: () => void;
};

/** The plan also adjusts as time passes, not only after a change. */
const EVERY = 5 * 60_000;
/** Several quick changes are checked once. */
const SETTLE = 600;
const HIDDEN_KEY = "me.plan.noRoom.hidden";

export const localTime = () => new Date().toTimeString().slice(0, 5);

function savedHidden(): string {
  try {
    return localStorage.getItem(HIDDEN_KEY) ?? "";
  } catch {
    return "";
  }
}

/** "17:00 → 19:15" on one day, "Mon 4 Jan 17:00 → Tue 5 Jan 07:00" between days. */
function route(c: PlanChange): string {
  const from = `${shortDay(c.from_day)} ${clock(c.from_min)}`;
  if (c.to_day === null || c.to_min === null) return `${from}, didn't fit anywhere`;
  return `${from} → ${c.to_day === c.from_day ? "" : `${shortDay(c.to_day)} `}${clock(c.to_min)}`;
}

/** Keeps the week plan up to date (rules on the server) and shows what it changed, with an undo. */
export function PlanUpdates({ version, onChanged }: Props) {
  const [found, setFound] = useState<Replanned | null>(null);
  const [hidden, setHidden] = useState(savedHidden);
  const [ranking, setRanking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);
  const changed = useRef(onChanged);
  useEffect(() => {
    changed.current = onChanged;
  });

  const run = useCallback(async () => {
    const request = ++latest.current;
    const answer = await calendarApi.replan(localToday(), localTime());
    if (answer.changed) changed.current();
    if (request === latest.current) setFound(answer);
  }, []);

  useEffect(() => {
    // A failed check needs no message: nothing was changed, and the next one comes soon.
    const quietly = () => void run().catch(() => {});
    const first = setTimeout(quietly, SETTLE);
    const repeat = setInterval(() => document.visibilityState === "visible" && quietly(), EVERY);
    return () => {
      clearTimeout(first);
      clearInterval(repeat);
    };
  }, [run, version]);

  async function act(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  }

  const undo = (id: string) =>
    act(async () => {
      const { restored } = await calendarApi.undoReplan(id);
      setFound((f) => f && { ...f, groups: f.groups.filter((g) => g.id !== id) });
      changed.current();
      if (!restored) throw new Error("It was changed again since, so it stays as it is.");
    });

  const noRoom = found?.unplaced ?? [];
  const noRoomKey = noRoom.map((u) => `${u.kind}:${u.title}:${u.day}`).join("|");
  const showNoRoom = noRoom.length > 0 && noRoomKey !== hidden;

  const dismiss = () =>
    act(async () => {
      if (found?.groups.length) await calendarApi.seenReplan();
      setFound((f) => f && { ...f, groups: [] });
      setHidden(noRoomKey);
      try {
        localStorage.setItem(HIDDEN_KEY, noRoomKey);
      } catch {
        // Only a convenience.
      }
    });

  const dialog = ranking && <PrioritiesDialog onClose={() => setRanking(false)} onSaved={() => void run().catch(() => {})} />;
  if (!found || (found.groups.length === 0 && !showNoRoom && !error)) return dialog || null;
  return (
    <section aria-label="Plan updated" className={`p-4 ${card}`}>
      <header className="flex items-center gap-2">
        <h2 className={`mr-auto ${sectionTitle}`}>{found.groups.length ? "Plan updated" : "Didn't fit"}</h2>
        <button type="button" onClick={() => setRanking(true)} className={secondary}>
          Priorities
        </button>
        <button type="button" onClick={dismiss} disabled={busy} className={secondary}>
          Got it
        </button>
      </header>
      {error && <Message kind="error">{error}</Message>}
      <ul className="mt-2 flex max-h-72 flex-col divide-y divide-[#e6e6ea] overflow-y-auto dark:divide-zinc-800">
        {found.groups.map((g) => (
          <li key={g.id} className="flex items-start gap-3 py-2">
            <ul className="min-w-0 flex-1">
              {g.changes.map((c) => (
                <li key={`${c.title}-${c.from_day}-${c.from_min}`} className="py-0.5">
                  <p className="text-sm text-stone-800 dark:text-zinc-100">
                    <span className="font-medium">{c.title}</span> <span className="tabular-nums">{route(c)}</span>
                  </p>
                  <p className={meta}>{c.reason}</p>
                </li>
              ))}
            </ul>
            <button
              type="button"
              aria-label={`Undo ${g.changes.map((c) => c.title).join(", ")}`}
              onClick={() => undo(g.id)}
              disabled={busy}
              className="min-h-11 px-2 text-sm font-medium text-[#d9472f] hover:underline disabled:opacity-50 md:min-h-9 dark:text-[#ff8a7a]"
            >
              Undo
            </button>
          </li>
        ))}
      </ul>
      {showNoRoom && (
        <div className="mt-1 text-sm text-stone-700 dark:text-zinc-300">
          {found.groups.length > 0 && <h3 className="font-medium">Didn&apos;t fit</h3>}
          <ul>
            {noRoom.map((u) => (
              <li key={`${u.kind}-${u.title}-${u.day}`}>
                {u.title} from {shortDay(u.day)}: no room in the next days
              </li>
            ))}
          </ul>
        </div>
      )}
      {dialog}
    </section>
  );
}
