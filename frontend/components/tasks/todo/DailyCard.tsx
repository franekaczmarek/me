"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { card, meta, primary, secondary, sectionTitle } from "@/components/styles";
import { todoApi } from "@/lib/tasks/todo/api";
import { parseDay } from "@/lib/tasks/todo/format";
import type { Dailies, Daily, DailyInput } from "@/lib/tasks/todo/types";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const EVERY_DAY = [1, 2, 3, 4, 5, 6, 7];
const FULL = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short" });
const LETTER = new Intl.DateTimeFormat("en-GB", { weekday: "narrow" });
const input =
  "h-11 w-full min-w-0 rounded-[10px] border border-[#e6e6ea] bg-white px-3 text-sm outline-none focus:border-stone-400 md:h-9 dark:border-zinc-700 dark:bg-zinc-900";
const box = "overflow-hidden rounded-xl bg-white divide-y divide-[#f0f0f3] dark:divide-zinc-800 dark:bg-zinc-950";
const link = "min-h-11 px-1 text-xs font-medium md:min-h-0";
const noop = () => {};

const withCheck = (data: Dailies, id: string, day: string, done: boolean): Dailies => ({
  ...data,
  items: data.items.map((item) =>
    item.id === id
      ? { ...item, week: item.week.map((d) => (d.date === day ? { ...d, status: done ? "done" : "open" } : d)) }
      : item,
  ),
});

const describeDays = (weekdays: number[]) =>
  weekdays.length === 7 ? "Every day" : weekdays.map((d) => DAYS[d - 1]).join(", ");

