// Shapes returned by the backend to-do API.

export type Priority = "low" | "normal" | "high";
export type TaskStatus = "open" | "done" | "missed";

export type Task = {
  id: string;
  title: string;
  notes: string;
  /** YYYY-MM-DD; null = in the inbox. */
  planned_date: string | null;
  /** "HH:MM:SS" on that day; empty = any time. */
  planned_time?: string | null;
  deadline: string | null;
  duration_min: number | null;
  priority: Priority;
  /** Must happen on its day; the planner won't move it. */
  fixed_day: boolean;
  status: TaskStatus;
  completed_at: string | null;
  first_planned_date: string | null;
  postponed_count: number;
  routine_id: string | null;
  occurrence_date: string | null;
  position: number;
  created_at: string;
  /** Created for this calendar event occurrence. */
  source_event_id?: string | null;
  source_occurrence_date?: string | null;
  /** Created from this email (Mail tab digest). */
  source_mail_id?: string | null;
  /** Who created it. */
  user_id?: string | null;
  /** Shared with this household; null = private. */
  household_id?: string | null;
  /** The household member it's for; null = anyone. */
  assignee_id?: string | null;
  /** Who ticked it off. */
  completed_by?: string | null;
  /** Made by another app for one of its records (e.g. "budget" for a bill reminder). */
  source_app?: string | null;
  source_ref?: string | null;
};

/** A calendar event shown on a day of the to-do list. */
export type EventChip = {
  id: string;
  title: string;
  color: string;
  household_id?: string | null;
  start_time: string | null;
  end_time: string | null;
  all_day: boolean;
};

export type Day = {
  date: string;
  is_today: boolean;
  /** A past day that still has undone tasks. */
  is_overdue: boolean;
  is_work_day: boolean;
  /** Leave, holiday or sickness on this day (null on a normal weekend). */
  day_off?: { kind: "day_off" | "sick" | "unpaid"; label: string } | null;
  capacity_min: number;
  planned_min: number;
  /** Task time taken by calendar events (outside work hours on a work day). */
  event_min: number;
  events: EventChip[];
  tasks: Task[];
};

export type DaysFeed = { today: string; days: Day[]; inbox: Task[] };

export type TaskInput = Pick<
  Task,
  "title" | "notes" | "planned_date" | "deadline" | "duration_min" | "priority" | "fixed_day"
> &
  Partial<Pick<Task, "planned_time" | "household_id" | "assignee_id">>;

export type DayStats = { date: string; on_time: number; late: number; missed: number };

export type Stats = {
  days: number;
  done: number;
  on_time: number;
  late: number;
  overdue: number;
  missed: number;
  on_time_rate: number | null;
  avg_postponed: number | null;
  streak: number;
  last_week: DayStats[];
};

export type RoutineKind = "daily" | "weekdays" | "weekly" | "interval" | "monthly";

export type Routine = {
  id: string;
  title: string;
  notes: string;
  kind: RoutineKind;
  /** ISO weekdays, 1 = Monday … 7 = Sunday. */
  weekdays: number[] | null;
  interval_days: number | null;
  month_day: number | null;
  duration_min: number | null;
  priority: Priority;
  active: boolean;
  starts_on: string;
  created_at: string;
};

export type RoutineInput = Pick<Routine, "title" | "kind" | "weekdays" | "interval_days" | "month_day" | "duration_min" | "priority">;

export type PlanChange = {
  task_id: string;
  title: string;
  from_date: string | null;
  to_date: string | null;
  order: number;
  duration_min: number | null;
  reason: string;
};

export type Proposal = {
  summary: string;
  changes: PlanChange[];
  warnings: string[];
  days: { date: string; capacity_min: number; planned_min: number }[];
};

/** A task as Claude read it from free text; not saved until the user adds it. */
export type Draft = Pick<TaskInput, "title" | "planned_date" | "deadline" | "duration_min" | "priority" | "fixed_day" | "notes"> & {
  /** Claude guessed the duration (shown as "~1h"). */
  duration_estimated: boolean;
};

export type ParseResult = { tasks: Draft[]; warnings: string[] };

export type LeaderboardPeriod = "week" | "month";

export type LeaderboardPerson = {
  user_id: string;
  name: string;
  color: string;
  is_me: boolean;
  done: number;
  minutes: number;
  on_time: number;
  on_time_rate: number | null;
};

export type Leaderboard = { period: LeaderboardPeriod; start: string; end: string; people: LeaderboardPerson[] };

/** A tiny everyday thing or habit, with its own statistics (never a task). */
export type Daily = {
  id: string;
  title: string;
  /** ISO weekdays it is due on, 1 = Monday. */
  weekdays: number[];
  starts_on: string;
  /** The last 7 days, oldest first; the last one is today. "off" = not due that day. */
  week: { date: string; status: "done" | "open" | "off" }[];
  streak: number;
  rate: number | null;
};
export type Dailies = { today: string; items: Daily[] };
export type DailyInput = { title: string; weekdays: number[] };
