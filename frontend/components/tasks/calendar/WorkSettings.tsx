"use client";

import { useEffect, useState } from "react";
import { Button, Message } from "@/components/ui";
import { type AbsenceKind, type DayOff, type WorkSchedule, calendarApi } from "@/lib/tasks/calendar/api";
import { dayOffIcon, dayOffName, KIND_OPTIONS } from "@/lib/tasks/calendar/daysOff";
import { formatMinutes, parseDay } from "@/lib/tasks/todo/format";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const RANGE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
const card =
  "rounded-2xl border border-[#e6e6ea] bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900";
const input =
  "rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-sm outline-none focus:border-stone-400 dark:border-zinc-700 dark:bg-zinc-900";

/** When you work and how much time you want for tasks (used to plan to-dos), plus days off. */
type DaysOffProps = {
  onChanged?: () => void;
  /** Sick days were added. */
  onSick?: (start: string, end: string) => void;
};

export function WorkSettings({ onChanged, onSick }: DaysOffProps) {
  return (
    <div className="flex flex-col gap-4">
      <ScheduleCard />
      <DaysOffCard onChanged={onChanged} onSick={onSick} />
    </div>
  );
}

function ScheduleCard() {
  const [schedule, setSchedule] = useState<WorkSchedule | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    // A late answer (StrictMode runs effects twice) must not overwrite edits made since.
    let current = true;
    calendarApi
      .schedule()
      .then((s) => current && setSchedule(s))
      .catch((e: Error) => current && setError(`Could not load your schedule: ${e.message}`));
    return () => {
      current = false;
    };
  }, []);

  if (!schedule) {
    return (
      <section aria-label="Work schedule" className={card}>
        {error ? <Message kind="error">{error}</Message> : <p className="text-sm text-[#6e6e73]">Loading…</p>}
      </section>
    );
  }

  // Functional updates: quick clicks in a row must each see the previous one.
  const set = (change: Partial<WorkSchedule> | ((s: WorkSchedule) => Partial<WorkSchedule>)) => {
    setInfo(null);
    setSchedule((s) => s && { ...s, ...(typeof change === "function" ? change(s) : change) });
  };
  const toggleDay = (d: number) =>
    set((s) => ({
      work_days: s.work_days.includes(d) ? s.work_days.filter((x) => x !== d) : [...s.work_days, d].sort(),
    }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!schedule) return;
    if (schedule.work_end.slice(0, 5) <= schedule.work_start.slice(0, 5)) {
      return setError("Work must end after it starts.");
    }
    setError(null);
    setPending(true);
    try {
      setSchedule(await calendarApi.saveSchedule(schedule));
      setInfo("Schedule saved.");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setPending(false);
    }
  }

  return (
    <section aria-label="Work schedule" className={card}>
      <form onSubmit={save} className="flex flex-col gap-4" noValidate>
        <h2 className="text-[17px] font-semibold text-stone-900 dark:text-zinc-100">Work schedule</h2>
        <p className="-mt-3 text-xs text-[#6e6e73] dark:text-zinc-400">On days with a week plan, the plan&apos;s chores time counts instead.</p>
        {error && <Message kind="error">{error}</Message>}
        {info && <Message kind="info">{info}</Message>}

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium text-stone-600 dark:text-zinc-300">Work days</legend>
          <div className="flex flex-wrap gap-1.5">
            {DAYS.map((name, i) => (
              <button
                key={name}
                type="button"
                aria-pressed={schedule.work_days.includes(i + 1)}
                onClick={() => toggleDay(i + 1)}
                className={`rounded-full px-3 py-1.5 text-sm font-medium transition ${
                  schedule.work_days.includes(i + 1)
                    ? "bg-[#56a8f5] text-white shadow-[0_4px_12px_rgba(86,168,245,0.35)]"
                    : "bg-stone-100 text-[#6e6e73] dark:bg-zinc-800 dark:text-zinc-400"
                }`}
              >
                {name}
              </button>
            ))}
          </div>
        </fieldset>

        <div className="flex items-center gap-2 text-sm text-stone-600 dark:text-zinc-300">
          <label className="flex items-center gap-2">
            From
            <input
              type="time"
              aria-label="Work starts"
              value={schedule.work_start.slice(0, 5)}
              onChange={(e) => set({ work_start: e.target.value })}
              className={input}
            />
          </label>
          <label className="flex items-center gap-2">
            to
            <input
              type="time"
              aria-label="Work ends"
              value={schedule.work_end.slice(0, 5)}
              onChange={(e) => set({ work_end: e.target.value })}
              className={input}
            />
          </label>
        </div>

        <TimeForTasks
          label="Time for tasks on a work day"
          minutes={schedule.task_minutes_workday}
          onChange={(m) => set({ task_minutes_workday: m })}
        />
        <TimeForTasks
          label="Time for tasks on a day off"
          minutes={schedule.task_minutes_day_off}
          onChange={(m) => set({ task_minutes_day_off: m })}
        />

        <Button type="submit" disabled={pending} className="self-start rounded-full">
          {pending ? "Saving…" : "Save schedule"}
        </Button>
      </form>
    </section>
  );
}

