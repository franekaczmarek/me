import { fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Bill, CalendarEvent, PlanDay, Occurrence, Summary } from "@/lib/tasks/calendar/types";
import type { Task } from "@/lib/tasks/todo/types";
import { CalendarModule } from "./CalendarModule";

const calendarApi = vi.hoisted(() => ({
  schedule: vi.fn(),
  saveSchedule: vi.fn(),
  daysOff: vi.fn(),
  addDayOff: vi.fn(),
  deleteDayOff: vi.fn(),
  setDayOff: vi.fn(),
  bills: vi.fn(),
  payBill: vi.fn(),
  planDays: vi.fn(),
  replan: vi.fn(),
  checkBlock: vi.fn(),
  setImportance: vi.fn(),
  moveExtra: vi.fn(),
  deleteExtra: vi.fn(),
  taskSlots: vi.fn(),
  sickProposal: vi.fn(),
  applyTaskSlots: vi.fn(),
  changeBlockOn: vi.fn(),
  moveBlock: vi.fn(),
  restoreBlockOn: vi.fn(),
  occurrences: vi.fn(),
  event: vi.fn(),
  createEvent: vi.fn(),
  saveEvent: vi.fn(),
  deleteEvent: vi.fn(),
  summary: vi.fn(),
  suggest: vi.fn(),
  applySuggestions: vi.fn(),
  parse: vi.fn(),
  chat: vi.fn(),
  say: vi.fn(),
  clearChat: vi.fn(),
  previewProposal: vi.fn(),
  applyProposal: vi.fn(),
  discardProposal: vi.fn(),
  plans: vi.fn(),
  previewPlan: vi.fn(),
  savePlan: vi.fn(),
}));
vi.mock("@/lib/tasks/calendar/api", () => ({ calendarApi }));
const todoApi = vi.hoisted(() => ({
  tasks: vi.fn(),
  updateTask: vi.fn(),
  completeTask: vi.fn(),
  reopenTask: vi.fn(),
  deleteTask: vi.fn(),
}));
vi.mock("@/lib/tasks/todo/api", () => ({ localToday: () => "2026-10-11", todoApi }));
const household = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@/lib/useHousehold", () => ({ useHousehold: () => household.current, resetHouseholdCache: () => {} }));

const birthday: CalendarEvent = {
  id: "e1",
  title: "Mom's birthday",
  notes: "",
  location: "",
  start_date: "1965-10-25",
  end_date: "1965-10-25",
  start_time: null,
  end_time: null,
  color: "#f27fb2",
  recurrence: "yearly",
  recurrence_until: null,
  add_to_timeline: false,
  timeline_event_id: null,
};
const occurrence = (event: CalendarEvent, date: string, extra: Partial<Occurrence> = {}): Occurrence => ({
  ...event,
  start_date: date,
  end_date: date,
  all_day: event.start_time === null,
  occurrence_date: date,
  ...extra,
});
const doctor: CalendarEvent = { ...birthday, id: "e2", title: "Doctor", start_date: "2026-10-14", end_date: "2026-10-14", start_time: "15:30:00", end_time: "16:30:00", color: "#56a8f5", recurrence: "none" };
const summary: Summary = {
  month: { month: "2026-10-01", events: 2, event_minutes: 60, busiest_day: "2026-10-14", busiest_day_events: 1, days_off: 0, tasks_done: 3, tasks_open: 2, tasks_overdue: 1 },
  upcoming: [{ id: "e1", title: "Mom's birthday", color: "#f27fb2", start_date: "2026-10-25", end_date: "2026-10-25", start_time: null, all_day: true, occurrence_date: "2026-10-25", days_until: 14, has_task: true }],
};

const wine: Task = {
  id: "t1",
  title: "Buy wine",
  notes: "",
  planned_date: "2026-10-13",
  deadline: null,
  duration_min: null,
  priority: "high",
  fixed_day: false,
  status: "open",
  completed_at: null,
  first_planned_date: "2026-10-13",
  postponed_count: 0,
  routine_id: null,
  occurrence_date: null,
  position: 0,
  created_at: "",
  source_event_id: "e1",
  source_occurrence_date: "2026-10-25",
};

