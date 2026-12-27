"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Message } from "@/components/ui";
import { calendarApi } from "@/lib/tasks/calendar/api";
import { todoApi } from "@/lib/tasks/todo/api";
import { completionTime, withMove, withStatus } from "@/lib/tasks/todo/feed";
import type { DaysFeed, Task, TaskInput } from "@/lib/tasks/todo/types";
import { DayCard } from "./DayCard";
import { DailyCard } from "./DailyCard";
import { DragProvider, DropZone, INBOX } from "./dnd";
import { PlanUpdates } from "@/components/tasks/calendar/PlanUpdates";
import { SlotsDialog } from "@/components/tasks/calendar/SlotsDialog";
import { SuggestDialog } from "@/components/tasks/calendar/SuggestDialog";
import { PlanDialog } from "./PlanDialog";
import { QuickAdd } from "./QuickAdd";
import { LeaderboardCard } from "./LeaderboardCard";
import { RoutinesCard } from "./RoutinesCard";
import { SmartAdd } from "./SmartAdd";
import { StatsCard } from "./StatsCard";
import { useHousehold } from "@/lib/useHousehold";
import { card, pageEyebrow, pageTitle, panel as panelBox, primary, secondary, sectionTitle, meta } from "@/components/styles";
import { dayTitle } from "@/lib/tasks/todo/format";
import { TaskForm } from "./TaskForm";
import { TaskRow } from "./TaskRow";

type Edit = (feed: DaysFeed) => DaysFeed;
const noop = () => {};

type Panel = { mode: "edit"; task: Task } | { mode: "new"; date: string | null } | null;

