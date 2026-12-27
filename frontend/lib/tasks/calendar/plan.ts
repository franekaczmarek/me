// Week plan helpers: kinds with their names and colours, form defaults, totals.
import type { WorkSchedule } from "./api";
import type { BlockKind, DayBlock, PlanDay, PlanForm, PlanInput, PlanItem } from "./types";

export const KINDS: Record<BlockKind, { label: string; color: string }> = {
  sleep: { label: "Sleep", color: "#9b87f5" },
  work: { label: "Work", color: "#56a8f5" },
  prep: { label: "Getting ready", color: "#3bbfc9" },
  commute: { label: "Commute", color: "#3bbfc9" },
  meal: { label: "Meals", color: "#f2c14e" },
  study: { label: "Study", color: "#ff7a6b" },
  reading: { label: "Reading", color: "#f27fb2" },
  activity: { label: "Activities", color: "#4cc9a0" },
  chores: { label: "Chores and tasks", color: "#ffa36c" },
  leisure: { label: "Pleasure", color: "#8fbf5a" },
  other: { label: "Other", color: "#a3a3ab" },
};

/** Kinds that can be added in the form (sleep and work have their own fields). */
export const ITEM_KINDS: BlockKind[] = ["meal", "chores", "study", "activity", "reading", "leisure", "other"];

export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const LONG_WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
export const EVERY_DAY = [1, 2, 3, 4, 5, 6, 7];

const hhmm = (time: string) => time.slice(0, 5);

export const newItem = (): PlanItem => ({ title: "", kind: "activity", minutes: 60, days: [...EVERY_DAY], start: null });

/** A first plan to start from: the user's work schedule, three meals and an hour for tasks. */
export function defaultPlan(today: string, schedule: WorkSchedule | null): PlanInput {
  const meal = (title: string, start: string, minutes: number): PlanItem => ({ title, kind: "meal", minutes, days: [...EVERY_DAY], start });
  return {
    name: "My week",
    starts_on: today,
    ends_on: null,
    form: {
      sleep_start: "23:00",
      sleep_end: "07:00",
      work: schedule?.work_days.length
        ? [{ days: schedule.work_days, start: hhmm(schedule.work_start), end: hhmm(schedule.work_end), prep_min: 30, commute_min: 0 }]
        : [],
      items: [meal("Breakfast", "07:30", 20), meal("Lunch", "13:00", 30), meal("Dinner", "19:00", 30), { ...newItem(), title: "Chores", kind: "chores" }],
      buffer_min: 10,
    },
  };
}

/** What is wrong with the form, in the user's words; null when it can be laid out. */
export function planProblem(plan: PlanInput): string | null {
  const { form } = plan;
  if (!plan.name.trim()) return "Give the plan a name.";
  if (!plan.starts_on) return "Choose the first day.";
  if (plan.ends_on && plan.ends_on < plan.starts_on) return "The last day can't be before the first one.";
  if (!form.sleep_start || !form.sleep_end || hhmm(form.sleep_start) === hhmm(form.sleep_end)) return "Sleep needs two different times.";
  for (const w of form.work) {
    if (!w.days.length) return "Choose the work days.";
    if (!w.start || !w.end || hhmm(w.end) <= hhmm(w.start)) return "Work must end after it starts, on the same day.";
  }
  for (const i of form.items) {
    if (!i.title.trim()) return "Name every activity.";
    if (!i.days.length) return `Choose the days of “${i.title}”.`;
    if (!(i.minutes >= 5)) return `“${i.title}” needs at least 5 minutes.`;
  }
  return null;
}

/** Kinds that are ticked off; the others count as done. */
export const TICKED: BlockKind[] = ["chores", "study", "activity", "reading"];

/** Kinds that give way by the ranking, so a single block can be made more or less important. */
export const RANKED: BlockKind[] = [...TICKED, "leisure"];

export const blockKey = (b: DayBlock) => b.block_id ?? b.override_id!;

/** Minutes ticked off per kind. */
export function doneMinutes(days: PlanDay[], kind: BlockKind): number {
  return days.flatMap((d) => d.blocks).reduce((n, b) => (b.kind === kind && b.done ? n + b.end_min - b.start_min : n), 0);
}

/** Task time in To-do comes from chores blocks, so a plan without them leaves none. */
export const hasChores = (form: PlanForm) => form.items.some((i) => i.kind === "chores");

/** Minutes per kind over several days, longest first. */
export function totals(days: PlanDay[]): { kind: BlockKind; minutes: number }[] {
  const sum = new Map<BlockKind, number>();
  for (const d of days) for (const [kind, m] of Object.entries(d.minutes)) sum.set(kind as BlockKind, (sum.get(kind as BlockKind) ?? 0) + m);
  return [...sum].map(([kind, minutes]) => ({ kind, minutes })).sort((a, b) => b.minutes - a.minutes);
}

/** 1050 → "17:30"; the end of the day is "24:00". */
export const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