beforeEach(() => {
  localStorage.clear();
  todoApi.tasks.mockResolvedValue([wine]);
  todoApi.updateTask.mockResolvedValue(wine);
  todoApi.completeTask.mockResolvedValue(wine);
  todoApi.reopenTask.mockResolvedValue(wine);
  todoApi.deleteTask.mockResolvedValue(undefined);
  calendarApi.occurrences.mockResolvedValue([occurrence(doctor, "2026-10-14"), occurrence(birthday, "2026-10-25")]);
  calendarApi.daysOff.mockResolvedValue([{ id: "d1", start_date: "2026-10-30", end_date: "2026-10-30", label: "Holiday", kind: "day_off" }]);
  calendarApi.summary.mockResolvedValue(summary);
  calendarApi.bills.mockResolvedValue([]);
  calendarApi.planDays.mockResolvedValue([]);
  calendarApi.chat.mockResolvedValue({ available: false, has_plan: false, messages: [] });
  calendarApi.replan.mockResolvedValue({ auto: true, changed: false, groups: [], unplaced: [] });
  calendarApi.event.mockImplementation(async (id: string) => (id === "e1" ? birthday : doctor));
  calendarApi.createEvent.mockResolvedValue(doctor);
  calendarApi.saveEvent.mockResolvedValue(doctor);
  calendarApi.deleteEvent.mockResolvedValue(undefined);
  calendarApi.schedule.mockResolvedValue({ work_days: [1, 2, 3, 4, 5], work_start: "09:00:00", work_end: "17:00:00", task_minutes_workday: 180, task_minutes_day_off: 360 });
});

const grid = () => screen.getByRole("grid", { name: "Month" });
const findGrid = () => screen.findByRole("grid", { name: "Month" });

