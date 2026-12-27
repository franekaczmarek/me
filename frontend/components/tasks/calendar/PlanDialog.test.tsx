import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PlanPreview, WeekPlan } from "@/lib/tasks/calendar/types";

const calendarApi = vi.hoisted(() => ({ plans: vi.fn(), schedule: vi.fn(), previewPlan: vi.fn(), savePlan: vi.fn(), deletePlan: vi.fn() }));
vi.mock("@/lib/tasks/calendar/api", () => ({ calendarApi }));
import { PlanDialog } from "./PlanDialog";

const autumn: WeekPlan = {
  id: "p1",
  name: "Autumn",
  starts_on: "2026-09-01",
  ends_on: null,
  form: { sleep_start: "22:30:00", sleep_end: "06:30:00", work: [], items: [{ title: "Read", kind: "reading", minutes: 30, days: [1, 2], start: null }], buffer_min: 10 },
};
const balance = { minutes: { sleep: 480 }, event_min: 0, break_min: 0, free_min: 60, gaps: [] as [number, number][] };
const preview: PlanPreview = {
  blocks: [{ weekday: 1, key: "sleep:sleep", kind: "sleep", title: "Sleep", start_min: 0, end_min: 420, fixed: true }],
  conflicts: [],
  days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ ...balance, weekday })),
  shortens: null,
  blocked_by: null,
};

function setup() {
  const props = { onClose: vi.fn(), onSaved: vi.fn() };
  render(<PlanDialog today="2027-01-04" day="2027-01-04" {...props} />);
  return props;
}

beforeEach(() => {
  vi.resetAllMocks();
  calendarApi.plans.mockResolvedValue([]);
  calendarApi.schedule.mockResolvedValue({ work_days: [1, 2, 3], work_start: "09:00:00", work_end: "17:00:00", task_minutes_workday: 60, task_minutes_day_off: 60 });
  calendarApi.previewPlan.mockResolvedValue(preview);
  calendarApi.savePlan.mockResolvedValue({});
  calendarApi.deletePlan.mockResolvedValue(undefined);
});

describe("PlanDialog", () => {
  it("shows the week first and saves it after", async () => {
    const props = setup();
    await userEvent.click(await screen.findByRole("button", { name: "+ Activity" }));
    const added = screen.getByRole("group", { name: "Activity 5" });
    await userEvent.type(within(added).getByLabelText("Title"), "Gym");
    const gym = screen.getByRole("group", { name: "Gym" });
    await userEvent.click(within(gym).getByRole("button", { name: "Sunday" }));
    expect(screen.queryByRole("button", { name: "Save plan" })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Show my week" }));
    expect(await screen.findByRole("heading", { name: "Your week: 7h free" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save plan" }));
    const [id, plan, shorten] = calendarApi.savePlan.mock.calls[0];
    expect([id, shorten]).toEqual([null, false]);
    expect(plan.form.items.at(-1)).toEqual({ title: "Gym", kind: "activity", minutes: 60, days: [1, 2, 3, 4, 5, 6], start: null });
    expect(props.onSaved).toHaveBeenCalledWith(true);
    expect(props.onClose).toHaveBeenCalled();
  });

  it("names what doesn't fit, and drops an outdated preview", async () => {
    calendarApi.previewPlan.mockResolvedValue({ ...preview, conflicts: [{ weekday: 1, title: "Trip", kind: "leisure", minutes: 900, reason: "No room" }] });
    setup();
    await userEvent.click(await screen.findByRole("button", { name: "Show my week" }));
    expect(await screen.findByText("Mon: Trip (15h). No room")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Plan name"), "!");
    expect(screen.queryByRole("region", { name: "Preview" })).not.toBeInTheDocument();
  });

  it("asks before ending the plan that is running", async () => {
    calendarApi.previewPlan.mockResolvedValue({ ...preview, shortens: autumn });
    setup();
    await userEvent.click(await screen.findByRole("button", { name: "Show my week" }));
    expect(await screen.findByRole("button", { name: "Save plan" })).toBeDisabled();
    await userEvent.click(screen.getByRole("checkbox", { name: "End “Autumn” on Sun 3 Jan" }));
    await userEvent.click(screen.getByRole("button", { name: "Save plan" }));
    expect(calendarApi.savePlan).toHaveBeenCalledWith(null, expect.anything(), true);
  });

  it("can't be saved over a later plan", async () => {
    calendarApi.previewPlan.mockResolvedValue({ ...preview, blocked_by: { ...autumn, starts_on: "2027-02-01" } });
    setup();
    await userEvent.click(await screen.findByRole("button", { name: "Show my week" }));
    expect(await screen.findByText(/“Autumn” starts on Mon 1 Feb/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save plan" })).toBeDisabled();
  });

  it("opens the plan that is running, and deletes it only after a second click", async () => {
    calendarApi.plans.mockResolvedValue([autumn]);
    const props = setup();
    expect(await screen.findByLabelText("Plan name")).toHaveValue("Autumn");
    expect(screen.getByText(/There is no time for chores/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Delete…" }));
    expect(calendarApi.deletePlan).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(calendarApi.deletePlan).toHaveBeenCalledWith("p1");
    expect(props.onSaved).toHaveBeenCalledWith(false);
  });

  it("explains problems without asking the server, and shows its errors", async () => {
    setup();
    await userEvent.clear(await screen.findByLabelText("Plan name"));
    await userEvent.click(screen.getByRole("button", { name: "Show my week" }));
    expect(screen.getByText("Give the plan a name.")).toBeInTheDocument();
    expect(calendarApi.previewPlan).not.toHaveBeenCalled();
    calendarApi.previewPlan.mockRejectedValueOnce(new Error("down"));
    await userEvent.type(screen.getByLabelText("Plan name"), "January");
    await userEvent.click(screen.getByRole("button", { name: "Show my week" }));
    expect(await screen.findByText("down")).toBeInTheDocument();
  });
});
