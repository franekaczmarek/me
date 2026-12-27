"use client";

import { useEffect, useRef, useState } from "react";
import type { AbsenceKind, DayOff } from "@/lib/tasks/calendar/api";
import { dayOffOn } from "@/lib/tasks/calendar/daysOff";
import { formatTime, longDay } from "@/lib/tasks/calendar/format";
import {
  billItems,
  type CalendarItem,
  isTimedSingleDay,
  labelStart, layoutDay,
  MINUTES_PER_DAY,
  minutesOf,
  type Placed,
  SNAP,
  snap,
  taskItems,
  taskOf,
  timedTasks,
  timeOf,
  weekSegments,
} from "@/lib/tasks/calendar/grid";
import { clock, KINDS, TICKED } from "@/lib/tasks/calendar/plan";
import type { Bill, DayBlock, Occurrence, PlanDay } from "@/lib/tasks/calendar/types";
import { darken, lighten, withAlpha } from "@/lib/colors";
import type { Task } from "@/lib/tasks/todo/types";
import { useIsOver } from "@/components/tasks/todo/dnd";
import { PRIORITY_COLOR } from "@/components/tasks/todo/TaskRow";
import { DayOffMenu } from "./DayOffMenu";
import type { EventDefaults } from "./EventForm";
import { Item } from "./MonthView";

/** Pixels per hour. */
export const HOUR_PX = 48;
const PX = HOUR_PX / 60;
/** Pointer travel (px) before a press becomes a drag. */
const THRESHOLD = 4;
const SHORT_WEEKDAY = new Intl.DateTimeFormat("en-GB", { weekday: "short" });
const HOURS = Array.from({ length: 24 }, (_, h) => h);

export type TimeChange = { date: string; start: number; end: number };

type Props = {
  days: string[];
  today: string;
  occurrences: Occurrence[];
  tasks: Task[];
  bills: Bill[];
  daysOff: DayOff[];
  /** Days of the week plan to draw behind the events. */
  planDays?: PlanDay[];
  onOpenBlock?: (day: string, block: DayBlock) => void;
  /** A block of the plan was dragged (it stays on its day). */
  onMoveBlock?: (day: string, block: DayBlock, times: { start: number; end: number }) => void;
  /** Work hours, minutes from midnight: shaded outside, scrolled to on open. */
  workStart: number;
  workEnd: number;
  onCreate: (defaults: EventDefaults) => void;
  onOpen: (occurrence: Occurrence) => void;
  /** A timed event was dragged (moved or resized). */
  onMove: (occurrence: Occurrence, change: TimeChange) => void;
  onToggleTask: (task: Task) => void;
  onOpenTask: (task: Task) => void;
  onOpenBill: (bill: Bill) => void;
  onCheckBlock?: (day: string, block: DayBlock) => void;
  /** A task with an hour was dragged; a new length comes only from its bottom edge. */
  onMoveTask?: (task: Task, change: TimeChange, resized: boolean) => void;
  onShowDay?: (day: string) => void;
  onSetDayOff: (day: string, kind: AbsenceKind | null) => void;
};

type Session = {
  kind: "create" | "move" | "resize";
  x: number;
  y: number;
  lastX: number;
  lastY: number;
  moved: boolean;
  dayIndex: number;
  /** What is dragged: its times, the grid it snaps to, whether it can change its day. */
  from?: { start: number; end: number };
  step?: number;
  stays?: boolean;
  onDrop?: (change: TimeChange) => void;
  el?: HTMLElement;
  result?: TimeChange;
  frame: number;
};

const nowMinutes = () => {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
};

