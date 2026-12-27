"use client";

import { Icon } from "@/components/Icon";
import { pageEyebrow, pageTitle, panel, primary, secondary } from "@/components/styles";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Message } from "@/components/ui";
import { type AbsenceKind, calendarApi, type DayOff } from "@/lib/tasks/calendar/api";
import { dayOffOn } from "@/lib/tasks/calendar/daysOff";
import { toInput } from "@/lib/tasks/calendar/events";
import { billAmount, formatTime, fullDay, longDay, monthTitle, weekTitle } from "@/lib/tasks/calendar/format";
import { addMonths, minutesOf, monthGrid, onDay, startOfMonth, startOfWeek, timeOf, withoutReminders } from "@/lib/tasks/calendar/grid";
import { blockKey } from "@/lib/tasks/calendar/plan";
import type { Bill, CalendarEvent, ChatMessage, ChatPreview, DayBlock, EventInput, Occurrence, PlanDay, Summary } from "@/lib/tasks/calendar/types";
import { localToday, todoApi } from "@/lib/tasks/todo/api";
import { completionTime } from "@/lib/tasks/todo/feed";
import { addDays, daysBetween } from "@/lib/tasks/todo/format";
import type { Task, TaskInput } from "@/lib/tasks/todo/types";
import { DragProvider } from "@/components/tasks/todo/dnd";
import { TaskForm } from "@/components/tasks/todo/TaskForm";
import { TaskRow } from "@/components/tasks/todo/TaskRow";
import { BalanceCard } from "./BalanceCard";
import { BillPanel } from "./BillPanel";
import { BlockPanel, type BlockTimes } from "./BlockPanel";
import { DayOffMenu } from "./DayOffMenu";
import { type EventDefaults, EventForm } from "./EventForm";
import { MonthView } from "./MonthView";
import { PlanChat } from "./PlanChat";
import { PlanDialog } from "./PlanDialog";
import { PlanUpdates } from "./PlanUpdates";
import { PrioritiesDialog } from "./PrioritiesDialog";
import { SummaryCard, UpcomingCard } from "./SideCards";
import { SmartEventAdd } from "./SmartEventAdd";
import { SlotsDialog } from "./SlotsDialog";
import { SuggestDialog } from "./SuggestDialog";
import { type TimeChange, TimeGrid } from "./TimeGrid";
import { WorkSettings } from "./WorkSettings";
import { useHousehold } from "@/lib/useHousehold";

type View = "month" | "week" | "day";
const VIEWS: { value: View; label: string }[] = [
  { value: "month", label: "Month" },
  { value: "week", label: "Week" },
  { value: "day", label: "Day" },
];
const VIEW_KEY = "me.calendar.view";
const PLAN_KEY = "me.calendar.plan";
/** Used until the work schedule loads (or if it can't). */
const DEFAULT_HOURS = { start: 9 * 60, end: 17 * 60 };

function savedView(): View {
  try {
    const v = localStorage.getItem(VIEW_KEY);
    return v === "week" || v === "day" ? v : "month";
  } catch {
    return "month";
  }
}

/** The plan is shown behind the events unless it was hidden. */
function savedShowPlan(): boolean {
  try {
    return localStorage.getItem(PLAN_KEY) !== "hidden";
  } catch {
    return true;
  }
}

/** First and last day shown, and the toolbar title. */
function range(view: View, cursor: string): { first: string; last: string; title: string } {
  if (view === "day") return { first: cursor, last: cursor, title: fullDay(cursor) };
  if (view === "week") {
    const first = startOfWeek(cursor);
    const last = addDays(first, 6);
    return { first, last, title: weekTitle(first, last) };
  }
  const weeks = monthGrid(cursor);
  return { first: weeks[0][0], last: weeks[5][6], title: monthTitle(cursor) };
}

function step(view: View, cursor: string, by: number): string {
  if (view === "month") return addMonths(cursor, by);
  return addDays(cursor, by * (view === "week" ? 7 : 1));
}

