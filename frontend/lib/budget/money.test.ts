import { describe, expect, it } from "vitest";
import { formatMoney, fromCents, sumMoney, toCents } from "./money";

describe("budget money", () => {
  it("reads Polish and plain amounts into cents", () => {
    expect(toCents("1 234,50")).toBe(123450);
    expect(toCents("-54.2")).toBe(-5420);
    expect(toCents("+12")).toBe(1200);
    expect(toCents("0,05")).toBe(5);
    for (const bad of ["", "abc", "1.234", "1,2,3", "--1", "12."]) expect(toCents(bad)).toBeNull();
  });

  it("writes cents back as the API's decimal strings", () => {
    expect(fromCents(-5420)).toBe("-54.20");
    expect(fromCents(5)).toBe("0.05");
    expect(fromCents(0)).toBe("0.00");
  });

  it("adds exactly (no floating point drift)", () => {
    expect(sumMoney(["0.10", "0.20"])).toBe("0.30");
    expect(sumMoney(["-100.50", "20", "80.50"])).toBe("0.00");
  });

  it("formats in Polish with the currency", () => {
    const spaces = (s: string) => s.replace(/[  ]/g, " ");
    expect(spaces(formatMoney("-1234.5"))).toBe("-1234,50 zł"); // Polish groups from 5 digits
    expect(spaces(formatMoney("-12345.5"))).toBe("-12 345,50 zł");
    expect(spaces(formatMoney("5000", "PLN", { sign: true }))).toBe("+5000,00 zł");
    expect(spaces(formatMoney("12", "EUR"))).toBe("12,00 €");
  });
});
