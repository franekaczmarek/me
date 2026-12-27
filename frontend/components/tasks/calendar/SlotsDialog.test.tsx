import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TaskSlot } from "@/lib/tasks/calendar/types";

const calendarApi = vi.hoisted(() => ({ taskSlots: vi.fn(), sickProposal: vi.fn(), applyTaskSlots: vi.fn(), changeBlockOn: vi.fn() }));
vi.mock("@/lib/tasks/calendar/api", () => ({ calendarApi }));
import { SlotsDialog } from "./SlotsDialog";

const TODAY = "2027-01-04";
const slot = (id: string, title: string, extra: Partial<TaskSlot> = {}): TaskSlot => ({ task_id: id, title, from_date: null, to_date: TODAY, to_time: "18:00:00", minutes: 30, estimated: false, ...extra });
const tap = slot("a", "Fix the tap");
const call = slot("b", "Call", { from_date: "2027-01-02", to_date: "2027-01-05", estimated: true });
const study = { block_id: "s", day: TODAY, kind: "study" as const, title: "Study", start_min: 960, end_min: 1020 };

function setup(sick?: { start: string; end: string }) {
  const props = { onClose: vi.fn(), onApplied: vi.fn() };
  render(<SlotsDialog today={TODAY} sick={sick} {...props} />);
  return props;
}

beforeEach(() => {
  vi.resetAllMocks();
  calendarApi.taskSlots.mockResolvedValue({ has_plan: true, changes: [tap, call], unplaced: [{ task_id: "c", title: "Paint", minutes: 300, reason: "Longer than any chores block (at most 60 min)" }] });
  calendarApi.sickProposal.mockResolvedValue({ blocks: [study], changes: [tap], unplaced: [] });
  calendarApi.applyTaskSlots.mockResolvedValue({ applied: 1 });
  calendarApi.changeBlockOn.mockResolvedValue(undefined);
});

describe("SlotsDialog", () => {
  it("proposes hours by day and applies the ticked ones", async () => {
    const props = setup();
    const tuesday = await screen.findByRole("region", { name: "Tuesday 5 January" });
    expect(within(tuesday).getByText("from Sat 2 Jan")).toBeInTheDocument();
    expect(within(tuesday).getByText("~30m")).toBeInTheDocument();
    expect(screen.getByText("Paint (5h). Longer than any chores block (at most 60 min)")).toBeInTheDocument();
    await userEvent.click(within(tuesday).getByRole("checkbox", { name: "Call, 18:00" }));
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(calendarApi.applyTaskSlots).toHaveBeenCalledWith(TODAY, [tap]);
    expect(props.onApplied).toHaveBeenCalled();
    expect(props.onClose).toHaveBeenCalled();
  });

  it("clears sick days: blocks left out, tasks moved", async () => {
    setup({ start: TODAY, end: TODAY });
    expect(await screen.findByRole("checkbox", { name: "Leave out Study on Mon 4 Jan" })).toBeChecked();
    await userEvent.click(screen.getByRole("checkbox", { name: "Fix the tap, 18:00" }));
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(calendarApi.changeBlockOn).toHaveBeenCalledWith("s", TODAY, null);
    expect(calendarApi.applyTaskSlots).not.toHaveBeenCalled();
  });

  it("doesn't ask when nothing gives way on sick days", async () => {
    calendarApi.sickProposal.mockResolvedValue({ blocks: [], changes: [], unplaced: [] });
    const props = setup({ start: TODAY, end: TODAY });
    await waitFor(() => expect(props.onClose).toHaveBeenCalled());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("says when every task has its hour, and when there is no plan", async () => {
    calendarApi.taskSlots.mockResolvedValueOnce({ has_plan: true, changes: [], unplaced: [] });
    setup();
    expect(await screen.findByText("Every task has its hour already.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Apply" })).not.toBeInTheDocument();
  });

  it("stays open with the reason when saving fails", async () => {
    calendarApi.applyTaskSlots.mockRejectedValueOnce(new Error("down"));
    const props = setup();
    await userEvent.click(await screen.findByRole("button", { name: "Apply" }));
    expect(await screen.findByText("down")).toBeInTheDocument();
    expect(props.onClose).not.toHaveBeenCalled();
  });
});
