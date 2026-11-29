import { describe, expect, it } from "vitest";
import { daysUntil, describeSchedule, dueLabel } from "./recurring";

describe("recurring labels", () => {
  it("describes schedules", () => {
    expect(describeSchedule("monthly", 1, "2026-01-10")).toBe("Every month on the 10th");
    expect(describeSchedule("monthly", 3, "2026-01-01")).toBe("Every 3 months on the 1st");
    expect(describeSchedule("monthly", 1, "2026-01-22")).toBe("Every month on the 22nd");
    expect(describeSchedule("monthly", 1, "2026-01-12")).toBe("Every month on the 12th");
    expect(describeSchedule("weekly", 2, "2026-03-02")).toBe("Every 2 weeks on Monday");
    expect(describeSchedule("yearly", 1, "2026-03-03")).toBe("Every year on 3 March");
  });

  it("says when something is due", () => {
    expect(daysUntil("2026-04-01", "2026-03-30")).toBe(2);
    expect(dueLabel("2026-03-04", "2026-03-04")).toBe("today");
    expect(dueLabel("2026-03-05", "2026-03-04")).toBe("tomorrow");
    expect(dueLabel("2026-03-14", "2026-03-04")).toBe("in 10 days");
    expect(dueLabel("2026-03-03", "2026-03-04")).toBe("1 day late");
    expect(dueLabel("2026-02-25", "2026-03-04")).toBe("7 days late");
  });
});