type Panel =
  | { mode: "new"; defaults: EventDefaults }
  | { mode: "edit"; event: CalendarEvent }
  | { mode: "day"; day: string }
  | { mode: "task"; task: Task }
  | { mode: "bill"; id: string }
  | { mode: "block"; day: string; blockId: string }
  | { mode: "settings" }
  | null;

type Data = { occurrences: Occurrence[]; tasks: Task[]; daysOff: DayOff[]; bills: Bill[]; planDays: PlanDay[] };

const panelCard = `flex flex-col gap-4 p-5 ${panel}`;
/** Keeps clicks, drags and changes from reaching the calendar while it shows a proposal; scrolling still works. */
const stop = (e: React.SyntheticEvent) => e.stopPropagation();
const cancel = (e: React.SyntheticEvent) => {
  e.preventDefault();
  e.stopPropagation();
};
const cancelKeys = (e: React.KeyboardEvent) => (e.key === "Enter" || e.key === " ") && cancel(e);
const LOCKED = { onPointerDownCapture: stop, onChangeCapture: cancel, onClickCapture: cancel, onDoubleClickCapture: cancel, onKeyDownCapture: cancelKeys };

const round =
  "grid size-9 place-items-center rounded-[10px] text-lg text-stone-700 hover:bg-[#f4f4f6] dark:text-zinc-300 dark:hover:bg-zinc-800";