export function TimeGrid(props: Props) {
  const { days, today, occurrences, tasks, bills, daysOff, workStart, workEnd, onCreate, onOpen, onMove, onToggleTask, onOpenTask, onOpenBill, onShowDay, onSetDayOff, planDays, onOpenBlock, onMoveBlock, onCheckBlock, onMoveTask } = props;
  const scroller = useRef<HTMLDivElement>(null);
  const columns = useRef<(HTMLDivElement | null)[]>([]);
  const ghost = useRef<HTMLDivElement>(null);
  const session = useRef<Session | null>(null);
  const cleanup = useRef<() => void>(() => {});
  const [now, setNow] = useState(nowMinutes);

  useEffect(() => {
    const timer = setInterval(() => setNow(nowMinutes()), 60_000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => () => cleanup.current(), []);

  // Open at the start of the work day.
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = Math.max(0, (workStart - 60) * PX - 8);
  }, [workStart]);

  const allDay: CalendarItem[] = [...occurrences.filter((o) => !isTimedSingleDay(o)), ...billItems(bills), ...taskItems(tasks.filter((t) => !t.planned_time))];
  const segments = weekSegments(days, allDay);
  const lanes = segments.reduce((n, s) => Math.max(n, s.lane + 1), 0);
  const template = { gridTemplateColumns: `3.5rem repeat(${days.length}, minmax(0, 1fr))` };
  const dayOff = (day: string) => dayOffOn(daysOff, day);

  // --- pointer interactions: positions are applied straight to the DOM once per frame ---

  const minuteAt = (clientY: number) => {
    const rect = columns.current[0]!.getBoundingClientRect();
    return (clientY - rect.top) / PX;
  };
  const dayAt = (clientX: number) => {
    const rects = columns.current.map((c) => c!.getBoundingClientRect());
    const i = rects.findIndex((r) => clientX < r.right);
    return i === -1 ? rects.length - 1 : i;
  };

  function render(s: Session) {
    s.frame = 0;
    if (s.kind === "create") {
      const a = snap(minuteAt(s.y), SNAP);
      const b = snap(minuteAt(s.lastY), SNAP);
      const start = Math.max(0, Math.min(a, b));
      const end = Math.min(MINUTES_PER_DAY, Math.max(a, b, start + SNAP));
      s.result = { date: days[s.dayIndex], start, end };
      const col = columns.current[s.dayIndex]!;
      const g = ghost.current!;
      g.style.display = "block";
      g.style.top = `${start * PX}px`;
      g.style.height = `${(end - start) * PX}px`;
      g.style.left = `${col.offsetLeft + 2}px`;
      g.style.width = `${col.offsetWidth - 4}px`;
      g.textContent = `${timeOf(start)} – ${timeOf(end)}`;
      return;
    }
    const p = s.from!;
    const step = s.step ?? SNAP;
    const realEnd = p.end;
    const length = realEnd - p.start;
    const dy = (s.lastY - s.y) / PX;
    let start = p.start;
    let end = realEnd;
    let dayIndex = s.dayIndex;
    if (s.kind === "move") {
      start = Math.max(0, Math.min(MINUTES_PER_DAY - length, snap(p.start + dy, step)));
      end = start + length;
      dayIndex = s.stays ? s.dayIndex : dayAt(s.lastX);
      const dx = columns.current[dayIndex]!.offsetLeft - columns.current[s.dayIndex]!.offsetLeft;
      s.el!.style.transform = `translate3d(${dx}px, ${(start - p.start) * PX}px, 0)`;
    } else {
      end = Math.max(start + step, Math.min(MINUTES_PER_DAY, snap(realEnd + dy, step)));
      s.el!.style.height = `${Math.max(end - start, s.stays ? step : 20) * PX - 2}px`;
    }
    s.result = { date: days[dayIndex], start, end };
    const label = s.el!.querySelector<HTMLElement>("[data-time]");
    if (label) label.textContent = `${timeOf(start)} – ${timeOf(end)}`;
  }

  function begin(e: React.PointerEvent, s: Omit<Session, "x" | "y" | "lastX" | "lastY" | "moved" | "frame">) {
    if (e.button !== 0) return;
    const state: Session = { ...s, x: e.clientX, y: e.clientY, lastX: e.clientX, lastY: e.clientY, moved: false, frame: 0 };
    session.current = state;
    // Put back when the drag ends: React only writes a height that changed.
    const height = state.el?.style.height ?? "";

    const move = (ev: PointerEvent) => {
      state.lastX = ev.clientX;
      state.lastY = ev.clientY;
      if (!state.moved && Math.hypot(ev.clientX - state.x, ev.clientY - state.y) < THRESHOLD) return;
      state.moved = true;
      if (!state.frame) state.frame = requestAnimationFrame(() => render(state));
    };
    const end = (ev: PointerEvent) => {
      if (state.frame) cancelAnimationFrame(state.frame);
      const cancelled = ev.type === "pointercancel";
      if (state.moved && !cancelled) render(state);
      cleanup.current();
      if (cancelled) return;
      if (state.kind === "create") {
        const start = Math.max(0, Math.min(MINUTES_PER_DAY - 60, Math.floor(minuteAt(state.y) / 30) * 30));
        const range = state.moved && state.result ? state.result : { date: days[state.dayIndex], start, end: start + 60 };
        onCreate({ date: range.date, startTime: timeOf(range.start), endTime: timeOf(range.end) });
        return;
      }
      if (!state.moved || !state.result) return; // a plain click opens the event
      const p = state.from!;
      const r = state.result;
      // The click that ends a drag must not open the event.
      const swallow = (click: MouseEvent) => {
        click.stopPropagation();
        click.preventDefault();
      };
      window.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 0);
      if (r.date !== days[state.dayIndex] || r.start !== p.start || r.end !== p.end) state.onDrop?.(r);
    };

    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    cleanup.current = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      if (ghost.current) ghost.current.style.display = "none";
      if (state.el) {
        state.el.style.transform = "";
        state.el.style.height = height;
      }
      session.current = null;
      cleanup.current = () => {};
    };
  }

  return (
    <div
      role="grid"
      aria-label={days.length === 1 ? "Day" : "Week"}
      className="flex flex-1 flex-col overflow-hidden rounded-[14px] border border-[#ececf0] bg-white [--grid-line:#f0f0f3] dark:border-zinc-800 dark:bg-zinc-900 dark:[--grid-line:#27272a]"
    >
      {/* Day headers */}
      <div role="row" className="grid border-b border-[#f0f0f3] dark:border-zinc-800" style={template}>
        <div />
        {days.map((day) => {
          const off = dayOff(day);
          return (
            <div role="columnheader" key={day} aria-label={longDay(day)} className={`flex flex-col items-center gap-0.5 py-2 ${off ? "bg-[#f2c14e]/10" : ""}`}>
              <span className="text-[11px] font-semibold tracking-wide text-[#6e6e73] uppercase dark:text-zinc-400">{SHORT_WEEKDAY.format(new Date(`${day}T12:00:00`))}</span>
              <button
                type="button"
                aria-label={`Show ${longDay(day)}`}
                onClick={() => onShowDay?.(day)}
                className={`grid size-8 place-items-center rounded-full text-base transition hover:bg-stone-100 dark:hover:bg-zinc-800 ${
                  day === today ? "bg-[#ff6b57] font-semibold text-white hover:bg-[#f25a46] dark:hover:bg-[#f25a46]" : "text-stone-800 dark:text-zinc-200"
                }`}
              >
                {Number(day.slice(8))}
              </button>
              <DayOffMenu day={longDay(day)} off={off} compact onChange={(kind) => onSetDayOff(day, kind)} />
            </div>
          );
        })}
      </div>

      {/* All-day row */}
      <div role="row" aria-label="All day" className="grid border-b border-[#f0f0f3] dark:border-zinc-800" style={template}>
        <div className="self-center pr-2 text-right text-[10px] text-[#6e6e73] dark:text-zinc-400">all-day</div>
        <div className="relative" style={{ gridColumn: `2 / span ${days.length}` }}>
          <div className="absolute inset-0 grid" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}>
            {days.map((day) => (
              <AllDayCell key={day} day={day} onClick={() => onCreate({ date: day })} />
            ))}
          </div>
          <div
            className="pointer-events-none relative grid py-1"
            style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${Math.max(lanes, 1)}, 1.4rem)` }}
          >
            {segments.map((s) => (
              <Item key={`${s.occurrence.id}-${s.occurrence.occurrence_date}`} segment={s} rowOffset={1} onOpen={onOpen} onToggleTask={onToggleTask} onOpenTask={onOpenTask} onOpenBill={onOpenBill} />
            ))}
          </div>
        </div>
      </div>

      {/* Hours */}
      <div ref={scroller} className="h-[32rem] overflow-y-auto overscroll-contain md:h-[calc(100vh-17rem)] md:min-h-[24rem]">
        <div className="relative grid" style={{ ...template, height: 24 * HOUR_PX }}>
          <div className="relative">
            {HOURS.slice(1).map((h) => (
              <span key={h} className="absolute right-2 -translate-y-1/2 text-[10px] text-[#6e6e73] dark:text-zinc-400 tabular-nums" style={{ top: h * HOUR_PX }}>
                {String(h).padStart(2, "0")}:00
              </span>
            ))}
          </div>
          {days.map((day, dayIndex) => {
            const placed = layoutDay([...occurrences, ...timedTasks(tasks)].filter((o) => o.start_date === day));
            const off = dayOff(day);
            const plan = planDays?.find((d) => d.date === day);
            return (
              <div
                key={day}
                ref={(el) => {
                  columns.current[dayIndex] = el;
                }}
                data-col-day={day}
                data-drop-date={day}
                data-drop-hours
                aria-label={`Hours of ${longDay(day)}`}
                onPointerDown={(e) => {
                  if (e.target === e.currentTarget) begin(e, { kind: "create", dayIndex });
                }}
                className={`relative cursor-cell touch-pan-y border-l border-[#f0f0f3] select-none dark:border-zinc-800 ${off ? "bg-[#f2c14e]/5" : ""}`}
                style={{
                  backgroundImage: "linear-gradient(to bottom, var(--grid-line) 1px, transparent 1px)",
                  backgroundSize: `100% ${HOUR_PX}px`,
                }}
              >
                <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 bg-stone-500/[0.035] dark:bg-black/20" style={{ height: workStart * PX }} />
                <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 bg-stone-500/[0.035] dark:bg-black/20" style={{ top: workEnd * PX }} />
                {plan?.blocks.map((b) => (
                  <PlanBlock
                    key={b.block_id ?? b.override_id}
                    block={b}
                    labelAt={labelStart(b.start_min, b.end_min, placed, LABEL_PX / PX)}
                    onOpen={() => onOpenBlock?.(day, b)}
                    onCheck={onCheckBlock && TICKED.includes(b.kind) ? () => onCheckBlock(day, b) : undefined}
                    onPress={(e, kind, el) =>
                      begin(e, { kind, dayIndex, el, from: { start: b.start_min, end: b.end_min }, step: 5, stays: true, onDrop: (r) => onMoveBlock?.(day, b, r) })
                    }
                  />
                ))}
                {placed.map((p) => {
                  const task = taskOf(p.occurrence);
                  const press = (e: React.PointerEvent, kind: "move" | "resize", el: HTMLElement) =>
                    begin(e, {
                      kind,
                      dayIndex,
                      el,
                      from: { start: p.start, end: minutesOf(p.occurrence.end_time!) },
                      onDrop: (r) => (task ? onMoveTask?.(task, r, kind === "resize") : onMove(p.occurrence, r)),
                    });
                  const key = `${p.occurrence.id}-${p.occurrence.occurrence_date}`;
                  return task ? (
                    <TimedTaskBox key={key} placed={p} task={task} onToggle={onToggleTask} onOpen={onOpenTask} onPress={press} />
                  ) : (
                    <TimedEvent key={key} placed={p} onOpen={onOpen} onPress={press} />
                  );
                })}
                {day === today && (
                  <div aria-label="Now" className="pointer-events-none absolute inset-x-0 z-10 h-0.5 bg-[#ff6b57]" style={{ top: now * PX }}>
                    <span className="absolute -top-[5px] -left-[5px] size-3 rounded-full bg-[#ff6b57]" />
                  </div>
                )}
              </div>
            );
          })}
          <div
            ref={ghost}
            aria-hidden
            data-testid="new-event-ghost"
            className="pointer-events-none absolute z-20 hidden rounded-xl border-2 border-dashed border-[#ff7a6b] bg-[#ff6b57]/15 px-2 py-1 text-[11px] font-semibold text-[#b8483b] dark:text-[#ffb3a9]"
          />
        </div>
      </div>
    </div>
  );
}

