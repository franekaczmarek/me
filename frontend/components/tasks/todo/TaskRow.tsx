"use client";

import { MemberAvatar } from "@/components/MemberAvatar";
import { deadlineLabel, formatMinutes } from "@/lib/tasks/todo/format";
import type { Priority, Task } from "@/lib/tasks/todo/types";
import { useHousehold } from "@/lib/useHousehold";
import { useId } from "react";
import { DragHandle, useDrag } from "./dnd";

export const PRIORITY_COLOR: Record<Priority, string> = { high: "#ff7a6b", normal: "#56a8f5", low: "#4cc9a0" };

type Props = {
  task: Task;
  today: string;
  /** On a past day: offer moving it to today, back to the inbox, or marking it not done. */
  overdue?: boolean;
  onToggle: (task: Task) => void;
  onOpen: (task: Task) => void;
  onMove?: (task: Task, plannedDate: string | null) => void;
  onSkip?: (task: Task) => void;
};

const chip = "rounded-md px-2 py-1 text-[11px] font-medium whitespace-nowrap";

export function TaskRow({ task, today, overdue, onToggle, onOpen, onMove, onSkip }: Props) {
  const metaId = useId();
  const { dragging } = useDrag();
  const done = task.status === "done";
  const deadline = task.deadline && !done ? deadlineLabel(task.deadline, today) : null;
  const household = useHousehold();
  const member = (id: string | null | undefined) => household?.members.find((m) => m.user_id === id);
  const assignee = member(task.assignee_id);
  const doneBy = done ? member(task.completed_by) : undefined;

  const ring = done ? "#34c38f" : task.priority === "high" ? "#ff6b57" : "#c7c7cc";
  // The grey line under the title: where the task comes from, who it's for, when it's due.
  const metaParts: React.ReactNode[] = [];
  if (task.planned_time)
    metaParts.push(
      <span key="t" className="font-medium text-stone-700 tabular-nums dark:text-zinc-300">
        {task.planned_time.slice(0, 5)}
      </span>,
    );
  if (task.priority === "high" && !done) metaParts.push(<span key="p" className="font-medium text-[#d9472f] dark:text-[#ff8a7a]">High priority</span>);
  if (task.routine_id) metaParts.push(<span key="r" aria-label="Recurring" title="Recurring">↻ Routine</span>);
  if (task.fixed_day) metaParts.push(<span key="f" aria-label="Fixed to this day" title="Must happen this day">📌 Fixed day</span>);
  if (task.source_event_id) metaParts.push(<span key="e" aria-label="From a calendar event" title="Made for a calendar event">From calendar</span>);
  if (task.source_app === "budget")
    metaParts.push(
      <span key="b" aria-label="Bill from Budget" title="A bill or income from the Budget app: ticking it off records the payment" className="font-medium text-[#1f7a52] dark:text-[#5fd39a]">
        Budget
      </span>,
    );
  if (task.source_mail_id) metaParts.push(<span key="m" aria-label="From an email" title="Made from an email (see its notes)">From email</span>);
  if (deadline)
    metaParts.push(
      <span key="d" className={deadline.urgent ? "font-medium text-[#d9472f] dark:text-[#ff8a7a]" : undefined}>
        {deadline.text}
      </span>,
    );
  if (doneBy && !doneBy.is_me) metaParts.push(<span key="by">by {doneBy.name}</span>);

  return (
    <li
      data-task-id={task.id}
      className={`group flex items-center gap-3 py-2.5 pr-4 pl-1.5 transition-colors hover:bg-[#fafafb] dark:hover:bg-zinc-800/50 ${
        dragging?.id === task.id ? "opacity-40" : ""
      }`}
    >
      {!done && <DragHandle task={task} />}
      {done && <span className="w-3 shrink-0" />}
      <button
        type="button"
        role="checkbox"
        aria-checked={done}
        aria-label={`${done ? "Reopen" : "Complete"} ${task.title}`}
        onClick={() => onToggle(task)}
        className="flex size-[22px] shrink-0 items-center justify-center rounded-full border-2 text-white transition hover:scale-110"
        style={{ borderColor: ring, background: done ? ring : "transparent" }}
      >
        {done && (
          <svg viewBox="0 0 16 16" className="size-3" aria-hidden>
            <path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
      </button>

      <button
        type="button"
        onClick={() => onOpen(task)}
        aria-label={task.title}
        aria-describedby={metaParts.length > 0 ? metaId : undefined}
        className="min-w-0 flex-1 py-0.5 text-left"
      >
        <span
          className={`block truncate text-sm font-medium ${
            done ? "text-[#8e8e93] line-through dark:text-zinc-500" : "text-stone-900 dark:text-zinc-100"
          }`}
        >
          {task.title}
        </span>
        {metaParts.length > 0 && (
          <span id={metaId} className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-[#6e6e73] dark:text-zinc-400">
            {metaParts.map((part, i) => (
              <span key={i} className="flex items-center gap-1.5">
                {i > 0 && <span aria-hidden>·</span>}
                {part}
              </span>
            ))}
          </span>
        )}
      </button>

      {task.household_id &&
        (assignee ? (
          <MemberAvatar member={assignee} size="sm" title={`For ${assignee.is_me ? "me" : assignee.name}`} />
        ) : (
          <span role="img" aria-label="Shared, for anyone" title="Shared with the household, for anyone" className="text-sm">
            👥
          </span>
        ))}
      {task.duration_min && (
        <span className="text-xs whitespace-nowrap text-[#6e6e73] tabular-nums dark:text-zinc-400">
          {formatMinutes(task.duration_min)}
        </span>
      )}

      {overdue && onMove && task.status !== "done" && (
        <span className="flex gap-1">
          <button
            type="button"
            onClick={() => onMove(task, today)}
            className={`${chip} bg-white text-stone-700 ring-1 ring-[#e6e6ea] hover:bg-[#f7f7f9] dark:bg-zinc-900 dark:text-zinc-300 dark:ring-zinc-700`}
          >
            Move to today
          </button>
          <button
            type="button"
            onClick={() => onMove(task, null)}
            className={`${chip} bg-white text-stone-700 ring-1 ring-[#e6e6ea] hover:bg-[#f7f7f9] dark:bg-zinc-900 dark:text-zinc-300 dark:ring-zinc-700`}
          >
            To inbox
          </button>
          {onSkip && (
            <button
              type="button"
              onClick={() => onSkip(task)}
              aria-label={`Didn't do ${task.title}`}
              title="Mark as not done: it leaves the list and counts as missed"
              className={`${chip} bg-white text-[#d63a50] ring-1 ring-[#ffd6cf] hover:ring-[#ff6b57] dark:bg-zinc-900 dark:text-[#ff8a7d] dark:ring-[#5a2f2a]`}
            >
              Didn&apos;t do it
            </button>
          )}
        </span>
      )}
    </li>
  );
}