/** Tiny everyday things and habits: ticked off here, counted apart from the tasks. */
export function DailyCard() {
  const [data, setData] = useState<Dailies | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [managing, setManaging] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  // Only the newest load may update the screen, and none while ticks still wait for the server.
  const latestLoad = useRef(0);
  const pending = useRef(0);
  // Ticks are saved one after another, in click order.
  const queue = useRef<Promise<void>>(Promise.resolve());

  const reload = useCallback(async () => {
    const load = ++latestLoad.current;
    const fresh = await todoApi.dailies();
    if (load === latestLoad.current && pending.current === 0) setData(fresh);
  }, []);

  const load = useCallback(() => {
    setLoadError(null);
    return reload().catch((e: Error) => setLoadError(`Could not load your daily things: ${e.message}`));
  }, [reload]);

  useEffect(() => {
    let current = true;
    reload().catch((e: Error) => current && setLoadError(`Could not load your daily things: ${e.message}`));
    return () => {
      current = false;
    };
  }, [reload]);

  async function check(item: Daily, day: string, done: boolean) {
    setError(null);
    setData((d) => d && withCheck(d, item.id, day, done));
    pending.current += 1;
    const run = queue.current.then(() => todoApi.checkDaily(item.id, day, done));
    queue.current = run.then(noop, noop);
    let failed = false;
    try {
      await run;
    } catch (e) {
      failed = true;
      setData((d) => d && withCheck(d, item.id, day, !done));
      setError((e as Error).message);
    } finally {
      pending.current -= 1;
    }
    // Brings the new streak and percentage.
    if (pending.current === 0) await reload().catch((e: Error) => failed || setError(e.message));
  }

  /** Saves a change to the list; false when it failed. */
  async function change(action: () => Promise<unknown>): Promise<boolean> {
    setError(null);
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
    setEditing(null);
    setDeleting(null);
    await reload().catch((e: Error) => setError(e.message));
    return true;
  }

  const items = data?.items ?? [];
  const due = items.flatMap((item) => {
    const status = item.week.at(-1)!.status;
    return status === "off" ? [] : [{ item, done: status === "done" }];
  });
  const empty = data !== null && items.length === 0;

  return (
    <section aria-label="Daily" aria-busy={!data && !loadError} className={`flex flex-col gap-3 p-4 ${card}`}>
      <header className="flex items-baseline gap-2 px-1">
        <h2 className={sectionTitle}>Daily</h2>
        <span className={`ml-auto ${meta}`}>
          {due.length > 0 && `${due.filter((d) => d.done).length} of ${due.length} today`}
        </span>
        {items.length > 0 && (
          <button
            type="button"
            aria-label={managing ? "Finish editing daily things" : "Edit daily things"}
            onClick={() => {
              setManaging((m) => !m);
              setEditing(null);
              setDeleting(null);
            }}
            className={`${link} text-stone-800 hover:underline dark:text-zinc-200`}
          >
            {managing ? "Done" : "Edit"}
          </button>
        )}
      </header>

      {loadError && (
        <div className="flex flex-col items-start gap-2 px-1">
          <p role="alert" className="text-sm text-red-600">{loadError}</p>
          <button type="button" onClick={load} className={secondary}>
            Try again
          </button>
        </div>
      )}
      {error && <p role="alert" className="px-1 text-sm text-red-600">{error}</p>}
      {empty && (
        <p className={`px-1 ${meta}`}>
          Small things to tick off every day, like taking your pills or no sweets. They don&apos;t count in your task statistics.
        </p>
      )}

      {data && !managing && items.length > 0 && (
        <>
          {due.length > 0 ? (
            <ul aria-label="Today" className={box}>
              {due.map(({ item, done }) => (
                <li key={item.id}>
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={done}
                    aria-label={item.title}
                    onClick={() => check(item, data.today, !done)}
                    className="flex min-h-11 w-full items-center gap-3 px-3 py-2 text-left hover:bg-[#fafafb] dark:hover:bg-zinc-800/50"
                  >
                    <span
                      aria-hidden
                      className={`flex size-[22px] shrink-0 items-center justify-center rounded-full border-2 text-white ${
                        done ? "border-[#34c38f] bg-[#34c38f]" : "border-[#c7c7cc]"
                      }`}
                    >
                      {done && (
                        <svg viewBox="0 0 16 16" className="size-3">
                          <path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      )}
                    </span>
                    <span
                      className={`min-w-0 text-sm font-medium break-words ${
                        done ? "text-[#6e6e73] line-through dark:text-zinc-400" : "text-stone-900 dark:text-zinc-100"
                      }`}
                    >
                      {item.title}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className={`px-1 ${meta}`}>Nothing due today.</p>
          )}

          <div role="group" aria-label="Last 7 days" className="flex flex-col gap-2 px-1">
            <h3 className={`font-medium ${meta}`}>Last 7 days</h3>
            <ul className="flex flex-col gap-2.5">
              {items.map((item) => (
                <li key={item.id} aria-label={item.title}>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-[13px] text-stone-800 dark:text-zinc-200">{item.title}</span>
                    <span className={`shrink-0 tabular-nums ${meta}`}>
                      {item.streak}-day streak
                      {item.rate !== null && <span title="Done in the last 30 days"> · {Math.round(item.rate * 100)}%</span>}
                    </span>
                  </div>
                  <div className="grid grid-cols-7">
                    {item.week.map((d) => {
                      const label = `${item.title}, ${FULL.format(parseDay(d.date))}`;
                      const letter = LETTER.format(parseDay(d.date));
                      return d.status === "off" ? (
                        <span
                          key={d.date}
                          title={`${label}: not due`}
                          className="flex h-11 items-center justify-center text-[11px] text-[#b5b5ba] md:h-8 dark:text-zinc-600"
                        >
                          <span aria-hidden>{letter}</span>
                          <span className="sr-only">{label}: not due</span>
                        </span>
                      ) : (
                        <button
                          key={d.date}
                          type="button"
                          aria-pressed={d.status === "done"}
                          aria-label={`${label}, ${d.status === "done" ? "done" : "not done"}`}
                          title={`${label}: ${d.status === "done" ? "done" : "not done"}`}
                          onClick={() => check(item, d.date, d.status !== "done")}
                          className="group flex h-11 items-center justify-center md:h-8"
                        >
                          <span
                            className={`flex size-6 items-center justify-center rounded-full text-[11px] font-semibold group-hover:ring-2 group-hover:ring-[#34c38f]/40 ${
                              d.status === "done"
                                ? "bg-[#34c38f] text-[#0d3b2a]"
                                : "border border-[#c7c7cc] bg-white text-[#6e6e73] dark:border-zinc-600 dark:bg-zinc-950 dark:text-zinc-400"
                            }`}
                          >
                            {letter}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}

      {data && managing && items.length > 0 && (
        <ul aria-label="Daily things" className={box}>
          {items.map((item) => (
            <li key={item.id} className="px-3 py-2">
              {editing === item.id ? (
                <DailyForm
                  item={item}
                  onSave={(value) => change(() => todoApi.updateDaily(item.id, value))}
                  onCancel={() => setEditing(null)}
                />
              ) : deleting === item.id ? (
                <div className="flex flex-col gap-2 py-1">
                  <p className="text-sm text-stone-800 dark:text-zinc-200">Delete “{item.title}” and its history?</p>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => change(() => todoApi.deleteDaily(item.id))} className={primary}>
                      Delete
                    </button>
                    <button type="button" onClick={() => setDeleting(null)} className={secondary}>
                      Keep
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-stone-900 dark:text-zinc-100">{item.title}</p>
                    <p className={meta}>{describeDays(item.weekdays)}</p>
                  </div>
                  <button
                    type="button"
                    aria-label={`Edit ${item.title}`}
                    onClick={() => {
                      setEditing(item.id);
                      setDeleting(null);
                    }}
                    className={`${link} text-stone-800 hover:underline dark:text-zinc-200`}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${item.title}`}
                    onClick={() => {
                      setDeleting(item.id);
                      setEditing(null);
                    }}
                    className={`${link} text-[#d63a50] hover:underline dark:text-[#ff8a7d]`}
                  >
                    Delete
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {data && (managing || empty) && !editing && <DailyForm onSave={(value) => change(() => todoApi.createDaily(value))} />}
    </section>
  );
}

/** Adds a daily thing, or edits `item`. `onSave` answers whether it worked. */
function DailyForm({
  item,
  onSave,
  onCancel,
}: {
  item?: Daily;
  onSave: (value: DailyInput) => Promise<boolean>;
  onCancel?: () => void;
}) {
  const [title, setTitle] = useState(item?.title ?? "");
  const [weekdays, setWeekdays] = useState(item?.weekdays ?? EVERY_DAY);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return setError("Enter a name.");
    if (weekdays.length === 0) return setError("Pick at least one day.");
    setError(null);
    setSaving(true);
    const saved = await onSave({ title: title.trim(), weekdays });
    setSaving(false);
    if (saved && !item) {
      setTitle("");
      setWeekdays(EVERY_DAY);
    }
  }

  const toggle = (day: number) =>
    setWeekdays((w) => (w.includes(day) ? w.filter((d) => d !== day) : [...w, day].sort()));

  return (
    <form onSubmit={submit} noValidate aria-label={item ? `Edit ${item.title}` : "New daily thing"} className="flex flex-col gap-2 py-1">
      <input
        aria-label="Name"
        placeholder="e.g. Drink 2 l of water"
        value={title}
        maxLength={200}
        onChange={(e) => setTitle(e.target.value)}
        className={input}
      />
      <div role="group" aria-label="Due on" className="grid grid-cols-7 gap-1">
        {DAYS.map((name, i) => (
          <button
            key={name}
            type="button"
            aria-pressed={weekdays.includes(i + 1)}
            onClick={() => toggle(i + 1)}
            className="h-11 rounded-lg border border-[#e6e6ea] bg-white text-[11px] font-medium text-[#6e6e73] aria-pressed:border-transparent aria-pressed:bg-stone-800 aria-pressed:text-white md:h-8 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400 dark:aria-pressed:bg-zinc-100 dark:aria-pressed:text-zinc-900"
          >
            {name}
          </button>
        ))}
      </div>
      {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={saving} className={primary}>
          {item ? "Save" : "Add"}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel} className={secondary}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
