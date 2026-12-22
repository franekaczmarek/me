import { describe, expect, it } from "vitest";
import { defaultPlanYear, monthName, monthRange } from "./years";

describe("years", () => {
  it("plans next year from December", () => {
    expect(defaultPlanYear("2026-12-22")).toBe(2027);
    expect(defaultPlanYear("2027-02-01")).toBe(2027);
  });

  it("names months and ranges", () => {
    expect(monthName(2)).toBe("Feb");
    expect(monthRange(1, 12)).toBe("the whole year");
    expect(monthRange(7, 7)).toBe("Jul");
    expect(monthRange(1, 6)).toBe("Jan–Jun");
  });
});