/** A Google-Calendar-like calendar: the month grid in the middle, a month summary and upcoming events on the right. */
export function CalendarModule() {
  const [today] = useState(localToday);
  const [cursor, setCursor] = useState(today);
  const [view, setViewState] = useState<View>(savedView);
  const [hours, setHours] = useState(DEFAULT_HOURS);
  const [data, setData] = useState<Data | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const household = useHousehold();
  const [attempt, setAttempt] = useState(0);
  const [ranking, setRanking] = useState(false);
  const [planning, setPlanning] = useState(false);
  const [showPlan, setShowPlan] = useState(savedShowPlan);
  // Hours for tasks: a plain proposal, or one that clears sick days.
  const [slots, setSlots] = useState<{ sick?: { start: string; end: string } } | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  const [plans, setPlans] = useState({ version: 0, created: false });
  // A proposal from the chat, shown in place of the calendar until it is applied or closed.
  const [proposal, setProposal] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ id: string; first: string; last: string; shown: ChatPreview } | null>(null);
  const sideRef = useRef<HTMLDivElement>(null);

  const { first, last, title } = range(view, cursor);
  const month = startOfMonth(cursor);
  const unit = view === "month" ? "month" : view === "week" ? "week" : "day";

  function setView(next: View) {
    setViewState(next);
    try {
      localStorage.setItem(VIEW_KEY, next);
    } catch {
      // Remembering the view is only a convenience.
    }
  }

  function togglePlan() {
    const next = !showPlan;
    setShowPlan(next);
    try {
      localStorage.setItem(PLAN_KEY, next ? "shown" : "hidden");
    } catch {
      // Only a convenience.
    }
  }

  // Only the latest load may update the screen (an older, slower one would show the wrong range).
  const latest = useRef(0);
  // Task changes not saved yet, laid over every load so a reload can't undo them on screen.
  const unsaved = useRef(new Map<string, (t: Task) => Task>());
  const load = useCallback(() => {
    const request = ++latest.current;
    return Promise.all([
      calendarApi.occurrences(first, last),
      todoApi.tasks(first, last),
      calendarApi.daysOff(),
      calendarApi.summary(month, today),
      // Without Budget the calendar still works; say that the bills are missing.
      calendarApi.bills(first, last).catch((e: Error) => {
        setActionError(`Could not load your bills: ${e.message}`);
        return [] as Bill[];
      }),
      // The month grid has no room for hours.
      view === "month"
        ? []
        : calendarApi.planDays(first, last).catch((e: Error) => {
            setActionError(`Could not load your week plan: ${e.message}`);
            return [] as PlanDay[];
          }),
    ]).then(([occurrences, tasks, daysOff, sum, bills, planDays]) => {
      if (request !== latest.current) return;
      setData({ occurrences, tasks: tasks.map((t) => unsaved.current.get(t.id)?.(t) ?? t), daysOff, bills, planDays });
      setSummary(sum);
    });
  }, [first, last, month, today, view]);
  // After a change the plan is checked again too (see PlanUpdates); showing another week needs no check.
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => load().finally(() => setVersion((v) => v + 1)), [load]);

  useEffect(() => {
    load().catch((e: Error) => setError(`Could not load your calendar: ${e.message}`));
  }, [load, attempt]);

  useEffect(() => {
    calendarApi
      .schedule()
      .then((s) => setHours({ start: minutesOf(s.work_start), end: minutesOf(s.work_end) }))
      .catch(() => {});
  }, []);

  // Again after every load: the proposal is laid over what is there now.
  useEffect(() => {
    if (!proposal) return;
    let current = true;
    calendarApi
      .previewProposal(proposal, today, first, last)
      .then((shown) => current && setPreview({ id: proposal, first, last, shown }))
      .catch((e: Error) => {
        if (!current) return;
        setProposal(null);
        setActionError(`Could not show the preview: ${e.message}`);
      });
    return () => {
      current = false;
    };
  }, [proposal, today, first, last, data]);

  function planSaved(created: boolean) {
    setPlans((p) => ({ version: p.version + 1, created }));
    reload().catch(() => {});
  }

  function showProposal(m: ChatMessage | null) {
    setProposal(m?.id ?? null);
    if (!m) return;
    setActionError(null);
    setPanel(null);
    // The month has no room for the plan; the choice of view isn't remembered here.
    if (view === "month") setViewState("week");
    if (m.first_day && (m.first_day < first || m.first_day > last)) setCursor(m.first_day);
    else if (view === "month") setCursor(m.first_day ?? today);
  }

  // On small screens the side column sits below the grid: bring an opened panel into view.
  useEffect(() => {
    if (panel) sideRef.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }, [panel]);

  async function openEvent(id: string) {
    setActionError(null);
    try {
      setPanel({ mode: "edit", event: await calendarApi.event(id) });
    } catch (e) {
      setActionError((e as Error).message);
    }
  }

  /** A dragged event: shows the new time at once, saves the whole event (every repeat moves too), then reloads. */
  async function move(o: Occurrence, change: TimeChange) {
    setActionError(null);
    const start_time = `${timeOf(change.start)}:00`;
    const end_time = `${timeOf(change.end)}:00`;
    setData((d) =>
      d && {
        ...d,
        occurrences: d.occurrences.map((x) =>
          x.id === o.id && x.occurrence_date === o.occurrence_date ? { ...x, start_date: change.date, end_date: change.date, start_time, end_time } : x,
        ),
      },
    );
    try {
      const series = await calendarApi.event(o.id);
      const shift = daysBetween(o.occurrence_date, change.date);
      await calendarApi.saveEvent(o.id, {
        ...toInput(series),
        start_date: addDays(series.start_date, shift),
        end_date: addDays(series.end_date, shift),
        start_time: timeOf(change.start),
        end_time: timeOf(change.end),
      });
    } catch (e) {
      setActionError(`Could not move "${o.title}": ${(e as Error).message}`);
    }
    await reload().catch(() => {});
  }

  /**
   * A task change: shown at once (put back if saving fails), then reloaded (the server decides what is shown).
   */
  async function actOnTask(task: Task, change: (t: Task) => Task, action: () => Promise<unknown>) {
    setActionError(null);
    const swap = (to: (t: Task) => Task) =>
      setData((d) => d && { ...d, tasks: d.tasks.map((t) => (t.id === task.id ? to(t) : t)) });
    unsaved.current.set(task.id, change);
    swap(change);
    try {
      await action();
    } catch (e) {
      setActionError((e as Error).message);
      if (unsaved.current.get(task.id) === change) swap(() => task);
    } finally {
      if (unsaved.current.get(task.id) === change) unsaved.current.delete(task.id);
    }
    await reload().catch(() => {});
  }

  const toggleTask = (task: Task) =>
    actOnTask(
      task,
      (t) =>
        task.status === "done"
          ? { ...t, status: "open", completed_at: null }
          : { ...t, status: "done", completed_at: completionTime(task, localToday()) },
      () => (task.status === "done" ? todoApi.reopenTask(task.id) : todoApi.completeTask(task.id)),
    );

  /** Dropped on a day, or on an hour of it. Another day without an hour clears the old one. */
  function moveTask(task: Task, day: string | null, time?: string) {
    if (!day) return;
    actOnTask(
      task,
      (t) => ({ ...t, planned_date: day, planned_time: time ? `${time}:00` : null }),
      () => todoApi.updateTask(task.id, { planned_date: day, ...(time ? { planned_time: time } : {}) }),
    );
  }

  /** A task dragged in the time grid: another hour, or another length from its bottom edge. */
  function moveTimedTask(task: Task, change: TimeChange, resized: boolean) {
    const time = timeOf(change.start);
    const length = resized ? { duration_min: change.end - change.start } : {};
    actOnTask(
      task,
      (t) => ({ ...t, planned_date: change.date, planned_time: `${time}:00`, ...length }),
      () => todoApi.updateTask(task.id, { planned_date: change.date, planned_time: time, ...length }),
    );
  }

  async function setDayOff(day: string, kind: AbsenceKind | null) {
    setActionError(null);
    try {
      await calendarApi.setDayOff(day, kind);
      if (kind === "sick") setSlots({ sick: { start: day, end: day } });
      await reload();
    } catch (e) {
      setActionError((e as Error).message);
    }
  }

  async function payBill(bill: Bill, paid: boolean) {
    await calendarApi.payBill(bill.id, paid, localToday());
    await reload();
  }

  /** Changes one block of the plan, then reloads (the balance is counted by the server). */
  async function changeBlock(action: () => Promise<unknown>) {
    await action();
    await reload();
  }

  /** Another time on this day only, or left out (null). */
  const changeOn = (day: string, block: DayBlock, times: BlockTimes | null) =>
    block.block_id
      ? calendarApi.changeBlockOn(block.block_id, day, times)
      : times
        ? calendarApi.moveExtra(block.override_id!, times)
        : calendarApi.deleteExtra(block.override_id!);

  /** Ticked off (or not) at once on screen, then saved. */
  async function checkBlock(day: string, block: DayBlock) {
    setActionError(null);
    const done = !block.done;
    setData(
      (d) =>
        d && { ...d, planDays: d.planDays.map((p) => (p.date === day ? { ...p, blocks: p.blocks.map((b) => (blockKey(b) === blockKey(block) ? { ...b, done } : b)) } : p)) },
    );
    try {
      await calendarApi.checkBlock(day, block, done);
    } catch (e) {
      setActionError(`Could not save "${block.title}": ${(e as Error).message}`);
    }
    await reload().catch(() => {});
  }

  /** A dragged block changes that day only; its panel offers "every week". */
  async function moveBlock(day: string, block: DayBlock, times: { start: number; end: number }) {
    setActionError(null);
    const change = { start_min: times.start, end_min: times.end };
    setData(
      (d) =>
        d && {
          ...d,
          planDays: d.planDays.map((p) => (p.date === day ? { ...p, blocks: p.blocks.map((b) => (blockKey(b) === blockKey(block) ? { ...b, ...change } : b)) } : p)),
        },
    );
    setPanel({ mode: "block", day, blockId: blockKey(block) });
    try {
      await changeOn(day, block, change);
    } catch (e) {
      setActionError(`Could not move "${block.title}": ${(e as Error).message}`);
    }
    await reload().catch(() => {});
  }

  async function restoreBlock(day: string, blockId: string) {
    setActionError(null);
    try {
      await changeBlock(() => calendarApi.restoreBlockOn(blockId, day));
    } catch (e) {
      setActionError((e as Error).message);
    }
  }

  async function saveTask(input: TaskInput) {
    if (panel?.mode !== "task") return;
    await todoApi.updateTask(panel.task.id, input);
    await reload();
    setPanel(null);
  }

  async function save(input: EventInput) {
    if (panel?.mode === "edit") await calendarApi.saveEvent(panel.event.id, input);
    else await calendarApi.createEvent(input);
    await reload();
    setPanel(null);
  }

  function showDay(day: string) {
    setCursor(day);
    setView("day");
  }

  if (error) {
    return (
      <div className="flex flex-col items-start gap-3 p-6">
        <Message kind="error">{error}</Message>
        <Button
          type="button"
          onClick={() => {
            setError(null);
            setAttempt((n) => n + 1);
          }}
        >
          Try again
        </Button>
      </div>
    );
  }

  // Only a preview of the days on the screen (another week shows as it is until its preview comes).
  const proposed = proposal && preview?.id === proposal && preview.first === first && preview.last === last ? preview.shown : null;
  const locked = proposed ? LOCKED : {};
  const occurrences = proposed?.events ?? data?.occurrences ?? [];
  const daysOff = proposed?.days_off ?? data?.daysOff ?? [];
  const bills = data?.bills ?? [];
  const saved = data?.tasks ?? [];
  const tasks = withoutReminders(proposed ? [...saved.filter((t) => !proposed.replaced_tasks.includes(t.id)), ...proposed.tasks] : saved, bills);
  const openBill = (bill: Bill) => setPanel({ mode: "bill", id: bill.id });
  const shownBill = panel?.mode === "bill" ? bills.find((b) => b.id === panel.id) : undefined;

  const planDays = proposed?.days ?? data?.planDays ?? [];
  const shownBlock = panel?.mode === "block" ? planDays.find((d) => d.date === panel.day)?.blocks.find((b) => blockKey(b) === panel.blockId) : undefined;

  // A bill or block that is gone after a change leaves the cards in its place.
  const panelOpen = panel !== null && (panel.mode !== "bill" || !!shownBill) && (panel.mode !== "block" || !!shownBlock);

  return (
    <DragProvider onDrop={moveTask}>
      <div className="flex flex-1 flex-col gap-6 px-4 py-5 md:flex-row md:gap-8 md:px-10 md:py-9">
        <div className="flex min-w-0 flex-1 flex-col gap-4">
          <header className="flex flex-wrap items-end gap-x-2 gap-y-3">
            <div className="mr-auto">
              <p className={pageEyebrow}>Calendar</p>
              <h1 className={pageTitle}>{title}</h1>
            </div>
            <button
              type="button"
              onClick={() => setPanel({ mode: "new", defaults: { date: first <= today && today <= last ? today : view === "month" ? month : cursor } })}
              className={primary}
            >
              New event
            </button>
            <div className="flex w-full flex-wrap items-center gap-2">
              <button type="button" onClick={() => setCursor(today)} className={secondary}>
                Today
              </button>
              <div className="flex items-center">
                <button type="button" aria-label={`Previous ${unit}`} onClick={() => setCursor(step(view, cursor, -1))} className={round}>
                  ‹
                </button>
                <button type="button" aria-label={`Next ${unit}`} onClick={() => setCursor(step(view, cursor, 1))} className={round}>
                  ›
                </button>
              </div>
              <div role="group" aria-label="View" className="flex rounded-[10px] bg-[#ececf0] p-0.5 dark:bg-zinc-800">
                {VIEWS.map((v) => (
                  <button
                    key={v.value}
                    type="button"
                    aria-pressed={view === v.value}
                    onClick={() => setView(v.value)}
                    className={`h-8 rounded-[8px] px-3 text-[13px] font-medium transition ${
                      view === v.value
                        ? "bg-white text-stone-900 shadow-[0_1px_2px_rgba(0,0,0,0.08)] dark:bg-zinc-950 dark:text-zinc-100"
                        : "text-[#6e6e73] hover:text-stone-900 dark:text-zinc-400"
                    }`}
                  >
                    {v.label}
                  </button>
                ))}
              </div>
              <button type="button" onClick={() => setPlanning(true)} className={secondary}>
                Week plan
              </button>
              {view !== "month" && planDays.length > 0 && (
                <button type="button" aria-pressed={showPlan} onClick={togglePlan} className={secondary}>
                  {showPlan ? "Hide plan" : "Show plan"}
                </button>
              )}
              <button type="button" onClick={() => setSuggesting(true)} className={secondary}>
                ✨ Prepare tasks
              </button>
              <button
                type="button"
                aria-label="Work schedule and days off"
                title="Work schedule and days off"
                onClick={() => setPanel({ mode: "settings" })}
                className={round}
              >
                <Icon name="settings" />
              </button>
            </div>
          </header>
          <SmartEventAdd today={today} onAdded={() => reload().catch(() => {})} />
          {actionError && <Message kind="error">{actionError}</Message>}
          <PlanUpdates version={version} onChanged={() => load().catch(() => {})} />
          {proposal && (
            <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl bg-[#ffe9e5] px-4 py-2.5 text-sm text-stone-900 dark:bg-[#4a2a25] dark:text-zinc-100">
              <span className="mr-auto">{proposed ? "Preview of Claude’s proposal. Nothing is saved yet." : "Loading the preview…"}</span>
              <button type="button" onClick={() => setProposal(null)} className={`${secondary} max-md:h-11`}>
                Back to my calendar
              </button>
            </div>
          )}
          <div className="contents" {...locked}>
          {!data ? null : view === "month" ? (
            <MonthView
              month={cursor}
              today={today}
              occurrences={occurrences}
              tasks={tasks}
              bills={bills}
              onOpenBill={openBill}
              daysOff={daysOff}
              onCreate={(day) => setPanel({ mode: "new", defaults: { date: day } })}
              onOpen={(o) => openEvent(o.id)}
              onToggleTask={toggleTask}
              onOpenTask={(task) => setPanel({ mode: "task", task })}
              onShowDay={showDay}
              onListDay={(day) => setPanel({ mode: "day", day })}
            />
          ) : (
            <TimeGrid
              key={view}
              days={view === "week" ? Array.from({ length: 7 }, (_, i) => addDays(first, i)) : [cursor]}
              today={today}
              occurrences={occurrences}
              tasks={tasks}
              bills={bills}
              onOpenBill={openBill}
              daysOff={daysOff}
              onToggleTask={toggleTask}
              onOpenTask={(task) => setPanel({ mode: "task", task })}
              planDays={showPlan ? planDays : undefined}
              onOpenBlock={(day, block) => setPanel({ mode: "block", day, blockId: blockKey(block) })}
              onCheckBlock={checkBlock}
              onMoveBlock={moveBlock}
              onMoveTask={moveTimedTask}
              workStart={hours.start}
              workEnd={hours.end}
              onCreate={(defaults) => setPanel({ mode: "new", defaults })}
              onOpen={(o) => openEvent(o.id)}
              onMove={move}
              onShowDay={view === "week" ? showDay : undefined}
              onSetDayOff={setDayOff}
            />
          )}
          </div>
          {!data && (
            <p className="p-6 text-sm text-[#6e6e73]">Loading your calendar…</p>
          )}
        </div>

        <div ref={sideRef} className="flex w-full scroll-mt-4 flex-col gap-4 md:w-80 md:shrink-0">
          {panel?.mode === "new" || panel?.mode === "edit" ? (
            <aside aria-label={panel.mode === "new" ? "New event" : "Edit event"} className={panelCard}>
              <p className="text-xs font-semibold tracking-wide text-[#6e6e73] uppercase dark:text-zinc-400">{panel.mode === "new" ? "New event" : "Edit event"}</p>
              <EventForm
                key={panel.mode === "edit" ? panel.event.id : `new-${panel.defaults.date}-${panel.defaults.startTime}-${panel.defaults.endTime}`}
                event={panel.mode === "edit" ? panel.event : undefined}
                defaults={panel.mode === "new" ? panel.defaults : undefined}
                submitLabel={panel.mode === "new" ? "Add event" : "Save changes"}
                onSave={save}
                onCancel={() => setPanel(null)}
                household={household}
                onDelete={
                  panel.mode === "edit"
                    ? async () => {
                        await calendarApi.deleteEvent(panel.event.id);
                        await reload();
                        setPanel(null);
                      }
                    : undefined
                }
              />
            </aside>
          ) : panel?.mode === "task" ? (
            <aside aria-label="Edit task" className={panelCard}>
              <p className="text-xs font-semibold tracking-wide text-[#6e6e73] uppercase dark:text-zinc-400">Edit task</p>
              <TaskForm
                key={panel.task.id}
                task={panel.task}
                submitLabel="Save changes"
                onSave={saveTask}
                onCancel={() => setPanel(null)}
                household={household}
                onDelete={async () => {
                  await todoApi.deleteTask(panel.task.id);
                  await reload();
                  setPanel(null);
                }}
              />
            </aside>
          ) : panel?.mode === "day" ? (
            <DayPanel
              day={panel.day}
              today={today}
              occurrences={onDay(data?.occurrences ?? [], panel.day)}
              tasks={tasks.filter((t) => t.planned_date === panel.day)}
              bills={bills.filter((b) => b.due_date === panel.day)}
              onOpenBill={openBill}
              onToggleTask={toggleTask}
              onOpenTask={(task) => setPanel({ mode: "task", task })}
              onOpen={(o) => openEvent(o.id)}
              onAdd={() => setPanel({ mode: "new", defaults: { date: panel.day } })}
              dayOff={dayOffOn(data?.daysOff ?? [], panel.day)}
              onSetDayOff={(kind) => setDayOff(panel.day, kind)}
              onClose={() => setPanel(null)}
            />
          ) : shownBill ? (
            <aside aria-label="Bill" className={panelCard}>
              <BillPanel key={shownBill.id} bill={shownBill} onPay={(paid) => payBill(shownBill, paid)} onClose={() => setPanel(null)} />
            </aside>
          ) : panel?.mode === "block" && shownBlock ? (
            <aside aria-label="Plan block" className={panelCard}>
              <BlockPanel
                key={`${panel.day}-${panel.blockId}-${shownBlock.start_min}-${shownBlock.end_min}`}
                day={panel.day}
                block={shownBlock}
                onDay={async (times: BlockTimes | null) => {
                  await changeBlock(() => changeOn(panel.day, shownBlock, times));
                  // Left out: put back later, it shouldn't open its panel again.
                  if (!times) setPanel(null);
                }}
                onCheck={() => checkBlock(panel.day, shownBlock)}
                onImportance={(importance) => changeBlock(() => calendarApi.setImportance(panel.blockId, importance))}
                onEveryWeek={(times) =>
                  changeBlock(async () => {
                    await calendarApi.moveBlock(panel.blockId, panel.day, times);
                    await calendarApi.restoreBlockOn(panel.blockId, panel.day);
                  })
                }
                onRestore={() => changeBlock(() => calendarApi.restoreBlockOn(panel.blockId, panel.day))}
                onClose={() => setPanel(null)}
              />
            </aside>
          ) : panel?.mode === "settings" ? (
            <>
              <button type="button" onClick={() => setPanel(null)} className={`${secondary} self-start`}>
                ← Back to summary
              </button>
              <WorkSettings onChanged={() => reload().catch(() => {})} onSick={(start, end) => setSlots({ sick: { start, end } })} />
            </>
          ) : null}
          <PlanChat plans={plans} previewing={proposal} onPreview={showProposal} onApplied={() => reload().catch(() => {})} />
          {!panelOpen && (
            <>
              {planDays.length > 0 && (
                <div className="contents" {...locked}>
                  <BalanceCard days={planDays} onRestore={restoreBlock} onSchedule={() => setSlots({})} onPriorities={() => setRanking(true)} />
                </div>
              )}
              <SummaryCard summary={summary?.month ?? null} />
              <UpcomingCard upcoming={summary?.upcoming ?? null} onOpen={(item) => openEvent(item.id)} />
            </>
          )}
        </div>
      </div>
      {slots && <SlotsDialog today={today} sick={slots.sick} onClose={() => setSlots(null)} onApplied={() => reload().catch(() => {})} />}
      {ranking && <PrioritiesDialog onClose={() => setRanking(false)} onSaved={() => setVersion((v) => v + 1)} />}
      {planning && <PlanDialog today={today} day={first <= today && today <= last ? today : first} onClose={() => setPlanning(false)} onSaved={planSaved} />}
      {suggesting && <SuggestDialog today={today} onClose={() => setSuggesting(false)} onApplied={() => reload().catch(() => {})} />}
    </DragProvider>
  );
}

