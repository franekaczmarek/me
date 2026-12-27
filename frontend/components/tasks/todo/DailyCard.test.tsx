import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Daily } from "@/lib/tasks/todo/types";
import { DailyCard } from "./DailyCard";

const todoApi = vi.hoisted(() => ({
  dailies: vi.fn(),
  createDaily: vi.fn(),
  updateDaily: vi.fn(),
  deleteDaily: vi.fn(),
  checkDaily: vi.fn(),
}));
vi.mock("@/lib/tasks/todo/api", () => ({ todoApi }));

const TODAY = "2026-03-04"; // Wednesday
const DATES = ["2026-02-26", "2026-02-27", "2026-02-28", "2026-03-01", "2026-03-02", "2026-03-03", TODAY];
/** `week`: one letter per day, d = done, o = open, - = not due. */
const daily = (title: string, week: string, fields: Partial<Daily> = {}): Daily => ({
  id: title.toLowerCase(),
  title,
  weekdays: [1, 2, 3, 4, 5, 6, 7],
  starts_on: "2026-01-01",
  week: DATES.map((date, i) => ({ date, status: week[i] === "d" ? "done" : week[i] === "o" ? "open" : "off" })),
  streak: 0,
  rate: null,
  ...fields,
});
const water = daily("Water", "ddoddoo", { streak: 2, rate: 0.8 });
const pills = daily("Pills", "dddddod", { streak: 1, rate: 0.5 });
const gym = daily("Vitamin", "-d--d--", { weekdays: [1, 5], streak: 2, rate: 1 });

const answer = (...items: Daily[]) => ({ today: TODAY, items });
const box = (name: string) => screen.getByRole("checkbox", { name });

beforeEach(() => {
  vi.resetAllMocks();
  todoApi.dailies.mockResolvedValue(answer(water, pills, gym));
  for (const fn of [todoApi.createDaily, todoApi.updateDaily, todoApi.deleteDaily, todoApi.checkDaily]) {
    fn.mockResolvedValue(undefined);
  }
});

describe("DailyCard", () => {
  it("shows today's things with the score, and everything in the week grid", async () => {
    render(<DailyCard />);
    expect(await screen.findByText("1 of 2 today")).toBeInTheDocument();
    expect(box("Water")).not.toBeChecked();
    expect(box("Pills")).toBeChecked();
    expect(screen.queryByRole("checkbox", { name: "Vitamin" })).not.toBeInTheDocument(); // not due today

    const row = within(screen.getByRole("group", { name: "Last 7 days" })).getByRole("listitem", { name: "Vitamin" });
    expect(row).toHaveTextContent("2-day streak · 100%");
    expect(within(row).getAllByRole("button")).toHaveLength(2); // only the due days can be ticked
  });

  it("ticks off at once, then shows the new streak", async () => {
    let finish = () => {};
    todoApi.checkDaily.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    render(<DailyCard />);
    await userEvent.click(await screen.findByRole("checkbox", { name: "Water" }));
    expect(box("Water")).toBeChecked();
    expect(screen.getByText("2 of 2 today")).toBeInTheDocument();
    expect(todoApi.checkDaily).toHaveBeenCalledWith("water", TODAY, true);

    todoApi.dailies.mockResolvedValue(answer({ ...water, streak: 3, week: daily("", "ddodddd").week }));
    finish();
    expect(await screen.findByText(/3-day streak/)).toBeInTheDocument();
  });

  it("changes a past day in the grid", async () => {
    render(<DailyCard />);
    await userEvent.click(await screen.findByRole("button", { name: /^Water, Tue,? 3 Mar, not done$/ }));
    expect(todoApi.checkDaily).toHaveBeenCalledWith("water", "2026-03-03", true);
    await userEvent.click(screen.getByRole("button", { name: /^Pills, Mon,? 2 Mar, done$/ }));
    expect(todoApi.checkDaily).toHaveBeenLastCalledWith("pills", "2026-03-02", false);
  });

  it("saves quick clicks in order and reloads once after the last", async () => {
    const finishers: (() => void)[] = [];
    todoApi.checkDaily.mockImplementation(() => new Promise<void>((resolve) => finishers.push(resolve)));
    render(<DailyCard />);
    await userEvent.click(await screen.findByRole("checkbox", { name: "Water" }));
    await userEvent.click(box("Water"));
    expect(box("Water")).not.toBeChecked();
    expect(todoApi.checkDaily).toHaveBeenCalledTimes(1); // the second waits for the first
    finishers[0]();
    await waitFor(() => expect(todoApi.checkDaily).toHaveBeenLastCalledWith("water", TODAY, false));
    expect(todoApi.dailies).toHaveBeenCalledTimes(1);
    finishers[1]();
    await waitFor(() => expect(todoApi.dailies).toHaveBeenCalledTimes(2));
  });

  it("puts the tick back when saving fails", async () => {
    todoApi.checkDaily.mockRejectedValueOnce(new Error("Database unavailable"));
    render(<DailyCard />);
    await userEvent.click(await screen.findByRole("checkbox", { name: "Water" }));
    expect(await screen.findByText("Database unavailable")).toBeInTheDocument();
    expect(box("Water")).not.toBeChecked();
  });

  it("starts with a hint and a form, and adds a thing for chosen days", async () => {
    todoApi.dailies.mockResolvedValueOnce(answer());
    render(<DailyCard />);
    expect(await screen.findByText(/Small things to tick off/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(screen.getByText("Enter a name.")).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText("Name"), " Water ");
    for (const day of ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]) {
      await userEvent.click(screen.getByRole("button", { name: day }));
    }
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(screen.getByText("Pick at least one day.")).toBeInTheDocument();
    expect(todoApi.createDaily).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Fri" }));
    await userEvent.click(screen.getByRole("button", { name: "Mon" }));
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(todoApi.createDaily).toHaveBeenCalledWith({ title: "Water", weekdays: [1, 5] });
    expect(await screen.findByRole("checkbox", { name: "Water" })).toBeInTheDocument();
  });

  it("keeps what was typed when adding fails", async () => {
    todoApi.dailies.mockResolvedValueOnce(answer());
    todoApi.createDaily.mockRejectedValueOnce(new Error("offline"));
    render(<DailyCard />);
    await userEvent.type(await screen.findByLabelText("Name"), "Water{Enter}");
    expect(await screen.findByText("offline")).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveValue("Water");
  });

  it("renames, and deletes only after confirming", async () => {
    render(<DailyCard />);
    await userEvent.click(await screen.findByRole("button", { name: "Edit daily things" }));
    expect(screen.getByText("Mon, Fri")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Edit Water" }));
    await userEvent.clear(screen.getByLabelText("Name"));
    await userEvent.type(screen.getByLabelText("Name"), "Tea");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(todoApi.updateDaily).toHaveBeenCalledWith("water", { title: "Tea", weekdays: [1, 2, 3, 4, 5, 6, 7] });

    await userEvent.click(await screen.findByRole("button", { name: "Delete Pills" }));
    await userEvent.click(screen.getByRole("button", { name: "Keep" }));
    expect(todoApi.deleteDaily).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Delete Pills" }));
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(todoApi.deleteDaily).toHaveBeenCalledWith("pills");
  });

  it("offers another try when loading fails", async () => {
    todoApi.dailies.mockRejectedValueOnce(new Error("offline"));
    render(<DailyCard />);
    expect(await screen.findByText("Could not load your daily things: offline")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("checkbox", { name: "Water" })).toBeInTheDocument();
    expect(screen.queryByText(/Could not load/)).not.toBeInTheDocument();
  });
});
