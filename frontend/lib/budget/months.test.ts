import { describe, expect, it } from "vitest";
import { monthOf, monthShort, monthTitle, shiftMonth } from "./months";

describe("months", () => {
  it("moves between months across years", () => {
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-03", -14)).toBe("2025-01");
    expect(monthOf("2026-03-04")).toBe("2026-03");
  });

  it("names months", () => {
    expect(monthTitle("2026-03")).toBe("March 2026");
    expect(monthShort("2026-12")).toBe("Dec");
  });
});
