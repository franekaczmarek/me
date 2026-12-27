"use client";

import Link from "next/link";
import { DayOffMenu } from "@/components/tasks/calendar/DayOffMenu";
import { ROUTES } from "@/lib/apps";
import type { AbsenceKind } from "@/lib/tasks/calendar/api";
import { dayTitle, formatMinutes } from "@/lib/tasks/todo/format";
import type { Day, Task } from "@/lib/tasks/todo/types";
import { useIsOver } from "./dnd";
import { QuickAdd } from "./QuickAdd";
import { TaskRow } from "./TaskRow";

type Props = {
  day: Day;
  today: string;
  onToggle: (task: Task) => void;
  onOpen: (task: Task) => void;
  onMove: (task: Task, plannedDate: string | null) => void;
  onSkip: (task: Task) => void;
  onAdd: (title: string, plannedDate: string) => Promise<void>;
  onSetDayOff: (day: string, kind: AbsenceKind | null) => void;
  ref?: React.Ref<HTMLElement>;
};

/** One day: name + date, how full it is, its tasks and a quick-add line. */
export function DayCard({ day, today, onToggle, onOpen, onMove, onSkip, onAdd, onSetDayOff, ref }: Props) {
  // Tasks marked not done leave the card at once.
  const tasks = day.tasks.filter((t) => t.status !== "missed");
  const { name, date } = dayTitle(day.date, today);
  // Events outside work hours take task time too.
  const used = day.planned_min + day.event_min;
  const over = used > day.capacity_min;
  const share = (minutes: number) => (day.capacity_min ? Math.min(1, minutes / day.capacity_min) : minutes ? 1 : 0);
  const eventFill = share(day.event_min);
  const taskFill = Math.min(1 - eventFill, share(day.planned_min));
  const done = tasks.filter((t) => t.status === "done").length;
  // Tasks can be dropped on today and later days, not on past ones.
  const isOver = useIsOver(day.date);

  return (
    <section
      ref={ref}
      aria-label={`${name}, ${date}`}
      data-day={day.date}
      data-drop-date={day.is_overdue ? undefined : day.date}
      className={`flex flex-col gap-2 rounded-2xl transition-[box-shadow,background-color] ${
        isOver ? "bg-[#fff1ec] ring-2 ring-[#ffb3a3] dark:bg-[#2d211b] dark:ring-[#8a4a3d]" : ""
      }`}
    >
      <header className="flex flex-wrap items-baseline justify-between gap-2 px-1">
        <div className="flex items-baseline gap-2">
          <h2 className={`text-[17px] font-semibold ${day.is_today ? "text-[#e8573f] dark:text-[#ff8a7a]" : "text-stone-900 dark:text-zinc-100"}`}>
            {name}
          </h2>
          <span className="text-[13px] text-[#6e6e73] dark:text-zinc-400">{date}</span>
          {day.is_overdue && (
            <span className="rounded-md bg-[#ff6b57] px-1.5 py-0.5 text-[11px] font-semibold text-white">Not done</span>
          )}
          {!day.is_overdue && (
            <DayOffMenu day={name} off={day.day_off} free={!day.is_work_day} onChange={(kind) => onSetDayOff(day.date, kind)} />
          )}
        </div>
        <div className="ml-auto flex items-center gap-2 text-xs text-[#6e6e73] dark:text-zinc-400">
          {tasks.length > 0 && (
            <span className="hidden sm:inline">
              {done}/{tasks.length} done
            </span>
          )}
          {!day.is_overdue && (
            <>
              <span
                className={over ? "font-semibold text-[#d9472f] dark:text-[#ff8a7a]" : undefined}
                title={day.event_min ? `Tasks ${formatMinutes(day.planned_min)} + events ${formatMinutes(day.event_min)}` : undefined}
              >
                {formatMinutes(used)} of {formatMinutes(day.capacity_min)}
              </span>
              <span
                role="meter"
                aria-label="Planned time"
                aria-valuemin={0}
                aria-valuemax={day.capacity_min}
                aria-valuenow={used}
                className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-[#ececf0] sm:flex dark:bg-zinc-800"
              >
                {eventFill > 0 && (
                  <span
                    data-testid="event-time"
                    className="block h-full transition-[width] duration-300"
                    style={{ width: `${eventFill * 100}%`, background: over ? "#ff6b57" : "#9b87f5" }}
                  />
                )}
                <span
                  className="block h-full rounded-r-full transition-[width] duration-300"
                  style={{ width: `${taskFill * 100}%`, background: over ? "#ff6b57" : "#34c38f" }}
                />
              </span>
            </>
          )}
        </div>
      </header>

      {day.events.length > 0 && (
        <ul aria-label="Events" className="flex flex-wrap gap-1.5 px-1">
          {day.events.map((event) => (
            <li key={event.id}>
              <Link
                href={ROUTES.calendar}
                aria-label={event.start_time ? `${event.title}, ${event.start_time.slice(0, 5)}` : event.title}
                title="Open the calendar"
                className="flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium text-stone-700 transition hover:brightness-95 dark:text-zinc-200"
                style={{ background: `${event.color}26` }}
              >
                <span className="size-1.5 rounded-full" style={{ background: event.color }} />
                {event.start_time && <span className="text-stone-500 tabular-nums dark:text-zinc-400">{event.start_time.slice(0, 5)}</span>}
                {event.household_id && <span aria-hidden title="Shared with the household">👥</span>}
                {event.title}
              </Link>
            </li>
          ))}
        </ul>
      )}

      <div
        className={`overflow-hidden rounded-[14px] border bg-white dark:bg-zinc-900 ${
          day.is_overdue ? "border-[#ffd6cf] dark:border-[#5a2f2a]" : "border-[#ececf0] dark:border-zinc-800"
        }`}
      >
        {tasks.length > 0 && (
          <ul className="divide-y divide-[#f0f0f3] dark:divide-zinc-800">
            {tasks.map((task) => (
              <TaskRow
                key={task.id}
                task={task}
                today={today}
                overdue={day.is_overdue}
                onToggle={onToggle}
                onOpen={onOpen}
                onMove={onMove}
                onSkip={onSkip}
              />
            ))}
          </ul>
        )}
        {!day.is_overdue && (
          <div className={tasks.length > 0 ? "border-t border-[#f0f0f3] dark:border-zinc-800" : undefined}>
            <QuickAdd label={`Add a task on ${name}`} onAdd={(title) => onAdd(title, day.date)} />
          </div>
        )}
      </div>
    </section>
  );
}
