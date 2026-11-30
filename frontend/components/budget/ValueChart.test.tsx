import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { linePath, ValueChart } from "./ValueChart";

const points = [
  { date: "2025-01-31", value: "10000.00", invested: "10000.00" },
  { date: "2025-02-28", value: "10400.00", invested: "10000.00" },
  { date: "2025-03-15", value: "12600.00", invested: "12000.00" },
];

describe("ValueChart", () => {
  it("draws lines, a step line for money put in", () => {
    expect(linePath([0, 10, 20], [5, 4, 3])).toBe("M0,5L10,4L20,3");
    expect(linePath([0, 10, 20], [5, 4, 3], true)).toBe("M0,5H10V4H20V3");
  });

  it("has a legend, labelled line ends and a table view", async () => {
    render(<ValueChart points={points} currency="PLN" label="IKE" />);
    expect(screen.getByRole("list", { name: "Legend" })).toHaveTextContent("ValuePut in");
    expect(screen.getByRole("img", { name: "IKE: value and money put in over time" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Table view" }));
    const rows = screen.getAllByRole("row");
    expect(rows).toHaveLength(4);
    expect(rows[3]).toHaveTextContent(/15 Mar 2025.*12 600,00 zł.*12 000,00 zł/);
  });

  it("waits for some history", () => {
    render(<ValueChart points={points.slice(0, 1)} currency="PLN" label="IKE" />);
    expect(screen.getByText(/once there is a month of history/)).toBeInTheDocument();
  });
});