/** A day of the all-day row: click to add an all-day event; tasks can be dropped on it. */
function AllDayCell({ day, onClick }: { day: string; onClick: () => void }) {
  const isOver = useIsOver(day);
  return (
    <div
      data-all-day={day}
      data-drop-date={day}
      aria-hidden
      onClick={onClick}
      className={`cursor-pointer border-l border-[#f0f0f3] hover:bg-stone-50/80 dark:border-zinc-800 dark:hover:bg-zinc-800/40 ${
        isOver ? "!bg-[#fff1ec] ring-2 ring-[#ffa36c] ring-inset dark:!bg-[#2d211b]" : ""
      }`}
    />
  );
}

/** Height of the row with a block's name and tick. */
const LABEL_PX = 16;

type PlanBlockProps = {
  block: DayBlock;
  /** Where its name goes (minutes from midnight), so that events and tasks on it don't cover it. */
  labelAt: number;
  onOpen: () => void;
  onCheck?: () => void;
  onPress: (e: React.PointerEvent, kind: "move" | "resize", el: HTMLElement) => void;
};

/**
 * A block of the week plan: pale, behind the events. Only its name and bottom edge can be grabbed,
 * so pressing anywhere else on it still creates an event.
 */
function PlanBlock({ block: b, labelAt, onOpen, onCheck, onPress }: PlanBlockProps) {
  const { color, label } = KINDS[b.kind];
  const height = (b.end_min - b.start_min) * PX - 1;
  // Sleep over midnight is two blocks: it is changed in the plan, not dragged.
  const draggable = b.kind !== "sleep" && !b.done;
  const press = (kind: "move" | "resize") => (e: React.PointerEvent) => {
    if (e.pointerType === "touch" || !draggable) return;
    e.preventDefault();
    onPress(e, kind, (e.currentTarget as HTMLElement).closest<HTMLElement>("[data-plan-block]")!);
  };
  const row = Math.min(height, LABEL_PX);
  return (
    <div
      data-plan-block={b.kind}
      className="@container pointer-events-none absolute inset-x-0.5 overflow-hidden rounded-md border-l-2"
      style={{ top: b.start_min * PX, height, background: withAlpha(color, 0.11), borderColor: withAlpha(color, 0.7), willChange: "transform" }}
    >
      <div className="flex items-center" style={{ height: row, marginTop: (labelAt - b.start_min) * PX }}>
        {onCheck && (
          <button
            type="button"
            role="checkbox"
            aria-checked={!!b.done}
            aria-label={`${b.done ? "Not done" : "Done"}: ${b.title}, ${clock(b.start_min)}`}
            onClick={onCheck}
            className="pointer-events-auto relative ml-1 grid size-3 shrink-0 place-items-center rounded-full border-[1.5px] text-[7px] leading-none text-white after:absolute after:-inset-1"
            style={{ borderColor: color, background: b.done ? "#34c38f" : undefined }}
          >
            {b.done && "✓"}
          </button>
        )}
        <button
          type="button"
          aria-label={`${b.title}, ${clock(b.start_min)} – ${clock(b.end_min)}, ${label} in your plan`}
          onClick={onOpen}
          onPointerDown={press("move")}
          style={{ height: row, "--label": darken(color, 0.55), "--label-dark": lighten(color, 0.35) } as React.CSSProperties}
          className={`pointer-events-auto flex min-w-0 items-center gap-1 rounded px-1 text-left text-[10px] leading-none font-medium text-(--label) select-none hover:underline dark:text-(--label-dark) ${draggable ? "cursor-grab active:cursor-grabbing" : ""}`}
        >
          <span className={`truncate ${b.done ? "line-through opacity-70" : ""}`}>{b.title}</span>
          <span data-time className="hidden shrink-0 opacity-75 @[6.5rem]:inline">
            {clock(b.start_min)}
          </span>
          {b.override_id && <span aria-hidden>•</span>}
        </button>
      </div>
      {draggable && height > 24 && <span aria-hidden data-resize onPointerDown={press("resize")} className="pointer-events-auto absolute inset-x-0 bottom-0 h-1.5 cursor-ns-resize" />}
    </div>
  );
}

