// Backend calls used by the to-do module.
import { api } from "@/lib/api";
import { isoDay } from "@/lib/dates";
import type { Dailies, DailyInput, DaysFeed, ParseResult, PlanChange, Proposal, Routine, RoutineInput, Stats, Task, TaskInput, Leaderboard, LeaderboardPeriod } from "./types";

const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

/** The user's local date (YYYY-MM-DD): "today" follows their time zone, not the server's. */
export const localToday = () => isoDay(new Date());

export const todoApi = {
  /** `sync: false` skips creating routine occurrences (not needed right after a change). */
  days: (sync = true) => api<DaysFeed>(`/todo/days?today=${localToday()}${sync ? "" : "&sync=false"}`),
  /** Tasks planned in [start, end] (for the calendar). */
  tasks: (start: string, end: string) => api<Task[]>(`/todo/tasks?start=${start}&end=${end}`),
  createTask: (input: Partial<TaskInput> & { title: string }) => api<Task>("/todo/tasks", json("POST", input)),
  updateTask: (id: string, input: Partial<TaskInput> & { position?: number }) =>
    api<Task>(`/todo/tasks/${id}`, json("PATCH", input)),
  completeTask: (id: string) => api<Task>(`/todo/tasks/${id}/complete`, json("POST", { today: localToday() })),
  /** Marks a task as not done: it leaves the feed and counts as missed. */
  skipTask: (id: string) => api<Task>(`/todo/tasks/${id}/skip`, { method: "POST" }),
  reopenTask: (id: string) => api<Task>(`/todo/tasks/${id}/reopen`, { method: "POST" }),
  deleteTask: (id: string) => api<void>(`/todo/tasks/${id}`, { method: "DELETE" }),

  /** Claude reads free text into task drafts for a preview; saves nothing. */
  parse: (text: string) => api<ParseResult>("/todo/parse", json("POST", { text, today: localToday() })),

  /** Asks Claude for a plan of the next `days` days; changes nothing. */
  plan: (days = 7) => api<Proposal>("/todo/plan", json("POST", { today: localToday(), days })),
  applyPlan: (changes: PlanChange[]) =>
    api<{ applied: number }>(
      "/todo/plan/apply",
      json("POST", {
        today: localToday(),
        changes: changes.map((c) => ({ task_id: c.task_id, to_date: c.to_date, order: c.order })),
      }),
    ),

  stats: (days = 30) => api<Stats>(`/todo/stats?today=${localToday()}&days=${days}`),
  leaderboard: (period: LeaderboardPeriod) =>
    api<Leaderboard>(`/todo/leaderboard?today=${localToday()}&period=${period}`),

  routines: () => api<Routine[]>("/todo/routines"),
  createRoutine: (input: RoutineInput) => api<Routine>("/todo/routines", json("POST", input)),
  updateRoutine: (id: string, input: Partial<RoutineInput> & { active?: boolean }) =>
    api<Routine>(`/todo/routines/${id}?today=${localToday()}`, json("PATCH", input)),
  deleteRoutine: (id: string) => api<void>(`/todo/routines/${id}?today=${localToday()}`, { method: "DELETE" }),

  dailies: () => api<Dailies>(`/todo/dailies?today=${localToday()}`),
  createDaily: (input: DailyInput) => api<unknown>(`/todo/dailies?today=${localToday()}`, json("POST", input)),
  updateDaily: (id: string, input: DailyInput) => api<unknown>(`/todo/dailies/${id}`, json("PATCH", input)),
  deleteDaily: (id: string) => api<void>(`/todo/dailies/${id}`, { method: "DELETE" }),
  /** Ticks a daily thing off on `day` (one of the last 7 days), or takes the tick back. */
  checkDaily: (id: string, day: string, done: boolean) =>
    api<void>(`/todo/dailies/${id}/checks/${day}?today=${localToday()}`, { method: done ? "PUT" : "DELETE" }),
};
