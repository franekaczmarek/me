import { describe, expect, it } from "vitest";
import { clock, defaultPlan, hasChores, planProblem, totals } from "./plan";
import type { PlanDay } from "./types";

const schedule = { work_days: [1, 2, 3], work_start: "08:00:00", work_end: "16:00:00", task_minutes_workday: 60, task_minutes_day_off: 60 };
const plan = defaultPlan("2027-01-04", schedule);

describe("week plan helpers", () => {
  it("starts from the work schedule, with time for tasks", () => {
    expect(plan.form.work).toEqual([{ days: [1, 2, 3], start: "08:00", end: "16:00", prep_min: 30, commute_min: 0 }]);
    expect(hasChores(plan.form)).toBe(true);
    expect(planProblem(plan)).toBeNull();
    expect(defaultPlan("2027-01-04", null).form.work).toEqual([]);
  });

  it("says what is wrong", () => {
    const form = (change: object) => planProblem({ ...plan, form: { ...plan.form, ...change } });
    const work = plan.form.work[0];
    const item = plan.form.items[0];
    expect(planProblem({ ...plan, name: " " })).toBe("Give the plan a name.");
    expect(planProblem({ ...plan, ends_on: "2027-01-01" })).toBe("The last day can't be before the first one.");
    expect(form({ sleep_end: "23:00:00" })).toBe("Sleep needs two different times.");
    expect(form({ work: [{ ...work, days: [] }] })).toBe("Choose the work days.");
    expect(form({ work: [{ ...work, end: "07:00" }] })).toMatch(/Work must end/);
    expect(form({ items: [{ ...item, title: "" }] })).toBe("Name every activity.");
    expect(form({ items: [{ ...item, days: [] }] })).toBe("Choose the days of “Breakfast”.");
    expect(form({ items: [{ ...item, minutes: 0 }] })).toMatch(/at least 5 minutes/);
  });

  it("adds up kinds over days", () => {
    const day = (minutes: PlanDay["minutes"]) => ({ minutes }) as PlanDay;
    expect(totals([day({ sleep: 480, study: 60 }), day({ sleep: 480, work: 500 })])).toEqual([
      { kind: "sleep", minutes: 960 },
      { kind: "work", minutes: 500 },
      { kind: "study", minutes: 60 },
    ]);
    expect([clock(1050), clock(1440), clock(0)]).toEqual(["17:30", "24:00", "00:00"]);
  });
});