type TimedTaskProps = {
  placed: Placed;
  task: Task;
  onToggle: (task: Task) => void;
  onOpen: (task: Task) => void;
  onPress: (e: React.PointerEvent, kind: "move" | "resize", el: HTMLElement) => void;
};

/** A to-do task at its hour: tick it off, open it, or drag it to another time. */
function TimedTaskBox({ placed: p, task, onToggle, onOpen, onPress }: TimedTaskProps) {
  const done = task.status === "done";
  const press = (kind: "move" | "resize") => (e: React.PointerEvent) => {
    if (e.pointerType === "touch" || done) return;
    e.preventDefault();
    onPress(e, kind, (e.currentTarget as HTMLElement).parentElement!);
  };
  return (
    <div
      data-timed-task={task.id}
      className={`absolute z-[1] flex items-start gap-1 overflow-hidden rounded-lg border border-dashed border-stone-400 bg-white pt-0.5 pl-0.5 text-[11px] leading-tight hover:z-[2] dark:border-zinc-500 dark:bg-zinc-900 ${done ? "opacity-60" : ""}`}
      style={{
        top: p.start * PX + 1,
        height: (p.end - p.start) * PX - 2,
        left: `calc(${(p.col / p.cols) * 100}% + 2px)`,
        width: `calc(${100 / p.cols}% - 4px)`,
        willChange: "transform",
      }}
    >
      <button
        type="button"
        role="checkbox"
        aria-checked={done}
        aria-label={`${done ? "Reopen" : "Complete"} ${task.title}`}
        onClick={() => onToggle(task)}
        className="grid size-3.5 shrink-0 place-items-center rounded-full border-[1.5px] text-[8px] text-white"
        style={{ borderColor: PRIORITY_COLOR[task.priority], background: done ? PRIORITY_COLOR[task.priority] : undefined }}
      >
        {done && "✓"}
      </button>
      <button
        type="button"
        aria-label={`Task: ${task.title}, ${formatTime(task.planned_time!)}`}
        onPointerDown={press("move")}
        onClick={() => onOpen(task)}
        className={`flex h-full min-w-0 flex-1 flex-col justify-start text-left font-medium select-none ${
          done ? "text-stone-500 line-through dark:text-zinc-400" : "cursor-grab text-stone-800 active:cursor-grabbing dark:text-zinc-100"
        }`}
      >
        <span className="block truncate">{task.title}</span>
        {p.end - p.start >= 45 && (
          <span data-time className="block truncate font-normal opacity-75">
            {formatTime(p.occurrence.start_time!)}
          </span>
        )}
      </button>
      {!done && <span aria-hidden data-resize onPointerDown={press("resize")} className="absolute inset-x-0 bottom-0 h-1.5 cursor-ns-resize" />}
    </div>
  );
}