type DayPanelProps = {
  day: string;
  today: string;
  occurrences: Occurrence[];
  tasks: Task[];
  onToggleTask: (task: Task) => void;
  onOpenTask: (task: Task) => void;
  onOpen: (o: Occurrence) => void;
  bills: Bill[];
  onOpenBill: (bill: Bill) => void;
  onAdd: () => void;
  dayOff?: DayOff;
  onSetDayOff: (kind: AbsenceKind | null) => void;
  onClose: () => void;
};

function DayPanel({ day, today, occurrences, tasks, onToggleTask, onOpenTask, onOpen, bills, onOpenBill, onAdd, onClose, dayOff, onSetDayOff }: DayPanelProps) {
  return (
    <aside aria-label={longDay(day)} className={panelCard}>
      <header className="flex items-baseline justify-between">
        <h2 className="text-[15px] font-semibold text-stone-900 dark:text-zinc-100">{longDay(day)}</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="grid size-8 place-items-center rounded-lg text-lg text-[#6e6e73] hover:bg-[#f4f4f6] dark:hover:bg-zinc-800">
          ×
        </button>
      </header>
      <div>
        <DayOffMenu day={longDay(day)} off={dayOff} onChange={onSetDayOff} />
      </div>
      {occurrences.length + tasks.length + bills.length === 0 ? (
        <p className="text-sm text-[#6e6e73]">Nothing planned.</p>
      ) : (
        <ul className="flex flex-col">
          {occurrences.map((o) => (
            <li key={`${o.id}-${o.occurrence_date}`}>
              <button type="button" onClick={() => onOpen(o)} className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-[#f7f7f9] dark:hover:bg-zinc-800/60">
                <span className="h-8 w-1 shrink-0 rounded-full" style={{ background: o.color }} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-stone-800 dark:text-zinc-100">{o.title}</span>
                  <span className="block text-xs text-[#6e6e73] dark:text-zinc-400">
                    {o.all_day ? "All day" : `${formatTime(o.start_time!)} – ${formatTime(o.end_time!)}`}
                    {o.location && ` · ${o.location}`}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {bills.length > 0 && (
        <ul aria-label="Bills" className="flex flex-col">
          {bills.map((bill) => (
            <li key={bill.id}>
              <button type="button" onClick={() => onOpenBill(bill)} className="flex min-h-11 w-full items-center gap-2 rounded-xl px-2 py-2 text-left text-sm hover:bg-[#f7f7f9] dark:hover:bg-zinc-800/60">
                <span aria-hidden>{bill.status === "paid" ? "✓" : "💸"}</span>
                <span className={`min-w-0 flex-1 truncate font-medium text-stone-800 dark:text-zinc-100 ${bill.status === "paid" ? "line-through opacity-60" : ""}`}>{bill.name}</span>
                <span className="text-xs text-[#6e6e73] tabular-nums dark:text-zinc-400">{billAmount(bill)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {tasks.length > 0 && (
        <ul aria-label="Tasks" className="-mx-2 flex flex-col">
          {tasks.map((task) => (
            <TaskRow key={task.id} task={task} today={today} onToggle={onToggleTask} onOpen={onOpenTask} />
          ))}
        </ul>
      )}
      <button type="button" onClick={onAdd} className={`${secondary} self-start`}>
        + Add event
      </button>
    </aside>
  );
}
