// Backend calls for the calendar: events, side-card summary, work schedule and days off.
import { api } from "@/lib/api";
import type { Bill, CalendarEvent, ChatMessage, ChatPreview, DayBlock, EventInput, EventParseResult, Importance, Occurrence, PlanChatState, PlanDay, PlanInput, PlanPreview, Priorities, Replanned, SickProposal, SlotProposal, Suggestion, SuggestResult, Summary, TaskSlot, WeekPlan } from "./types";

export type WorkSchedule = {
  /** ISO weekdays, 1 = Monday … 7 = Sunday. */
  work_days: number[];
  /** "HH:MM:SS" */
  work_start: string;
  work_end: string;
  task_minutes_workday: number;
  task_minutes_day_off: number;
};

/** day_off = paid leave or a holiday. */
export type AbsenceKind = "day_off" | "sick" | "unpaid";
export type DayOff = { id: string; start_date: string; end_date: string; label: string; kind: AbsenceKind };

const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

export const calendarApi = {
  schedule: () => api<WorkSchedule>("/calendar/work-schedule"),
  saveSchedule: (schedule: WorkSchedule) => api<WorkSchedule>("/calendar/work-schedule", json("PUT", schedule)),
  daysOff: () => api<DayOff[]>("/calendar/days-off"),
  addDayOff: (input: Omit<DayOff, "id">) => api<DayOff>("/calendar/days-off", json("POST", input)),
  deleteDayOff: (id: string) => api<void>(`/calendar/days-off/${id}`, { method: "DELETE" }),

  /** Makes one day off (or normal again with null); a longer absence keeps its other days. */
  setDayOff: (day: string, kind: AbsenceKind | null) => api<void>(`/calendar/days/${day}/off`, json("PUT", { kind })),

  /** Bills and expected income of the Budget app due in [start, end]. */
  bills: (start: string, end: string) => api<Bill[]>(`/calendar/bills?start=${start}&end=${end}`),
  /** Records the payment in Budget with the date `today`, or undoes it; its reminder in To-do follows. */
  payBill: (id: string, paid: boolean, today: string) =>
    paid
      ? api<void>(`/budget/occurrences/${id}/pay`, json("POST", { date: today }))
      : api<void>(`/budget/occurrences/${id}/reopen?today=${today}`, { method: "POST" }),

  occurrences: (start: string, end: string) => api<Occurrence[]>(`/calendar/events?start=${start}&end=${end}`),
  event: (id: string) => api<CalendarEvent>(`/calendar/events/${id}`),
  createEvent: (input: EventInput) => api<CalendarEvent>("/calendar/events", json("POST", input)),
  saveEvent: (id: string, input: EventInput) => api<CalendarEvent>(`/calendar/events/${id}`, json("PUT", input)),
  deleteEvent: (id: string) => api<void>(`/calendar/events/${id}`, { method: "DELETE" }),
  summary: (month: string, today: string) => api<Summary>(`/calendar/summary?month=${month}&today=${today}`),

  plans: () => api<WeekPlan[]>("/calendar/plans"),
  /** The week the form gives, what doesn't fit and the time left; saves nothing. */
  previewPlan: (plan: PlanInput, id: string | null) => api<PlanPreview>(`/calendar/plans/preview${id ? `?plan_id=${id}` : ""}`, json("POST", plan)),
  /** `shortenPrevious`: the plan still running on the first day ends the day before. */
  savePlan: (id: string | null, plan: PlanInput, shortenPrevious: boolean) =>
    api<WeekPlan>(id ? `/calendar/plans/${id}` : "/calendar/plans", json(id ? "PUT" : "POST", { ...plan, shorten_previous: shortenPrevious })),
  deletePlan: (id: string) => api<void>(`/calendar/plans/${id}`, { method: "DELETE" }),
  /** Blocks and time left of the days in [start, end] that have a plan. */
  planDays: (start: string, end: string) => api<PlanDay[]>(`/calendar/plan-days?start=${start}&end=${end}`),
  /** Another time every week; `day` = a day it is on, so that the way to and from work moves along. */
  moveBlock: (id: string, day: string, times: { start_min: number; end_min: number }) =>
    api<void>(`/calendar/plan-blocks/${id}?day=${day}`, json("PUT", times)),
  /** Another time on one day only; null leaves the block out that day. */
  changeBlockOn: (id: string, day: string, time: { start_min: number; end_min: number } | null) =>
    api<void>(`/calendar/plan-blocks/${id}/days/${day}`, json("PUT", { time })),
  restoreBlockOn: (id: string, day: string) => api<void>(`/calendar/plan-blocks/${id}/days/${day}`, { method: "DELETE" }),

  /** Ticks a block of a day (or an extra one) off, or takes the tick back. */
  checkBlock: (day: string, block: DayBlock, done: boolean) =>
    api<void>(block.block_id ? `/calendar/plan-blocks/${block.block_id}/days/${day}/done` : `/calendar/plan-extras/${block.override_id}/done`, {
      method: done ? "PUT" : "DELETE",
    }),
  setImportance: (id: string, importance: Importance) => api<void>(`/calendar/plan-blocks/${id}/importance`, json("PUT", { importance })),
  moveExtra: (id: string, times: { start_min: number; end_min: number }) => api<void>(`/calendar/plan-extras/${id}`, json("PUT", times)),
  deleteExtra: (id: string) => api<void>(`/calendar/plan-extras/${id}`, { method: "DELETE" }),

  /** Finds another place for what wasn't done or was pushed out, and saves it; `now` = local "HH:MM". */
  replan: (today: string, now: string) => api<Replanned>("/calendar/replan", json("POST", { today, now })),
  undoReplan: (group: string) => api<{ restored: number }>(`/calendar/replan/${group}/undo`, { method: "POST" }),
  seenReplan: () => api<void>("/calendar/replan/seen", { method: "POST" }),
  priorities: () => api<Priorities>("/calendar/priorities"),
  savePriorities: (p: Priorities, today: string, now: string) => api<Priorities>("/calendar/priorities", json("PUT", { ...p, today, now })),

  chat: (today: string) => api<PlanChatState>(`/calendar/plan-chat?today=${today}`),
  /** Claude's answer, maybe with a proposal; null lets Claude start. Returns the messages added. Changes nothing in the plan. */
  say: (text: string | null, today: string, now: string) => api<ChatMessage[]>("/calendar/plan-chat", json("POST", { text, today, now })),
  clearChat: () => api<void>("/calendar/plan-chat", { method: "DELETE" }),
  previewProposal: (id: string, today: string, start: string, end: string) =>
    api<ChatPreview>(`/calendar/plan-chat/${id}/preview?today=${today}&start=${start}&end=${end}`),
  applyProposal: (id: string, today: string, now: string) => api<ChatMessage>(`/calendar/plan-chat/${id}/apply`, json("POST", { today, now })),
  discardProposal: (id: string) => api<ChatMessage>(`/calendar/plan-chat/${id}/discard`, { method: "POST" }),

  /** Hours for tasks that have none, in the plan's chores time; `now` = local "HH:MM". Saves nothing. */
  taskSlots: (today: string, now: string) => api<SlotProposal>("/calendar/task-slots", json("POST", { today, now })),
  /** What could give way on sick days, and where their tasks could go. Saves nothing. */
  sickProposal: (start: string, end: string, today: string, now: string) =>
    api<SickProposal>("/calendar/sick-days/proposal", json("POST", { start, end, today, now })),
  applyTaskSlots: (today: string, changes: TaskSlot[]) =>
    api<{ applied: number }>(
      "/calendar/task-slots/apply",
      json("POST", { today, changes: changes.map(({ task_id, to_date, to_time }) => ({ task_id, to_date, to_time })) }),
    ),

  /** Claude reads a note into event drafts for a preview; saves nothing. */
  parse: (text: string, today: string) => api<EventParseResult>("/calendar/parse", json("POST", { text, today })),

  /** Claude proposes tasks for the events of the next 30 days; saves nothing. */
  suggest: (today: string) => api<SuggestResult>("/calendar/suggest", json("POST", { today })),
  /** Creates the accepted tasks (`title`/`planned_date` as edited) and remembers dismissed suggestions. */
  applySuggestions: (today: string, accepted: { suggestion: Suggestion; title: string; planned_date: string }[], dismissed: Suggestion[]) =>
    api<{ created: number; dismissed: number }>(
      "/calendar/suggest/apply",
      json("POST", {
        today,
        accepted: accepted.map(({ suggestion: s, title, planned_date }) => ({
          event_id: s.event_id,
          occurrence_date: s.occurrence_date,
          suggested_title: s.title,
          title,
          planned_date,
          deadline: s.deadline,
          duration_min: s.duration_min,
          priority: s.priority,
          fixed_day: s.fixed_day && planned_date === s.occurrence_date,
        })),
        dismissed: dismissed.map((s) => ({ event_id: s.event_id, occurrence_date: s.occurrence_date, suggested_title: s.title })),
      }),
    ),
};
