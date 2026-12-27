// Calendar data as the backend returns it. Dates are "YYYY-MM-DD", times "HH:MM:SS" (local wall-clock).

import type { Task } from "@/lib/tasks/todo/types";
import type { DayOff } from "./api";

export type Recurrence = "none" | "weekly" | "monthly" | "yearly";

export type EventInput = {
  title: string;
  notes: string;
  location: string;
  start_date: string;
  /** Inclusive. */
  end_date: string;
  /** Both null = all-day. */
  start_time: string | null;
  end_time: string | null;
  color: string;
  recurrence: Recurrence;
  recurrence_until: string | null;
  add_to_timeline: boolean;
  /** Shared with this household; null = private. */
  household_id?: string | null;
};

export type CalendarEvent = EventInput & {
  id: string;
  timeline_event_id: string | null;
  /** Who created it (only they keep its life-timeline entry). */
  user_id?: string | null;
};

/** One occurrence of an event: start_date/end_date are this occurrence's dates; `id` is the event's. */
export type Occurrence = CalendarEvent & { all_day: boolean; occurrence_date: string };

export type MonthSummary = {
  month: string;
  events: number;
  event_minutes: number;
  busiest_day: string | null;
  busiest_day_events: number;
  days_off: number;
  tasks_done: number;
  tasks_open: number;
  tasks_overdue: number;
};

export type Upcoming = {
  id: string;
  title: string;
  color: string;
  start_date: string;
  end_date: string;
  start_time: string | null;
  all_day: boolean;
  occurrence_date: string;
  days_until: number;
  has_task: boolean;
};

export type Summary = { month: MonthSummary; upcoming: Upcoming[] };

/** A task Claude proposes for an event occurrence (nothing saved yet). */
export type Suggestion = {
  event_id: string;
  occurrence_date: string;
  event_title: string;
  event_color: string;
  title: string;
  planned_date: string;
  deadline: string | null;
  duration_min: number | null;
  priority: "low" | "normal" | "high";
  fixed_day: boolean;
  reason: string;
};

export type SuggestResult = { suggestions: Suggestion[]; events: number; warnings: string[] };

/** An event Claude read from a note (nothing saved yet). */
export type EventDraft = Pick<EventInput, "title" | "start_date" | "end_date" | "start_time" | "end_time" | "recurrence" | "color" | "location" | "notes">;

export type EventParseResult = { events: EventDraft[]; warnings: string[] };

/** A bill (negative amount) or expected income of the Budget app, on its due date. */
export type Bill = {
  id: string;
  name: string;
  due_date: string;
  /** Money as text, e.g. "-2500.00". */
  amount: string;
  currency: string;
  status: "planned" | "paid";
  ledger_name: string;
  shared: boolean;
};

// --- week plan -----------------------------------------------------------------------

export type BlockKind = "sleep" | "work" | "prep" | "commute" | "meal" | "study" | "reading" | "activity" | "chores" | "leisure" | "other";

export type PlanWork = { days: number[]; start: string; end: string; prep_min: number; commute_min: number };
/** A meal or an activity; `start` null = wherever it fits. */
export type PlanItem = { title: string; kind: BlockKind; minutes: number; days: number[]; start: string | null };
/** Answers of the plan form ("HH:MM" or "HH:MM:SS" times, ISO weekdays). */
export type PlanForm = { sleep_start: string; sleep_end: string; work: PlanWork[]; items: PlanItem[]; buffer_min: number };

export type PlanInput = { name: string; starts_on: string; ends_on: string | null; form: PlanForm };
export type WeekPlan = PlanInput & { id: string };

export type Balance = {
  /** Planned minutes per kind. */
  minutes: Partial<Record<BlockKind, number>>;
  event_min: number;
  break_min: number;
  free_min: number;
  /** Free time, [from, to] in minutes from midnight. */
  gaps: [number, number][];
};

export type PlanSlot = { weekday: number; key: string; kind: BlockKind; title: string; start_min: number; end_min: number; fixed: boolean };

export type PlanPreview = {
  blocks: PlanSlot[];
  conflicts: { weekday: number; title: string; kind: BlockKind; minutes: number; reason: string }[];
  days: (Balance & { weekday: number })[];
  /** The plan that would end the day before this one starts. */
  shortens: WeekPlan | null;
  /** A plan starting later that is in the way. */
  blocked_by: WeekPlan | null;
};

/** A block of the week plan on one day; `override_id` = that day differs from the usual week. */
export type Importance = "low" | "normal" | "high";
/** `block_id` null = an extra block of one day (`override_id`), e.g. one that makes up for `source_day`. */
export type DayBlock = {
  block_id: string | null;
  override_id: string | null;
  kind: BlockKind;
  title: string;
  start_min: number;
  end_min: number;
  importance?: Importance;
  done?: boolean;
  source_day?: string | null;
};
export type PlanDay = Balance & { date: string; plan_id: string; blocks: DayBlock[]; skipped: { block_id: string; title: string }[] };

/** A proposed day and hour for a task; `to_time` null = the day only (it has no week plan). */
export type TaskSlot = {
  task_id: string;
  title: string;
  from_date: string | null;
  to_date: string;
  to_time: string | null;
  minutes: number;
  /** The task has no estimate; `minutes` is the usual length. */
  estimated: boolean;
};
export type NoSlot = { task_id: string; title: string; minutes: number; reason: string };
export type SlotProposal = { has_plan: boolean; changes: TaskSlot[]; unplaced: NoSlot[] };
export type SickProposal = {
  blocks: { block_id: string; day: string; kind: BlockKind; title: string; start_min: number; end_min: number }[];
  changes: TaskSlot[];
  unplaced: NoSlot[];
};

export type RankedKind = "chores" | "study" | "activity" | "reading" | "leisure";
/** `auto` = the plan moves things on its own. */
export type Priorities = { ranking: RankedKind[]; auto: boolean };
/** Something the plan moved; `to_day` null = there was no room for it. */
export type PlanChange = {
  kind: string;
  title: string;
  from_day: string;
  from_min: number;
  to_day: string | null;
  to_min: number | null;
  reason: string;
};
export type Replanned = {
  auto: boolean;
  /** Something moved just now. */
  changed: boolean;
  /** Not dismissed yet; each group is undone together. */
  groups: { id: string; changes: PlanChange[] }[];
  unplaced: { kind: string; title: string; day: string }[];
};

// --- the conversation about the plan ---------------------------------------------------

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  /** What the proposal would change, in words. */
  changes: string[];
  warnings: string[];
  /** open = a proposal waiting for the user; outdated = something changed, or a newer one came. */
  status: "none" | "open" | "applied" | "discarded" | "outdated";
  created_at: string;
  /** The earliest day the proposal changes. */
  first_day: string | null;
};
/** `available` = Claude is set up. */
export type PlanChatState = { available: boolean; has_plan: boolean; messages: ChatMessage[] };
/** The calendar as it would be after a proposal. */
export type ChatPreview = {
  days: PlanDay[];
  events: Occurrence[];
  /** New and changed tasks. */
  tasks: Task[];
  /** Tasks to hide: deleted, or shown changed in `tasks`. */
  replaced_tasks: string[];
  days_off: DayOff[];
};