describe("CalendarModule", () => {
  it("shows the month with events, days off and the side cards", async () => {
    render(<CalendarModule />);
    expect(await within(await findGrid()).findByRole("button", { name: "Doctor, 15:30" })).toBeInTheDocument();
    expect(within(grid()).getByRole("button", { name: "Mom's birthday" })).toBeInTheDocument();
    expect(within(grid()).getByText("🌴 Holiday")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "October 2026", level: 1 })).toBeInTheDocument();
    expect(calendarApi.occurrences).toHaveBeenCalledWith("2026-09-28", "2026-11-08");
    expect(calendarApi.summary).toHaveBeenCalledWith("2026-10-01", "2026-10-11");

    const card = screen.getByRole("region", { name: "Month summary" });
    expect(within(card).getByText("1h")).toBeInTheDocument();
    expect(within(card).getByText("Overdue")).toBeInTheDocument();
    expect(within(card).getByText("Busiest day: Wed 14 Oct (1 event)")).toBeInTheDocument();
    const upcoming = screen.getByRole("region", { name: "Upcoming" });
    expect(within(upcoming).getByText("in 14 days")).toBeInTheDocument();
    expect(within(upcoming).getByText("✓ task")).toBeInTheDocument();
  });

  it("moves between months", async () => {
    render(<CalendarModule />);
    await within(await findGrid()).findByRole("button", { name: "Doctor, 15:30" });
    await userEvent.click(screen.getByRole("button", { name: "Next month" }));
    expect(screen.getByRole("heading", { name: "November 2026" })).toBeInTheDocument();
    expect(calendarApi.occurrences).toHaveBeenLastCalledWith("2026-10-26", "2026-12-06");
    expect(calendarApi.summary).toHaveBeenLastCalledWith("2026-11-01", "2026-10-11");
    await userEvent.click(screen.getByRole("button", { name: "Previous month" }));
    await userEvent.click(screen.getByRole("button", { name: "Previous month" }));
    expect(screen.getByRole("heading", { name: "September 2026" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Today" }));
    expect(screen.getByRole("heading", { name: "October 2026", level: 1 })).toBeInTheDocument();
  });

  it("creates an event by clicking a day", async () => {
    render(<CalendarModule />);
    await within(await findGrid()).findByRole("button", { name: "Doctor, 15:30" });
    await userEvent.click(within(grid()).getByRole("gridcell", { name: "Thursday 22 October" }));
    const panel = screen.getByRole("complementary", { name: "New event" });
    expect(within(panel).getByLabelText("Starts")).toHaveValue("2026-10-22");
    await userEvent.type(within(panel).getByLabelText("Title"), "Haircut");
    await userEvent.click(within(panel).getByLabelText("All day"));
    await userEvent.click(within(panel).getByRole("button", { name: "Add event" }));
    expect(calendarApi.createEvent).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Haircut", start_date: "2026-10-22", end_date: "2026-10-22", start_time: "09:00", end_time: "10:00" }),
    );
    expect(screen.queryByRole("complementary", { name: "New event" })).not.toBeInTheDocument();
    expect(calendarApi.occurrences).toHaveBeenCalledTimes(2);
  });

  it("edits and deletes a whole event", async () => {
    render(<CalendarModule />);
    await userEvent.click(await within(await findGrid()).findByRole("button", { name: "Mom's birthday" }));
    const panel = await screen.findByRole("complementary", { name: "Edit event" });
    expect(calendarApi.event).toHaveBeenCalledWith("e1");
    expect(within(panel).getByLabelText("Starts")).toHaveValue("1965-10-25");
    expect(within(panel).getByText("Changes apply to every repeat of this event.")).toBeInTheDocument();
    await userEvent.click(within(panel).getByRole("button", { name: "Lavender" }));
    await userEvent.click(within(panel).getByRole("button", { name: "Save changes" }));
    expect(calendarApi.saveEvent).toHaveBeenCalledWith("e1", expect.objectContaining({ color: "#9b87f5", recurrence: "yearly" }));

    await userEvent.click(within(grid()).getByRole("button", { name: "Mom's birthday" }));
    const again = await screen.findByRole("complementary", { name: "Edit event" });
    await userEvent.click(within(again).getByRole("button", { name: "Delete…" }));
    await userEvent.click(within(again).getByRole("button", { name: "Delete every repeat" }));
    expect(calendarApi.deleteEvent).toHaveBeenCalledWith("e1");
  });

  it("opens an upcoming event", async () => {
    render(<CalendarModule />);
    const upcoming = screen.getByRole("region", { name: "Upcoming" });
    await userEvent.click(await within(upcoming).findByText("Mom's birthday"));
    expect(await screen.findByRole("complementary", { name: "Edit event" })).toBeInTheDocument();
  });

  it("lists a day and shows what does not fit", async () => {
    const many = ["A", "B", "C", "D", "E"].map((t, i) => occurrence({ ...doctor, id: `m${i}`, title: t }, "2026-10-14"));
    calendarApi.occurrences.mockResolvedValue(many);
    render(<CalendarModule />);
    await userEvent.click(await within(await findGrid()).findByRole("button", { name: "+2 more" }));
    const day = screen.getByRole("complementary", { name: "Wednesday 14 October" });
    expect(within(day).getAllByRole("listitem")).toHaveLength(5);
    await userEvent.click(within(day).getByRole("button", { name: "+ Add event" }));
    expect(within(screen.getByRole("complementary", { name: "New event" })).getByLabelText("Starts")).toHaveValue("2026-10-14");
  });

  it("opens the work schedule settings", async () => {
    render(<CalendarModule />);
    await userEvent.click(screen.getByRole("button", { name: "Work schedule and days off" }));
    expect(await screen.findByRole("region", { name: "Work schedule" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "← Back to summary" }));
    expect(screen.getByRole("region", { name: "Month summary" })).toBeInTheDocument();
  });

  it("offers to try again when loading fails", async () => {
    calendarApi.occurrences.mockRejectedValueOnce(new Error("down"));
    render(<CalendarModule />);
    expect(await screen.findByText("Could not load your calendar: down")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await within(await findGrid()).findByRole("button", { name: "Doctor, 15:30" })).toBeInTheDocument();
  });

  it("switches to week and day views and remembers the choice", async () => {
    const { unmount } = render(<CalendarModule />);
    await findGrid();
    await userEvent.click(screen.getByRole("button", { name: "Week" }));
    expect(await screen.findByRole("grid", { name: "Week" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "5 – 11 Oct 2026" })).toBeInTheDocument();
    expect(calendarApi.occurrences).toHaveBeenLastCalledWith("2026-10-05", "2026-10-11");
    await userEvent.click(screen.getByRole("button", { name: "Next week" }));
    expect(screen.getByRole("heading", { name: "12 – 18 Oct 2026" })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Doctor, 15:30 – 16:30" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Show Wednesday 14 October" }));
    expect(await screen.findByRole("grid", { name: "Day" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Wednesday, 14 October 2026" })).toBeInTheDocument();
    expect(calendarApi.occurrences).toHaveBeenLastCalledWith("2026-10-14", "2026-10-14");
    await userEvent.click(screen.getByRole("button", { name: "Previous day" }));
    expect(screen.getByRole("heading", { name: "Tuesday, 13 October 2026" })).toBeInTheDocument();

    unmount();
    render(<CalendarModule />);
    expect(await screen.findByRole("grid", { name: "Day" })).toBeInTheDocument();
  });

  it("opens a day from the month grid", async () => {
    render(<CalendarModule />);
    await userEvent.click(await within(await findGrid()).findByRole("button", { name: "Show Sunday 25 October" }));
    expect(await screen.findByRole("grid", { name: "Day" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Sunday, 25 October 2026" })).toBeInTheDocument();
  });

  it("saves a dragged event, moving its whole series", async () => {
    const series: CalendarEvent = { ...doctor, start_date: "2026-09-30", end_date: "2026-09-30", recurrence: "weekly" };
    calendarApi.event.mockResolvedValue(series);
    localStorage.setItem("me.calendar.view", "day");
    render(<CalendarModule />);
    await userEvent.click(screen.getByRole("button", { name: "Next day" }));
    await userEvent.click(screen.getByRole("button", { name: "Next day" }));
    await userEvent.click(screen.getByRole("button", { name: "Next day" }));
    const event = await screen.findByRole("button", { name: "Doctor, 15:30 – 16:30" });
    const px = 48 / 60;
    fireEvent.pointerDown(event, { button: 0, clientX: 10, clientY: 940 * px, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 10, clientY: 1000 * px, pointerId: 1 });
    fireEvent.pointerUp(window, { clientX: 10, clientY: 1000 * px, pointerId: 1 });
    // Shown at the new time straight away.
    expect(await screen.findByRole("button", { name: "Doctor, 16:30 – 17:30" })).toBeInTheDocument();
    await vi.waitFor(() =>
      expect(calendarApi.saveEvent).toHaveBeenCalledWith("e2", {
        title: "Doctor",
        notes: "",
        location: "",
        start_date: "2026-09-30",
        end_date: "2026-09-30",
        start_time: "16:30",
        end_time: "17:30",
        color: "#56a8f5",
        recurrence: "weekly",
        recurrence_until: null,
        add_to_timeline: false,
      }),
    );
  });

  it("ignores a slower, older load", async () => {
    let resolveOld: (value: Occurrence[]) => void = () => {};
    calendarApi.occurrences
      .mockImplementationOnce(() => new Promise((r) => (resolveOld = r)))
      .mockResolvedValueOnce([occurrence(doctor, "2026-11-04")]);
    render(<CalendarModule />);
    await userEvent.click(screen.getByRole("button", { name: "Next month" }));
    expect(await within(await findGrid()).findByRole("button", { name: "Doctor, 15:30" })).toBeInTheDocument();
    resolveOld([occurrence(birthday, "2026-10-25")]);
    await new Promise((r) => setTimeout(r, 0));
    expect(within(grid()).getByRole("button", { name: "Doctor, 15:30" })).toBeInTheDocument();
  });

  it("shows tasks on their days: check off, edit, and list them with the day", async () => {
    render(<CalendarModule />);
    const month = await findGrid();
    expect(todoApi.tasks).toHaveBeenCalledWith("2026-09-28", "2026-11-08");
    await userEvent.click(await within(month).findByRole("checkbox", { name: "Complete Buy wine" }));
    expect(todoApi.completeTask).toHaveBeenCalledWith("t1");

    await userEvent.click(within(month).getByRole("button", { name: "Task: Buy wine" }));
    const panel = screen.getByRole("complementary", { name: "Edit task" });
    await userEvent.clear(within(panel).getByLabelText("Title"));
    await userEvent.type(within(panel).getByLabelText("Title"), "Buy red wine");
    await userEvent.click(within(panel).getByRole("button", { name: "Save changes" }));
    expect(todoApi.updateTask).toHaveBeenCalledWith("t1", expect.objectContaining({ title: "Buy red wine" }));

    calendarApi.occurrences.mockResolvedValue(["A", "B", "C"].map((t, i) => occurrence({ ...doctor, id: `m${i}`, title: t }, "2026-10-13")));
    await userEvent.click(screen.getByRole("button", { name: "Next month" }));
    await userEvent.click(screen.getByRole("button", { name: "Previous month" }));
    await userEvent.click(await within(await findGrid()).findByRole("button", { name: "+1 more" }));
    const day = screen.getByRole("complementary", { name: "Tuesday 13 October" });
    expect(within(within(day).getByRole("list", { name: "Tasks" })).getByText("Buy wine")).toBeInTheDocument();
  });

  it("checks off a task at once, keeps it through a reload that was already on its way, and saves it", async () => {
    let finish!: () => void;
    todoApi.completeTask.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    render(<CalendarModule />);
    const month = await findGrid();
    await userEvent.click(await within(month).findByRole("checkbox", { name: "Complete Buy wine" }));
    expect(within(month).getByRole("checkbox", { name: "Reopen Buy wine" })).toBeInTheDocument();

    // Moving between months reloads the old (still open) task; the check mark stays.
    await userEvent.click(screen.getByRole("button", { name: "Next month" }));
    await userEvent.click(screen.getByRole("button", { name: "Previous month" }));
    expect(await within(await findGrid()).findByRole("checkbox", { name: "Reopen Buy wine" })).toBeInTheDocument();

    const loads = todoApi.tasks.mock.calls.length;
    todoApi.tasks.mockResolvedValue([{ ...wine, status: "done", completed_at: "x" }]);
    finish();
    await vi.waitFor(() => expect(todoApi.tasks.mock.calls.length).toBe(loads + 1));
    expect(within(grid()).getByRole("checkbox", { name: "Reopen Buy wine" })).toBeInTheDocument();
  });

  it("puts a task back when saving fails", async () => {
    todoApi.completeTask.mockRejectedValue(new Error("Database unavailable"));
    render(<CalendarModule />);
    const month = await findGrid();
    todoApi.tasks.mockRejectedValue(new Error("offline"));
    await userEvent.click(await within(month).findByRole("checkbox", { name: "Complete Buy wine" }));
    expect(await screen.findByText("Database unavailable")).toBeInTheDocument();
    expect(within(grid()).getByRole("checkbox", { name: "Complete Buy wine" })).toBeInTheDocument();
  });

  it("moves a task by dropping it on another day", async () => {
    render(<CalendarModule />);
    const month = await findGrid();
    const chip = await within(month).findByRole("button", { name: "Task: Buy wine" });
    const target = within(month).getByRole("gridcell", { name: "Friday 16 October" });
    document.elementFromPoint = vi.fn(() => target);
    fireEvent.pointerDown(chip, { button: 0, clientX: 0, clientY: 0, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 300, clientY: 40, pointerId: 1 });
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(todoApi.updateTask).toHaveBeenCalledWith("t1", { planned_date: "2026-10-16" });
  });

  it("gives a task the hour it is dropped on", async () => {
    localStorage.setItem("me.calendar.view", "week");
    todoApi.tasks.mockResolvedValue([{ ...wine, planned_date: "2026-10-09" }]);
    todoApi.updateTask.mockResolvedValue({});
    render(<CalendarModule />);
    const chip = await screen.findByRole("button", { name: "Task: Buy wine" });
    const target = screen.getByLabelText("Hours of Friday 9 October");
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue({ top: 0, height: 960 } as DOMRect);
    document.elementFromPoint = vi.fn(() => target);
    fireEvent.pointerDown(chip, { button: 0, clientX: 0, clientY: 0, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 300, clientY: 705, pointerId: 1 });
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(todoApi.updateTask).toHaveBeenLastCalledWith("t1", { planned_date: "2026-10-09", planned_time: "17:30" });
    await waitFor(() => expect(screen.getByRole("button", { name: /^Task: Buy wine/ })).toBeInTheDocument());
  });

  it("asks what to let go of after a sick day is added", async () => {
    localStorage.setItem("me.calendar.view", "day");
    calendarApi.setDayOff.mockResolvedValue(undefined);
    calendarApi.sickProposal.mockResolvedValue({ blocks: [], changes: [{ task_id: "t1", title: "Buy wine", from_date: "2026-10-11", to_date: "2026-10-12", to_time: null, minutes: 30, estimated: true }], unplaced: [] });
    render(<CalendarModule />);
    await userEvent.selectOptions(await screen.findByRole("combobox", { name: /Day off or sick/ }), "Sick leave");
    const dialog = await screen.findByRole("dialog", { name: "Sick days" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Leave as it is" }));
    expect(calendarApi.applyTaskSlots).not.toHaveBeenCalled();
  });

  it("prepares tasks from upcoming events with Claude", async () => {
    calendarApi.suggest.mockResolvedValue({
      suggestions: [
        {
          event_id: "e1",
          occurrence_date: "2026-10-25",
          event_title: "Mom's birthday",
          event_color: "#f27fb2",
          title: "Buy a present",
          planned_date: "2026-10-15",
          deadline: "2026-10-25",
          duration_min: 60,
          priority: "normal",
          fixed_day: false,
          reason: "Time to shop",
        },
      ],
      events: 2,
      warnings: [],
    });
    calendarApi.applySuggestions.mockResolvedValue({ created: 1, dismissed: 0 });
    render(<CalendarModule />);
    await findGrid();
    await userEvent.click(screen.getByRole("button", { name: "✨ Prepare tasks" }));
    const dialog = screen.getByRole("dialog", { name: "Tasks from your calendar" });
    await userEvent.click(await within(dialog).findByRole("button", { name: "Add 1 task" }));
    expect(calendarApi.applySuggestions).toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(calendarApi.occurrences).toHaveBeenCalledTimes(2);
  });

  it("shows a bill once, on its due date, and pays it", async () => {
    const rent: Bill = { id: "rent", name: "Rent", due_date: "2026-10-15", amount: "-2500.00", currency: "PLN", status: "planned", ledger_name: "Home", shared: true };
    const reminder = { ...wine, id: "r1", title: "Pay Rent", source_event_id: null, source_app: "budget", source_ref: "rent" };
    const other = { ...reminder, id: "r2", title: "Pay Gas", source_ref: "gas" }; // due outside the shown days
    todoApi.tasks.mockResolvedValue([wine, reminder, other]);
    calendarApi.bills.mockResolvedValue([rent]);
    calendarApi.payBill.mockResolvedValue(undefined);
    render(<CalendarModule />);
    await userEvent.click(await within(await findGrid()).findByRole("button", { name: /^Rent, 2.?500,00.zł, to pay$/ }));
    expect(within(grid()).queryByText("Pay Rent")).not.toBeInTheDocument();
    expect(within(grid()).getByText("Pay Gas")).toBeInTheDocument();

    const panel = screen.getByRole("complementary", { name: "Bill" });
    expect(within(panel).getByText("👥 Home")).toBeInTheDocument();
    calendarApi.bills.mockResolvedValue([{ ...rent, status: "paid" }]);
    await userEvent.click(within(panel).getByRole("button", { name: "Mark paid" }));
    expect(calendarApi.payBill).toHaveBeenCalledWith("rent", true, "2026-10-11");
    await userEvent.click(await within(panel).findByRole("button", { name: "Undo" }));
    expect(calendarApi.payBill).toHaveBeenLastCalledWith("rent", false, "2026-10-11");
  });

  it("shows the calendar and says so when bills can't be loaded or paid", async () => {
    calendarApi.bills.mockRejectedValueOnce(new Error("down"));
    render(<CalendarModule />);
    expect(await within(await findGrid()).findByRole("button", { name: "Doctor, 15:30" })).toBeInTheDocument();
    expect(screen.getByText("Could not load your bills: down")).toBeInTheDocument();
  });

  it("marks a day of the day list as sick", async () => {
    calendarApi.setDayOff.mockResolvedValue(undefined);
    localStorage.setItem("me.calendar.view", "day");
    render(<CalendarModule />);
    calendarApi.sickProposal.mockResolvedValue({ blocks: [], changes: [], unplaced: [] });
    await userEvent.selectOptions(await screen.findByRole("combobox", { name: /Day off or sick/ }), "Sick leave");
    expect(calendarApi.setDayOff).toHaveBeenCalledWith("2026-10-11", "sick");
  });

  describe("with a week plan", () => {
    const study = { block_id: "b1", override_id: null, kind: "study" as const, title: "Study", start_min: 1080, end_min: 1140 };
    const planDay: PlanDay = {
      date: "2026-10-11", plan_id: "p", blocks: [study], skipped: [{ block_id: "b2", title: "Gym" }],
      minutes: { study: 60 }, event_min: 0, break_min: 10, free_min: 125, gaps: [[1140, 1265]],
    };
    const block = () => screen.findByRole("button", { name: "Study, 18:00 – 19:00, Study in your plan" });

    beforeEach(() => {
      localStorage.setItem("me.calendar.view", "day");
      calendarApi.planDays.mockResolvedValue([planDay]);
      for (const call of [calendarApi.changeBlockOn, calendarApi.moveBlock, calendarApi.restoreBlockOn]) call.mockReset().mockResolvedValue(undefined);
    });

    it("shows the blocks and the time left, and hides them on request", async () => {
      render(<CalendarModule />);
      await block();
      const balance = screen.getByRole("region", { name: "Time balance" });
      expect(within(balance).getByRole("heading", { name: "2h 5m free this day" })).toBeInTheDocument();
      expect(within(balance).getByText("19:00 – 21:05")).toBeInTheDocument();
      await userEvent.click(within(balance).getByRole("button", { name: /Put back Gym/ }));
      expect(calendarApi.restoreBlockOn).toHaveBeenCalledWith("b2", "2026-10-11");
      await userEvent.click(screen.getByRole("button", { name: "Hide plan" }));
      expect(screen.queryByRole("button", { name: /in your plan/ })).not.toBeInTheDocument();
      expect(localStorage.getItem("me.calendar.plan")).toBe("hidden");
      localStorage.removeItem("me.calendar.plan");
    });

    it("changes a block on one day, every week, or leaves it out", async () => {
      render(<CalendarModule />);
      await userEvent.click(await block());
      const panel = screen.getByRole("complementary", { name: "Plan block" });
      const end = within(panel).getByLabelText("Ends at");
      await userEvent.clear(end);
      await userEvent.type(end, "17:00");
      await userEvent.click(within(panel).getByRole("button", { name: "Only this day" }));
      expect(within(panel).getByText("It must end after it starts.")).toBeInTheDocument();
      await userEvent.clear(end);
      await userEvent.type(end, "19:30");
      await userEvent.click(within(panel).getByRole("button", { name: "Only this day" }));
      expect(calendarApi.changeBlockOn).toHaveBeenLastCalledWith("b1", "2026-10-11", { start_min: 1080, end_min: 1170 });
      await userEvent.click(within(panel).getByRole("button", { name: "Every Sunday" }));
      expect(calendarApi.moveBlock).toHaveBeenCalledWith("b1", "2026-10-11", { start_min: 1080, end_min: 1170 });
      await userEvent.click(within(panel).getByRole("button", { name: "Leave out this day" }));
      expect(calendarApi.changeBlockOn).toHaveBeenLastCalledWith("b1", "2026-10-11", null);
      await waitFor(() => expect(panel).not.toBeInTheDocument()); // and it stays closed when the block is put back
    });

    it("ticks a block off and checks the plan again", async () => {
      calendarApi.checkBlock.mockResolvedValue(undefined);
      render(<CalendarModule />);
      await block();
      await waitFor(() => expect(calendarApi.replan).toHaveBeenCalled(), { timeout: 3000 });
      const before = calendarApi.replan.mock.calls.length;
      await userEvent.click(screen.getByRole("checkbox", { name: "Done: Study, 18:00" }));
      expect(calendarApi.checkBlock).toHaveBeenCalledWith("2026-10-11", study, true);
      await waitFor(() => expect(calendarApi.replan.mock.calls.length).toBeGreaterThan(before), { timeout: 3000 });
    });

    it("makes a block more important", async () => {
      calendarApi.setImportance.mockResolvedValue(undefined);
      render(<CalendarModule />);
      await userEvent.click(await block());
      await userEvent.selectOptions(screen.getByLabelText("When time runs short"), "high");
      expect(calendarApi.setImportance).toHaveBeenCalledWith("b1", "high");
    });

    it("changes or removes an extra block that makes up for a missed one", async () => {
      const extra = { ...study, block_id: null, override_id: "x1", source_day: "2026-10-10" };
      calendarApi.planDays.mockResolvedValue([{ ...planDay, blocks: [extra] }]);
      calendarApi.deleteExtra.mockResolvedValue(undefined);
      calendarApi.moveExtra.mockResolvedValue(undefined);
      render(<CalendarModule />);
      await userEvent.click(await block());
      const panel = screen.getByRole("complementary", { name: "Plan block" });
      expect(within(panel).getByText(/instead of Sat 10 Oct/)).toBeInTheDocument();
      expect(within(panel).queryByRole("button", { name: /^Every/ })).not.toBeInTheDocument();
      await userEvent.click(within(panel).getByRole("button", { name: "Save time" }));
      expect(calendarApi.moveExtra).toHaveBeenCalledWith("x1", { start_min: 1080, end_min: 1140 });
      await userEvent.click(within(panel).getByRole("button", { name: "Leave out this day" }));
      expect(calendarApi.deleteExtra).toHaveBeenCalledWith("x1");
    });

    it("keeps the calendar when the plan can't be loaded", async () => {
      calendarApi.planDays.mockRejectedValueOnce(new Error("down"));
      render(<CalendarModule />);
      expect(await screen.findByText("Could not load your week plan: down")).toBeInTheDocument();
      expect(screen.getByRole("grid", { name: "Day" })).toBeInTheDocument();
    });
  });

  const proposal = {
    id: "m1", role: "assistant", content: "Wine on Friday, and a film?", changes: ["Task Buy wine: Tue 13 Oct → Fri 23 Oct"], warnings: [],
    status: "open", created_at: "", first_day: "2026-10-23",
  };
  const film = { block_id: null, override_id: "x1", kind: "leisure", title: "Film", start_min: 1200, end_min: 1260 };
  const shown = {
    days: [{ date: "2026-10-23", plan_id: "p", blocks: [film], skipped: [], minutes: { leisure: 60 }, event_min: 0, break_min: 0, free_min: 300, gaps: [] }],
    events: [], tasks: [{ ...wine, planned_date: "2026-10-23" }], replaced_tasks: ["t1"], days_off: [],
  };

  it("shows a proposal of the chat in the calendar, locked, until it is applied", async () => {
    calendarApi.chat.mockResolvedValue({ available: true, has_plan: true, messages: [proposal] });
    calendarApi.previewProposal.mockResolvedValue(shown);
    calendarApi.applyProposal.mockResolvedValue({ ...proposal, status: "applied" });
    render(<CalendarModule />);
    await userEvent.click(await screen.findByRole("button", { name: "Preview" }));
    // The month has no room for the plan, and the change is in another week.
    expect(await screen.findByText(/Nothing is saved yet/)).toBeInTheDocument();
    expect(calendarApi.previewProposal).toHaveBeenLastCalledWith("m1", "2026-10-11", "2026-10-19", "2026-10-25");
    expect(localStorage.getItem("me.calendar.view")).toBeNull();
    const block = screen.getByRole("button", { name: /^Film, 20:00/ });
    expect(screen.queryByRole("button", { name: "Mom's birthday" })).not.toBeInTheDocument();
    fireEvent.click(block);
    fireEvent.click(screen.getByRole("button", { name: "Priorities" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Complete Buy wine" }));
    expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(todoApi.completeTask).not.toHaveBeenCalled();

    const loads = calendarApi.occurrences.mock.calls.length;
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(screen.queryByText(/Nothing is saved yet/)).not.toBeInTheDocument());
    expect(calendarApi.occurrences.mock.calls.length).toBeGreaterThan(loads);
  });

  it("leaves the preview by button, and says when it can't be shown", async () => {
    calendarApi.chat.mockResolvedValue({ available: true, has_plan: true, messages: [proposal] });
    calendarApi.previewProposal.mockResolvedValueOnce(shown);
    render(<CalendarModule />);
    await userEvent.click(await screen.findByRole("button", { name: "Preview" }));
    await screen.findByRole("button", { name: /^Film, 20:00/ });
    calendarApi.previewProposal.mockRejectedValueOnce(new Error("This proposal isn't open any more"));
    await userEvent.click(screen.getByRole("button", { name: "Back to my calendar" }));
    expect(screen.queryByRole("button", { name: /^Film, 20:00/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Preview" }));
    expect(await screen.findByText(/Could not show the preview: This proposal isn't open/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Back to my calendar" })).not.toBeInTheDocument();
  });
});