type TimedEventProps = {
  placed: Placed;
  onOpen: (o: Occurrence) => void;
  onPress: (e: React.PointerEvent, kind: "move" | "resize", el: HTMLElement) => void;
};

function TimedEvent({ placed, onOpen, onPress }: TimedEventProps) {
  const { occurrence: o, start, end, col, cols } = placed;
  const times = `${formatTime(o.start_time!)} – ${formatTime(o.end_time!)}`;
  const short = end - start < 45;
  return (
    <button
      type="button"
      aria-label={`${o.title}, ${times}`}
      onClick={() => onOpen(o)}
      onPointerDown={(e) => {
        // Touch keeps scrolling the grid; mouse and pen drag the event.
        if (e.pointerType === "touch") return;
        e.preventDefault();
        onPress(e, "move", e.currentTarget);
      }}
      className="group absolute z-[1] flex cursor-grab touch-pan-y flex-col overflow-hidden rounded-xl border-l-[3px] px-2 py-0.5 text-left text-[11px] leading-tight text-(--label) shadow-[0_2px_8px_rgba(120,100,80,0.08)] select-none hover:z-[2] hover:brightness-[0.97] active:cursor-grabbing dark:text-(--label-dark)"
      style={
        {
          top: start * PX + 1,
          height: (end - start) * PX - 2,
          left: `calc(${(col / cols) * 100}% + 2px)`,
          width: `calc(${100 / cols}% - 4px)`,
          background: withAlpha(o.color, 0.2),
          borderColor: o.color,
          willChange: "transform",
          "--label": darken(o.color, 0.5),
          "--label-dark": lighten(o.color, 0.5),
        } as React.CSSProperties
      }
    >
      <span className={`truncate font-semibold ${short ? "inline" : "block"}`}>
        {o.household_id && <span aria-hidden title="Shared with the household">👥 </span>}
        {o.title}
        {short && <span data-time className="ml-1 font-normal opacity-75">{formatTime(o.start_time!)}</span>}
      </span>
      {!short && (
        <span data-time className="truncate opacity-75">
          {times}
        </span>
      )}
      {!short && o.location && <span className="truncate opacity-60">{o.location}</span>}
      <span
        aria-hidden
        data-resize
        onPointerDown={(e) => {
          if (e.pointerType === "touch") return;
          e.preventDefault();
          e.stopPropagation();
          onPress(e, "resize", e.currentTarget.parentElement as HTMLElement);
        }}
        className="absolute inset-x-0 bottom-0 h-2 cursor-ns-resize"
      />
    </button>
  );
}
