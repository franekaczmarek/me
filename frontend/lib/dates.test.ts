import { describe, expect, it } from "vitest";
import { isoDay } from "./dates";

describe("isoDay", () => {
  it("formats the local day with padding", () => {
    expect(isoDay(new Date(2015, 5, 7, 23, 59))).toBe("2015-06-07");
    expect(isoDay(new Date(987, 0, 1))).toBe("0987-01-01");
  });
});
