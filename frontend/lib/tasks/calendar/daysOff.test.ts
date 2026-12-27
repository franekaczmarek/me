import { describe, expect, it } from "vitest";
import type { DayOff } from "./api";
import { dayOffIcon, dayOffName, dayOffOn } from "./daysOff";

const off = (kind: DayOff["kind"], start_date: string, end_date: string, label = ""): DayOff => ({ id: kind, kind, start_date, end_date, label });

describe("days off", () => {
  it("finds the absence of a day, sick leave first", () => {
    const all = [off("day_off", "2026-03-02", "2026-03-06", "Trip"), off("sick", "2026-03-04", "2026-03-04")];
    expect(dayOffOn(all, "2026-03-02")?.kind).toBe("day_off");
    expect(dayOffOn(all, "2026-03-04")?.kind).toBe("sick");
    expect(dayOffOn(all, "2026-03-07")).toBeUndefined();
  });

  it("names it by its label, else by its kind", () => {
    expect(dayOffName({ kind: "sick", label: "Flu" })).toBe("Flu");
    expect(dayOffName({ kind: "sick", label: "" })).toBe("Sick");
    expect(dayOffIcon({ kind: "sick" })).not.toBe(dayOffIcon({ kind: "day_off" }));
  });
});