function TimeForTasks({ label, minutes, onChange }: { label: string; minutes: number; onChange: (m: number) => void }) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="flex justify-between text-stone-600 dark:text-zinc-300">
        {label}
        <span className="font-semibold text-stone-800 dark:text-zinc-100">{formatMinutes(minutes)}</span>
      </span>
      <input
        type="range"
        aria-label={label}
        min={0}
        max={720}
        step={15}
        value={minutes}
        onChange={(e) => onChange(Number(e.target.value))}
        className="accent-[#ff7a6b]"
      />
    </label>
  );
}

function DaysOffCard({ onChanged, onSick }: DaysOffProps) {
  const [daysOff, setDaysOff] = useState<DayOff[] | null>(null);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [label, setLabel] = useState("");
  const [kind, setKind] = useState<AbsenceKind>("day_off");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    calendarApi
      .daysOff()
      .then((d) => current && setDaysOff(d))
      .catch((e: Error) => current && setError(`Could not load days off: ${e.message}`));
    return () => {
      current = false;
    };
  }, []);

  async function run(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
      setDaysOff(await calendarApi.daysOff());
      onChanged?.();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!start) return setError("Choose the first day off.");
    const last = end || start;
    if (last < start) return setError("The last day can't be before the first one.");
    if (await run(() => calendarApi.addDayOff({ start_date: start, end_date: last, label: label.trim(), kind }))) {
      if (kind === "sick") onSick?.(start, last);
      setStart("");
      setEnd("");
      setLabel("");
      setKind("day_off");
    }
  }

  const span = (d: DayOff) =>
    d.start_date === d.end_date
      ? RANGE.format(parseDay(d.start_date))
      : `${RANGE.format(parseDay(d.start_date))} – ${RANGE.format(parseDay(d.end_date))}`;

  return (
    <section aria-label="Days off" className={card}>
      <h2 className="text-[17px] font-semibold text-stone-900 dark:text-zinc-100">Days off</h2>
      <p className="mt-1 text-xs text-[#6e6e73]">Leave and holidays get your day-off time for tasks, sick days none. Sick and unpaid days also lower the pay forecast in Budget.</p>
      {error && (
        <div className="mt-3">
          <Message kind="error">{error}</Message>
        </div>
      )}
      <ul className="mt-3 flex flex-col gap-1">
        {daysOff?.length === 0 && <li className="text-sm text-[#6e6e73]">No days off planned.</li>}
        {daysOff?.map((d) => (
          <li key={d.id} className="flex items-center gap-3 rounded-2xl bg-[#f2c14e]/10 px-3 py-2">
            <span aria-hidden>{dayOffIcon(d)}</span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-stone-800 dark:text-zinc-100">{dayOffName(d)}</p>
              <p className="text-xs text-[#6e6e73]">{span(d)}</p>
            </div>
            <button
              type="button"
              aria-label={`Remove ${dayOffName(d)} (${span(d)})`}
              onClick={() => run(() => calendarApi.deleteDayOff(d.id))}
              className="rounded-full px-2 text-stone-400 hover:bg-stone-100 hover:text-red-600 dark:hover:bg-zinc-800"
            >
              ×
            </button>
          </li>
        ))}
      </ul>
      <form onSubmit={add} noValidate className="mt-4 flex flex-col gap-2 rounded-2xl bg-stone-50 p-3 dark:bg-zinc-800/50">
        <input aria-label="What is it" placeholder="e.g. Summer vacation" value={label} maxLength={100} onChange={(e) => setLabel(e.target.value)} className={input} />
        <select aria-label="Kind of day off" value={kind} onChange={(e) => setKind(e.target.value as AbsenceKind)} className={input}>
          {KIND_OPTIONS.map((k) => (
            <option key={k.value} value={k.value}>
              {k.label}
            </option>
          ))}
        </select>
        <div className="flex flex-wrap items-center gap-2 text-sm text-stone-600 dark:text-zinc-300">
          <input type="date" aria-label="First day off" value={start} onChange={(e) => setStart(e.target.value)} className={input} />
          –
          <input type="date" aria-label="Last day off" value={end} min={start} onChange={(e) => setEnd(e.target.value)} className={input} />
        </div>
        <button
          type="submit"
          className="self-start rounded-full bg-stone-800 px-4 py-1.5 text-sm font-medium text-white transition hover:-translate-y-0.5 dark:bg-zinc-100 dark:text-zinc-900"
        >
          Add days off
        </button>
      </form>
    </section>
  );
}