export function TodoModule() {
  const [feed, setFeed] = useState<DaysFeed | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [attempt, setAttempt] = useState(0);
  // Bumped after every change so the statistics reload too.
  const [version, setVersion] = useState(0);
  const [planning, setPlanning] = useState(false);
  // Hours for tasks: a plain proposal, or one that clears sick days.
  const [slots, setSlots] = useState<{ sick?: { start: string; end: string } } | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  const todayRef = useRef<HTMLElement>(null);
  const centred = useRef(false);
  // Changes still waiting for the server; a feed loaded meanwhile would undo the newer ones on screen.
  const pending = useRef(0);
  const household = useHousehold();
  // Only the most recently started load may update the screen: an older, slower one (e.g. the
  // first of StrictMode's two initial loads, which also syncs routines) would bring back old state.
  const latestLoad = useRef(0);
  // The last pending change of each task (see act).
  const queues = useRef(new Map<string, Promise<void>>());

  const reload = useCallback((sync = true) => {
    const load = ++latestLoad.current;
    return todoApi.days(sync).then((f) => {
      if (load !== latestLoad.current || pending.current > 0) return;
      setFeed(f);
      setVersion((v) => v + 1);
    });
  }, []);

  useEffect(() => {
    reload().catch((e: Error) => setError(`Could not load your tasks: ${e.message}`));
  }, [reload, attempt]);

  // Bring today to the middle of the list once it's first shown.
  useEffect(() => {
    if (feed && !centred.current && todayRef.current) {
      centred.current = true;
      todayRef.current.scrollIntoView?.({ block: "center" });
    }
  }, [feed]);

  /**
   * Runs a change, showing `local` right away (put back with `undo` if it fails), then reloads the
   * feed once the last of several quick changes is saved (the server decides what is shown where).
   */
  async function act(action: () => Promise<unknown>, local?: { apply: Edit; undo: Edit }, taskId?: string) {
    setActionError(null);
    if (local) setFeed((f) => f && local.apply(f));
    pending.current += 1;
    let failed = false;
    // Changes to one task reach the server in click order, so the last click wins.
    const run = (taskId ? (queues.current.get(taskId) ?? Promise.resolve()) : Promise.resolve()).then(action, action);
    if (taskId) {
      const settled = run.then(noop, noop);
      queues.current.set(taskId, settled);
      settled.then(() => queues.current.get(taskId) === settled && queues.current.delete(taskId));
    }
    try {
      await run;
    } catch (e) {
      failed = true;
      if (local) setFeed((f) => f && local.undo(f));
      setActionError((e as Error).message);
    } finally {
      pending.current -= 1;
    }
    if (pending.current === 0) await reload(false).catch((e: Error) => failed || setActionError(e.message));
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
  if (!feed) return <p className="p-6 text-sm text-zinc-500">Loading your tasks…</p>;

  const toggle = (task: Task) =>
    act(() => (task.status === "done" ? todoApi.reopenTask(task.id) : todoApi.completeTask(task.id)), {
      apply: (f) =>
        task.status === "done"
          ? withStatus(f, task.id, "open", null)
          : withStatus(f, task.id, "done", completionTime(task, f.today)),
      undo: (f) => withStatus(f, task.id, task.status, task.completed_at),
    }, task.id);
  const skip = (task: Task) =>
    act(() => todoApi.skipTask(task.id), {
      apply: (f) => withStatus(f, task.id, "missed", null),
      undo: (f) => withStatus(f, task.id, task.status, task.completed_at),
    }, task.id);
  const move = (task: Task, plannedDate: string | null) =>
    act(() => todoApi.updateTask(task.id, { planned_date: plannedDate }), {
      apply: (f) => withMove(f, task.id, plannedDate),
      undo: (f) => withMove(f, task.id, task.planned_date, task.planned_time),
    }, task.id);
  const add = (title: string, plannedDate: string | null) =>
    act(() => todoApi.createTask({ title, planned_date: plannedDate }));
  const open = (task: Task) => setPanel({ mode: "edit", task });

  async function save(input: TaskInput) {
    if (panel?.mode === "edit") await todoApi.updateTask(panel.task.id, input);
    else await todoApi.createTask(input);
    await reload();
    setPanel(null);
  }

  return (
    <DragProvider onDrop={move}>
      <div className="flex flex-1 flex-col gap-6 px-4 py-5 md:flex-row md:gap-8 md:px-10 md:py-9">
        <div className="flex min-w-0 flex-1 flex-col gap-5">
          <header className="flex flex-wrap items-end gap-x-2 gap-y-3">
            <div className="mr-auto">
              <p className={pageEyebrow}>{dayTitle(feed.today, feed.today).date}</p>
              <h1 className={pageTitle}>To-do</h1>
            </div>
            {/* On a phone the title shares its row with "Add task"; the Claude buttons go below. */}
            <div className="order-last flex w-full flex-wrap gap-2 md:order-none md:w-auto">
              <button type="button" onClick={() => setPlanning(true)} className={secondary}>
                ✨ Plan with Claude
              </button>
              <button
                type="button"
                onClick={() => setSuggesting(true)}
                title="Claude proposes tasks for the events of the next 30 days"
                className={secondary}
              >
                📅 From calendar
              </button>
              <button type="button" onClick={() => setSlots({})} title="Finds hours in the chores time of your week plan" className={secondary}>
                Schedule tasks
              </button>
            </div>
            <button type="button" onClick={() => setPanel({ mode: "new", date: feed.today })} className={primary}>
              Add task
            </button>
            {actionError && (
              <div className="order-last w-full">
                <Message kind="error">{actionError}</Message>
              </div>
            )}
          </header>
          <PlanUpdates version={version} onChanged={() => reload(false).catch(() => {})} />
          <SmartAdd today={feed.today} onAdded={() => reload().catch(() => {})} />
          <div className="flex flex-col gap-7 md:max-h-[calc(100dvh-13rem)] md:overflow-y-auto md:pr-1 md:pb-4" data-testid="day-list">
            {feed.days.map((day) => (
              <DayCard
                key={day.date}
                ref={day.is_today ? todayRef : undefined}
                day={day}
                today={feed.today}
                onToggle={toggle}
                onOpen={open}
                onMove={move}
                onSkip={skip}
                onAdd={add}
                onSetDayOff={(date, kind) =>
                  act(async () => {
                    await calendarApi.setDayOff(date, kind);
                    if (kind === "sick") setSlots({ sick: { start: date, end: date } });
                  })
                }
              />
            ))}
          </div>
        </div>

        <div className="flex w-full flex-col gap-4 md:w-80 md:shrink-0">
          {panel ? (
            <aside
              aria-label={panel.mode === "new" ? "New task" : "Edit task"}
              className={`flex flex-col gap-4 p-5 ${panelBox}`}
            >
              <p className="text-xs font-medium tracking-wide text-zinc-500 uppercase">
                {panel.mode === "new" ? "New task" : "Edit task"}
              </p>
              <TaskForm
                key={panel.mode === "edit" ? panel.task.id : `new-${panel.date}`}
                task={panel.mode === "edit" ? panel.task : undefined}
                defaultDate={panel.mode === "new" ? panel.date : undefined}
                submitLabel={panel.mode === "new" ? "Add task" : "Save changes"}
                onSave={save}
                onCancel={() => setPanel(null)}
                household={household}
                onDelete={
                  panel.mode === "edit"
                    ? async () => {
                        await todoApi.deleteTask(panel.task.id);
                        await reload();
                        setPanel(null);
                      }
                    : undefined
                }
              />
            </aside>
          ) : null}

          <DailyCard />
          <StatsCard version={version} />
          {household && <LeaderboardCard version={version} />}

          <DropZone
            id={INBOX}
            aria-label="Inbox"
            className={`p-4 ${card}`}
          >
            <header className="flex items-baseline justify-between px-1">
              <h2 className={sectionTitle}>Inbox</h2>
              <span className={meta}>{feed.inbox.length ? `${feed.inbox.length} without a day` : "Empty"}</span>
            </header>
            {feed.inbox.length > 0 && (
              <ul className={`mt-3 ${"overflow-hidden rounded-xl bg-white divide-y divide-[#f0f0f3] dark:divide-zinc-800 dark:bg-zinc-950"}`}>
                {feed.inbox.map((task) => (
                  <TaskRow key={task.id} task={task} today={feed.today} onToggle={toggle} onOpen={open} />
                ))}
              </ul>
            )}
            <QuickAdd label="Add a task to the inbox" onAdd={(title) => add(title, null)} />
          </DropZone>

          <RoutinesCard onChanged={() => reload().catch(() => {})} />
        </div>
      </div>
      {suggesting && (
        <SuggestDialog today={feed.today} onClose={() => setSuggesting(false)} onApplied={() => reload().catch(() => {})} />
      )}
      {slots && <SlotsDialog today={feed.today} sick={slots.sick} onClose={() => setSlots(null)} onApplied={() => reload().catch(() => {})} />}
      {planning && (
        <PlanDialog today={feed.today} onClose={() => setPlanning(false)} onApplied={() => reload().catch(() => {})} />
      )}
    </DragProvider>
  );
}
