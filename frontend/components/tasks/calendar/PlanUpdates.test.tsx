import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calendarApi = vi.hoisted(() => ({ replan: vi.fn(), undoReplan: vi.fn(), seenReplan: vi.fn(), priorities: vi.fn(), savePriorities: vi.fn() }));
vi.mock("@/lib/tasks/calendar/api", () => ({ calendarApi }));
import { PlanUpdates } from "./PlanUpdates";

const change = { kind: "study", title: "Study", from_day: "2027-01-04", from_min: 1020, to_day: "2027-01-05", to_min: 420, reason: "Not done in time, took the place of Book" };
const gone = { ...change, kind: "reading", title: "Book", from_day: "2027-01-05", from_min: 420, to_day: null, to_min: null, reason: "Made room for Study" };
const quiet = { auto: true, changed: false, groups: [], unplaced: [] };
const news = { ...quiet, changed: true, groups: [{ id: "g1", changes: [change, gone] }] };

const settle = (ms = 1000) => act(() => vi.advanceTimersByTimeAsync(ms));
const click = async (name: string | RegExp) => {
  fireEvent.click(screen.getByRole("button", { name }));
  await settle(0);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  localStorage.clear();
  calendarApi.replan.mockResolvedValue(quiet);
  calendarApi.seenReplan.mockResolvedValue(undefined);
});
afterEach(() => vi.useRealTimers());

describe("PlanUpdates", () => {
  it("shows nothing when nothing changed, and checks again after changes and as time passes", async () => {
    const onChanged = vi.fn();
    const { container, rerender } = render(<PlanUpdates version={0} onChanged={onChanged} />);
    rerender(<PlanUpdates version={1} onChanged={onChanged} />);
    await settle();
    expect(calendarApi.replan).toHaveBeenCalledTimes(1); // quick changes are checked once
    expect(calendarApi.replan).toHaveBeenCalledWith(expect.stringMatching(/^\d{4}-\d\d-\d\d$/), expect.stringMatching(/^\d\d:\d\d$/));
    expect(container).toBeEmptyDOMElement();
    await settle(5 * 60_000);
    expect(calendarApi.replan).toHaveBeenCalledTimes(2);
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("says what moved where and why, and undoes a group", async () => {
    calendarApi.replan.mockResolvedValue(news);
    calendarApi.undoReplan.mockResolvedValue({ restored: 2 });
    const onChanged = vi.fn();
    render(<PlanUpdates version={0} onChanged={onChanged} />);
    await settle();
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Mon 4 Jan 17:00 → Tue 5 Jan 07:00")).toBeInTheDocument();
    expect(screen.getByText("Tue 5 Jan 07:00, didn't fit anywhere")).toBeInTheDocument();
    expect(screen.getByText("Made room for Study")).toBeInTheDocument();
    await click("Undo Study, Book");
    expect(calendarApi.undoReplan).toHaveBeenCalledWith("g1");
    expect(onChanged).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
  });

  it("says when an undo came too late", async () => {
    calendarApi.replan.mockResolvedValue(news);
    calendarApi.undoReplan.mockResolvedValue({ restored: 0 });
    render(<PlanUpdates version={0} onChanged={vi.fn()} />);
    await settle();
    await click("Undo Study, Book");
    expect(screen.getByText("It was changed again since, so it stays as it is.")).toBeInTheDocument();
  });

  it("lists what didn't fit until it is dismissed", async () => {
    calendarApi.replan.mockResolvedValue({ ...quiet, unplaced: [{ kind: "study", title: "Study", day: "2027-01-04" }] });
    const { rerender } = render(<PlanUpdates version={0} onChanged={vi.fn()} />);
    await settle();
    expect(screen.getByText("Study from Mon 4 Jan: no room in the next days")).toBeInTheDocument();
    await click("Got it");
    expect(calendarApi.seenReplan).not.toHaveBeenCalled();
    rerender(<PlanUpdates version={1} onChanged={vi.fn()} />);
    await settle();
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
  });

  it("stays quiet when a check fails", async () => {
    calendarApi.replan.mockRejectedValueOnce(new Error("offline"));
    const { container } = render(<PlanUpdates version={0} onChanged={vi.fn()} />);
    await settle();
    expect(container).toBeEmptyDOMElement();
  });

  it("changes the ranking by buttons or dragging, and the switch", async () => {
    calendarApi.replan.mockResolvedValue(news);
    calendarApi.priorities.mockResolvedValue({ ranking: ["chores", "study", "activity", "reading", "leisure"], auto: true });
    calendarApi.savePriorities.mockResolvedValue({});
    render(<PlanUpdates version={0} onChanged={vi.fn()} />);
    await settle();
    await click("Priorities");
    expect(screen.getByRole("button", { name: "Move Chores and tasks up" })).toBeDisabled();
    await click("Move Study up");
    const rows = [...screen.getByRole("list", { name: "Ranking" }).children];
    rows.forEach((r, i) => vi.spyOn(r, "getBoundingClientRect").mockReturnValue({ top: i * 50, bottom: i * 50 + 50 } as DOMRect));
    const reading = screen.getByTestId("drag-reading");
    fireEvent.pointerDown(reading, { pointerId: 1, clientY: 170 });
    fireEvent.pointerMove(reading, { pointerId: 1, clientY: 10 });
    fireEvent.pointerUp(reading, { pointerId: 1 });
    fireEvent.click(screen.getByRole("checkbox"));
    await click("Save");
    expect(calendarApi.savePriorities).toHaveBeenCalledWith(
      { ranking: ["reading", "study", "chores", "activity", "leisure"], auto: false }, expect.any(String), expect.any(String),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
