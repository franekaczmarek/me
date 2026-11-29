import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { niceStep, TrendChart } from "./TrendChart";

const points = [
  { month: "2026-01", income: "8000.00", spending: "6500.40" },
  { month: "2026-02", income: "0.00", spending: "0.00" },
  { month: "2026-03", income: "8450.00", spending: "9000.00" },
];

describe("TrendChart", () => {
  it("picks round gridline steps", () => {
    expect(niceStep(9000)).toBe(2500);
    expect(niceStep(400)).toBe(100);
    expect(niceStep(0)).toBe(1);
  });

  it("draws a pair of bars per month (none for zero) with a legend", () => {
    const { container } = render(<TrendChart points={points} currency="PLN" />);
    expect(container.querySelectorAll("path")).toHaveLength(4);
    expect(within(screen.getByRole("list", { name: "Legend" })).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Income", "Spending"]);
  });

  it("shows a month's numbers on hover or keyboard focus", () => {
    render(<TrendChart points={points} currency="PLN" />);
    const march = screen.getByRole("img", { name: /^March 2026: income 8450,00/ });
    fireEvent.focus(march);
    const tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent("March 2026");
    expect(tip.textContent?.replace(/[  ]/g, " ")).toContain("Net -550,00 zł");
    fireEvent.blur(march);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("switches to a table with every value", async () => {
    render(<TrendChart points={points} currency="PLN" />);
    await userEvent.click(screen.getByRole("button", { name: "Table" }));
    const rows = screen.getAllByRole("row");
    expect(rows).toHaveLength(4);
    expect(rows[1].textContent?.replace(/[  ]/g, " ")).toBe("January 20268000,00 zł6500,40 zł+1499,60 zł");
  });
});
