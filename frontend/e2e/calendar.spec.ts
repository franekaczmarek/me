import { expect, test } from "@playwright/test";
import { apiClient, logIn, requireTestUser, supabaseRest } from "./helpers";

// The calendar on the real stack: events in the month grid and side cards, work settings that drive to-do capacity.
test.beforeEach(() => requireTestUser());

const pad = (n: number) => String(n).padStart(2, "0");
const localDay = (offset = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

test("a user sets work days and a day off, and the to-do list follows", async ({ page, request }) => {
  await logIn(page);
  const api = await apiClient(page, request);
  const original = await (await api.get("/calendar/work-schedule")).json();

  try {
    await page.getByRole("link", { name: "Calendar" }).click();
    await page.getByRole("button", { name: "Work schedule and days off" }).click();
    const schedule = page.getByRole("region", { name: "Work schedule" });
    // Work every day, 2h for tasks.
    for (const day of ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]) {
      const chip = schedule.getByRole("button", { name: day, exact: true });
      if ((await chip.getAttribute("aria-pressed")) === "false") await chip.click();
    }
    await schedule.getByLabel("Time for tasks on a work day").fill("120");
    await schedule.getByRole("button", { name: "Save schedule" }).click();
    await expect(schedule.getByText("Schedule saved.")).toBeVisible();

    // Tomorrow off.
    const daysOff = page.getByRole("region", { name: "Days off" });
    await daysOff.getByLabel("What is it").fill("E2E day off");
    await daysOff.getByLabel("First day off").fill(localDay(1));
    await daysOff.getByRole("button", { name: "Add days off" }).click();
    await expect(daysOff.getByText("E2E day off")).toBeVisible();

    await page.getByRole("link", { name: "To-do" }).click();
    const today = page.getByRole("region", { name: /^Today/ });
    await expect(today.getByText(/of 2h$/)).toBeVisible();
    const tomorrow = page.getByRole("region", { name: /^Tomorrow/ });
    await expect(tomorrow.getByText("E2E day off")).toBeVisible();
    // Sick instead: no time for tasks. Then a normal day again.
    const kind = tomorrow.getByRole("combobox", { name: /Day off or sick/ });
    await kind.selectOption("Sick leave");
    await expect(tomorrow.getByText(/of 0m$/)).toBeVisible();
    await kind.selectOption("Normal day");
    await expect(tomorrow.getByText(/of 2h$/)).toBeVisible();
    await kind.selectOption("Paid day off");
    await expect(tomorrow.getByText("🌴 Day off")).toBeVisible();

    await page.getByRole("link", { name: "Calendar" }).click();
    await page.getByRole("button", { name: "Work schedule and days off" }).click();
    await daysOff.getByRole("button", { name: /Remove Day off/ }).first().click();
    await expect(daysOff.getByText("E2E day off")).toBeHidden();
  } finally {
    await api.put("/calendar/work-schedule", original);
    const all: { id: string; start_date: string }[] = await (await api.get("/calendar/days-off")).json();
    for (const d of all.filter((d) => d.start_date === localDay(1))) await api.delete(`/calendar/days-off/${d.id}`);
  }
});

const longDay = (day: string) =>
  new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long" }).format(new Date(`${day}T12:00:00`));

test("a user adds an event in the month grid, sees it coming up, edits and deletes it", async ({ page, request }) => {
  await logIn(page);
  const api = await apiClient(page, request);
  const day = localDay(3);
  try {
    await page.getByRole("link", { name: "Calendar" }).click();
    const grid = page.getByRole("grid", { name: "Month" });
    // The empty top-right corner of the day (events may cover the rest).
    const cell = grid.getByRole("gridcell", { name: longDay(day) });
    const box = (await cell.boundingBox())!;
    await cell.click({ position: { x: box.width - 6, y: 6 } });

    const form = page.getByRole("complementary", { name: "New event" });
    await form.getByLabel("Title").fill("E2E dentist");
    await form.getByLabel("All day").uncheck();
    await form.getByLabel("Start time").fill("15:30");
    await form.getByLabel("End time").fill("16:15");
    await form.getByRole("button", { name: "Add event" }).click();

    await expect(grid.getByRole("button", { name: "E2E dentist, 15:30" })).toBeVisible();
    const upcoming = page.getByRole("region", { name: "Upcoming" });
    await expect(upcoming.getByText("E2E dentist")).toBeVisible();
    await expect(upcoming.getByText("in 3 days").first()).toBeVisible();

    await grid.getByRole("button", { name: "E2E dentist, 15:30" }).click();
    const edit = page.getByRole("complementary", { name: "Edit event" });
    await edit.getByLabel("Title").fill("E2E dentist (moved)");
    await edit.getByLabel("All day").check();
    await edit.getByRole("button", { name: "Save changes" }).click();
    await expect(grid.getByRole("button", { name: "E2E dentist (moved)" })).toBeVisible();

    await grid.getByRole("button", { name: "E2E dentist (moved)" }).click();
    await edit.getByRole("button", { name: "Delete…" }).click();
    await edit.getByRole("button", { name: "Delete event" }).click();
    await expect(grid.getByRole("button", { name: /E2E dentist/ })).toBeHidden();
  } finally {
    const all: { id: string; title: string }[] = await (await api.get(`/calendar/events?start=${localDay(-1)}&end=${localDay(10)}`)).json();
    for (const e of all.filter((e) => e.title.startsWith("E2E"))) await api.delete(`/calendar/events/${e.id}`);
  }
});

test("a user drags out an event in the week view and moves it to a later time", async ({ page, request }) => {
  await logIn(page);
  const api = await apiClient(page, request);
  const day = localDay(0);
  try {
    await page.getByRole("link", { name: "Calendar" }).click();
    await page.getByRole("button", { name: "Week", exact: true }).click();
    const hours = page.getByLabel(`Hours of ${longDay(day)}`);
    const box = (await hours.boundingBox())!;
    const y = (minutes: number) => box.y + (minutes * 48) / 60;
    await page.mouse.move(box.x + box.width / 2, y(10 * 60 + 5));
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, y(11 * 60), { steps: 5 });
    await page.mouse.move(box.x + box.width / 2, y(11 * 60 + 25), { steps: 5 });
    await page.mouse.up();

    const form = page.getByRole("complementary", { name: "New event" });
    await expect(form.getByLabel("Start time")).toHaveValue("10:00");
    await expect(form.getByLabel("End time")).toHaveValue("11:30");
    await form.getByLabel("Title").fill("E2E focus");
    await form.getByRole("button", { name: "Add event" }).click();

    const event = page.getByRole("button", { name: "E2E focus, 10:00 – 11:30" });
    await expect(event).toBeVisible();
    const e = (await event.boundingBox())!;
    await page.mouse.move(e.x + e.width / 2, e.y + 10);
    await page.mouse.down();
    await page.mouse.move(e.x + e.width / 2, e.y + 10 + 48, { steps: 8 });
    await page.mouse.up();
    await expect(page.getByRole("button", { name: "E2E focus, 11:00 – 12:30" })).toBeVisible();

    // Shown at once; saved in the background.
    await expect
      .poll(async () => {
        const saved: { title: string; start_time: string; end_time: string }[] = await (await api.get(`/calendar/events?start=${day}&end=${day}`)).json();
        const focus = saved.find((o) => o.title === "E2E focus");
        return focus && `${focus.start_time}–${focus.end_time}`;
      })
      .toBe("11:00:00–12:30:00");
  } finally {
    const all: { id: string; title: string }[] = await (await api.get(`/calendar/events?start=${localDay(-1)}&end=${localDay(10)}`)).json();
    for (const e of all.filter((e) => e.title.startsWith("E2E"))) await api.delete(`/calendar/events/${e.id}`);
  }
});

test("calendar events show in the to-do list, and tasks can be dragged between calendar days", async ({ page, request }) => {
  await logIn(page);
  const api = await apiClient(page, request);
  const today = localDay(0);
  const tomorrow = localDay(1);
  const event = await (
    await api.post("/calendar/events", { title: "E2E dinner", start_date: today, end_date: today, start_time: "19:00", end_time: "21:00" })
  ).json();
  const task = await (await api.post("/todo/tasks", { title: "E2E wine", planned_date: today })).json();
  try {
    await page.getByRole("link", { name: "To-do" }).click();
    const todayCard = page.getByRole("region", { name: /^Today/ });
    await expect(todayCard.getByRole("link", { name: "E2E dinner, 19:00" })).toBeVisible();

    await page.getByRole("link", { name: "Calendar" }).click();
    await page.getByRole("button", { name: "Month", exact: true }).click();
    const grid = page.getByRole("grid", { name: "Month" });
    const chip = grid.getByRole("button", { name: "Task: E2E wine" });
    await expect(chip).toBeVisible();
    const target = grid.getByRole("gridcell", { name: longDay(tomorrow) });
    // Late in the month the row can sit below the fold; the drop point must be on screen.
    await target.scrollIntoViewIfNeeded();
    const from = (await chip.boundingBox())!;
    const to = (await target.boundingBox())!;
    await page.mouse.move(from.x + 10, from.y + from.height / 2);
    await page.mouse.down();
    // Drop mid-cell: the bottom-left corner of the viewport holds Next's dev badge.
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
    // The move is saved, then the calendar reloads: wait for both before the next change.
    const moved = page.waitForResponse((r) => r.request().method() === "PATCH" && r.url().includes(`/todo/tasks/${task.id}`));
    const reloaded = page.waitForResponse((r) => r.request().method() === "GET" && /\/todo\/tasks\?start=/.test(r.url()));
    await page.mouse.up();
    expect((await moved).ok()).toBe(true);
    await reloaded;

    await expect
      .poll(async () => {
        const tasks: { id: string; planned_date: string }[] = await (await api.get(`/todo/tasks?start=${today}&end=${tomorrow}`)).json();
        return tasks.find((t) => t.id === task.id)?.planned_date;
      })
      .toBe(tomorrow);

    // Checking off doesn't wait for a slow server, and is saved.
    await page.route("**/todo/tasks/*/complete", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 3000));
      await route.continue();
    });
    // Say why if the save doesn't go through (an error answer, a failed request, a page reload).
    const navigations: string[] = [];
    page.on("framenavigated", (frame) => frame === page.mainFrame() && navigations.push(frame.url()));
    const completed = new Promise<string>((resolve) => {
      page.on("response", (r) => r.url().includes("/complete") && resolve(`answered ${r.status()}`));
      page.on("requestfailed", (r) => r.url().includes("/complete") && resolve(`failed: ${r.failure()?.errorText}`));
      setTimeout(() => resolve("no answer in 10 s"), 10_000);
    });
    await grid.getByRole("checkbox", { name: "Complete E2E wine" }).click();
    await expect(grid.getByRole("checkbox", { name: "Reopen E2E wine" })).toBeVisible({ timeout: 1000 });
    expect(await completed, `the page navigated: ${navigations.join(", ") || "no"}`).toBe("answered 200");
    await expect
      .poll(async () => {
        const tasks: { id: string; status: string }[] = await (await api.get(`/todo/tasks?start=${today}&end=${tomorrow}`)).json();
        return tasks.find((t) => t.id === task.id)?.status;
      }, { timeout: 10_000 })
      .toBe("done");
    await page.unroute("**/todo/tasks/*/complete");
    await expect(grid.getByRole("checkbox", { name: "Reopen E2E wine" })).toBeVisible();
  } finally {
    await api.delete(`/calendar/events/${event.id}`);
    await api.delete(`/todo/tasks/${task.id}`);
  }
});

test("a user accepts Claude's task for a birthday, and the event shows it has a task", async ({ page, request }) => {
  await logIn(page);
  const api = await apiClient(page, request);
  const birthday = localDay(12);
  const event = await (await api.post("/calendar/events", { title: "E2E Mom's birthday", start_date: birthday, end_date: birthday, color: "#f27fb2" })).json();
  // Claude's answer is stubbed (the live call is covered by the opt-in backend test); applying runs for real.
  const suggestion = (title: string, planned: string) => ({
    event_id: event.id,
    occurrence_date: birthday,
    event_title: event.title,
    event_color: "#f27fb2",
    title,
    planned_date: planned,
    deadline: birthday,
    duration_min: 60,
    priority: "normal",
    fixed_day: false,
    reason: "Time to find something nice",
  });
  await page.route("**/calendar/suggest", (route) =>
    route.fulfill({
      json: { suggestions: [suggestion("E2E buy a present", localDay(2)), suggestion("E2E order a cake", localDay(9))], events: 1, warnings: [] },
    }),
  );
  try {
    await page.getByRole("link", { name: "Calendar" }).click();
    await page.getByRole("button", { name: "✨ Prepare tasks" }).click();
    const dialog = page.getByRole("dialog", { name: "Tasks from your calendar" });
    await dialog.getByRole("checkbox", { name: "Add E2E order a cake" }).uncheck();
    await dialog.getByRole("button", { name: "Add 1 task" }).click();
    await expect(dialog).toBeHidden();

    await expect(page.getByRole("region", { name: "Upcoming" }).getByRole("button", { name: /E2E Mom's birthday.*✓ task/ })).toBeVisible();

    await page.getByRole("link", { name: "To-do" }).click();
    const day = page.locator(`[data-day="${localDay(2)}"]`);
    await expect(day.getByText("E2E buy a present")).toBeVisible();
    await expect(day.getByLabel("From a calendar event")).toBeVisible();
    await expect(page.getByText("E2E order a cake")).toBeHidden();
  } finally {
    const tasks: { id: string; title: string }[] = await (await api.get(`/todo/tasks?start=${localDay(0)}&end=${birthday}`)).json();
    for (const t of tasks.filter((t) => t.title.startsWith("E2E"))) await api.delete(`/todo/tasks/${t.id}`);
    await api.delete(`/calendar/events/${event.id}`);
  }
});

test("a user types events in plain words, reviews them and adds them", async ({ page, request }) => {
  await logIn(page);
  const api = await apiClient(page, request);
  const day = localDay(4);
  // Claude's reading is stubbed (the live call is covered by the opt-in backend test); creating runs for real.
  await page.route("**/calendar/parse", (route) =>
    route.fulfill({
      json: {
        events: [
          { title: "E2E dentist", start_date: day, end_date: day, start_time: "15:30:00", end_time: "16:30:00", recurrence: "none", color: "#56a8f5", location: "", notes: "" },
        ],
        warnings: [],
      },
    }),
  );
  try {
    await page.getByRole("link", { name: "Calendar" }).click();
    await page.getByLabel("Describe events").fill("dentist in four days at 15:30");
    await page.getByRole("button", { name: "Read" }).click();
    await page.getByRole("button", { name: "Add 1 event" }).click();
    await expect(page.getByRole("region", { name: "Upcoming" }).getByText("E2E dentist")).toBeVisible();
  } finally {
    const all: { id: string; title: string }[] = await (await api.get(`/calendar/events?start=${localDay(0)}&end=${localDay(10)}`)).json();
    for (const e of all.filter((e) => e.title.startsWith("E2E"))) await api.delete(`/calendar/events/${e.id}`);
  }
});

test("a user puts a calendar event on the life timeline", async ({ page, request }) => {
  await logIn(page);
  const api = await apiClient(page, request);
  const day = localDay(2);
  try {
    await page.getByRole("link", { name: "Calendar" }).click();
    await page.getByRole("button", { name: "New event" }).click();
    const form = page.getByRole("complementary", { name: "New event" });
    await form.getByLabel("Title").fill("E2E wedding");
    await form.getByLabel("Starts").fill(day);
    await form.getByLabel(/Add to my life timeline/).check();
    await form.getByRole("button", { name: "Add event" }).click();
    await expect(form).toBeHidden();

    await page.getByRole("region", { name: "Upcoming" }).getByText("E2E wedding").click();
    const edit = page.getByRole("complementary", { name: "Edit event" });
    await edit.getByRole("link", { name: "View on the timeline →" }).click();
    await expect(page).toHaveURL(/\/timeline$/);
    const entries: { title: string; start: string }[] = await (await api.get("/timeline/events")).json();
    expect(entries.map((e) => e.title)).toContain("E2E wedding");
  } finally {
    const events: { id: string; title: string; timeline_event_id: string | null }[] = await (await api.get(`/calendar/events?start=${day}&end=${day}`)).json();
    for (const e of events.filter((e) => e.title.startsWith("E2E"))) {
      await api.delete(`/calendar/events/${e.id}`);
      if (e.timeline_event_id) await api.delete(`/timeline/events/${e.timeline_event_id}`);
    }
  }
});

test("a bill shows on its due date, is paid there, and To-do and Budget follow", async ({ page, request }) => {
  await logIn(page);
  const api = await apiClient(page, request);
  const name = `e2e-${Date.now()} rent`;
  const ledger = (await (await api.get("/budget/ledgers")).json()).find((b: { shared: boolean }) => !b.shared);
  const account = await (await api.post(`/budget/ledgers/${ledger.id}/accounts`, { name: `${name} account`, opening_balance: "3000" })).json();
  const bill = await (
    await api.post(`/budget/ledgers/${ledger.id}/recurring?today=${localDay()}`, { name, amount: "-2500", account_id: account.id, starts_on: localDay(1), frequency: "yearly", lead_days: 0 })
  ).json();
  const reminder = async () =>
    (await (await api.get(`/todo/tasks?start=${localDay()}&end=${localDay(2)}`)).json()).find((t: { title: string }) => t.title.includes(name));

  try {
    await page.goto("/tasks/calendar");
    await page.getByRole("button", { name: "Day", exact: true }).click();
    await page.getByRole("button", { name: "Next day" }).click();
    await page.getByRole("button", { name: new RegExp(`^${name}, .*to pay$`) }).click();
    const panel = page.getByRole("complementary", { name: "Bill" });
    await panel.getByRole("button", { name: "Mark paid" }).click();
    await expect(panel.getByRole("button", { name: "Undo" })).toBeVisible();
    expect((await reminder()).status).toBe("done");
    await panel.getByRole("button", { name: "Undo" }).click();
    await expect(panel.getByRole("button", { name: "Mark paid" })).toBeVisible();
    expect((await reminder()).status).toBe("open");
  } finally {
    await api.delete(`/budget/recurring/${bill.id}`);
    const { items } = await (await api.get(`/budget/ledgers/${ledger.id}/transactions?account_id=${account.id}`)).json();
    for (const t of items) await api.delete(`/budget/transactions/${t.id}`);
    await api.delete(`/budget/accounts/${account.id}`);
  }
});

test("a week plan: described, previewed, saved, changed on one day and followed by To-do", async ({ page, request }) => {
  await logIn(page);
  const api = await apiClient(page, request);
  const name = `e2e-${Date.now()} week`;
  const feed = async () => (await (await api.get(`/todo/days?today=${localDay()}`)).json()).days[1];
  const mine = async () => (await (await api.get("/calendar/plans")).json()).filter((p: { name: string }) => p.name.startsWith("e2e-"));
  for (const p of await mine()) await api.delete(`/calendar/plans/${p.id}`); // left by an interrupted run
  // A new plan makes Claude start a conversation: not the real one here.
  await page.route("**/calendar/plan-chat", (route) => (route.request().method() === "POST" ? route.fulfill({ json: [] }) : route.continue()));

  try {
    await page.goto("/tasks/calendar");
    await page.getByRole("button", { name: "Day", exact: true }).click();
    await page.getByRole("button", { name: "Next day" }).click();
    await page.getByRole("button", { name: "Week plan" }).click();
    const dialog = page.getByRole("dialog", { name: "Week plan" });
    await dialog.getByLabel("Plan name").fill(name);
    await dialog.getByRole("group", { name: "Chores" }).getByLabel("For (minutes)").fill("45");
    await dialog.getByRole("button", { name: "+ Activity" }).click();
    await dialog.getByRole("group", { name: "Activity 5" }).getByLabel("Title").fill("Gym");
    await dialog.getByRole("button", { name: "Show my week" }).click();
    await expect(dialog.getByRole("heading", { name: /^Your week: .* free$/ })).toBeVisible();
    await dialog.getByRole("button", { name: "Save plan" }).click();
    await expect(dialog).toBeHidden();

    // To-do takes its time from the chores blocks.
    expect((await feed()).capacity_min).toBe(45);
    const gym = page.getByRole("button", { name: /^Gym, .* in your plan$/ });
    await gym.click();
    await page.getByRole("complementary", { name: "Plan block" }).getByRole("button", { name: "Leave out this day" }).click();
    await expect(gym).toBeHidden();
    await page.getByRole("button", { name: /^Put back Gym/ }).click();
    await expect(gym).toBeVisible();

    // A task gets an hour in the chores block, shown in the calendar and in To-do.
    const task = `${name} tap`;
    await api.post("/todo/tasks", { title: task, planned_date: localDay(1), duration_min: 15, priority: "high" });
    await page.getByRole("button", { name: "Schedule tasks" }).click();
    const slots = page.getByRole("dialog", { name: "Schedule tasks" });
    await expect(slots.getByText(task)).toBeVisible();
    await slots.getByRole("button", { name: "Apply" }).click();
    await expect(slots).toBeHidden();
    await expect(page.getByRole("button", { name: new RegExp(`^Task: ${task}, \\d\\d:\\d\\d$`) })).toBeVisible();
    const planned = async () => (await feed()).tasks.find((t: { title: string }) => t.title === task);
    expect((await planned()).planned_time).toBeTruthy();

    // Sick: work goes at once, the rest is asked about.
    await page.getByRole("combobox", { name: /^Day off or sick/ }).selectOption("sick");
    const sick = page.getByRole("dialog", { name: "Sick days" });
    await expect(sick.getByText(task)).toBeVisible();
    await sick.getByRole("checkbox", { name: /^Leave out Gym/ }).click();
    await sick.getByRole("button", { name: "Apply" }).click();
    await expect(sick).toBeHidden();
    await expect(page.getByRole("button", { name: /^Work, .* in your plan$/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Chores, .* in your plan$/ })).toHaveCount(0);
    await expect(gym).toBeVisible();
    expect(await planned()).toBeUndefined(); // moved after the sick day
  } finally {
    await api.put(`/calendar/days/${localDay(1)}/off`, { kind: null });
    const tasks: { id: string; title: string }[] = await (await api.get(`/todo/tasks?start=${localDay()}&end=${localDay(20)}`)).json();
    for (const t of tasks.filter((t) => t.title.startsWith(name))) await api.delete(`/todo/tasks/${t.id}`);
    for (const p of await mine()) await api.delete(`/calendar/plans/${p.id}`);
  }
});

test("an event pushes study later on its own, undo puts it back, and it can be ticked off", async ({ page, request }) => {
  await logIn(page);
  const api = await apiClient(page, request);
  const name = `e2e-${Date.now()} replan`;
  await api.post("/calendar/replan/seen", {});
  const mine = async () => (await (await api.get("/calendar/plans")).json()).filter((p: { name: string }) => p.name.startsWith("e2e-"));
  for (const p of await mine()) await api.delete(`/calendar/plans/${p.id}`);
  const days = [1, 2, 3, 4, 5, 6, 7];
  const form = { sleep_start: "23:00", sleep_end: "07:00", work: [], items: [{ title: name, kind: "study", minutes: 60, days, start: "17:00" }], buffer_min: 10 };
  expect((await api.post("/calendar/plans", { name, starts_on: localDay(), ends_on: null, form, shorten_previous: false })).ok()).toBeTruthy();
  const event = await (
    await api.post("/calendar/events", { title: `${name} dentist`, start_date: localDay(1), end_date: localDay(1), start_time: "16:30", end_time: "17:30" })
  ).json();

  try {
    await page.goto("/tasks/calendar");
    await page.getByRole("button", { name: "Day", exact: true }).click();
    await page.getByRole("button", { name: "Next day" }).click();
    const updates = page.getByRole("region", { name: "Plan updated" });
    await expect(updates.getByText(/17:00 → 17:40/)).toBeVisible();
    await expect(page.getByRole("button", { name: `${name}, 17:40 – 18:40, Study in your plan` })).toBeVisible();
    await updates.getByRole("button", { name: /^Undo/ }).click();
    await expect(updates).toBeHidden();
    await expect(page.getByRole("button", { name: `${name}, 17:00 – 18:00, Study in your plan` })).toBeVisible();

    await page.getByRole("checkbox", { name: `Done: ${name}, 17:00` }).click();
    await expect(page.getByRole("checkbox", { name: `Not done: ${name}, 17:00` })).toBeVisible();

    // The ranking is remembered.
    await page.getByRole("button", { name: "Priorities" }).click();
    const dialog = page.getByRole("dialog", { name: "Priorities" });
    await dialog.getByRole("button", { name: "Move Reading up" }).click();
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toBeHidden();
    expect((await (await api.get("/calendar/priorities")).json()).ranking.indexOf("reading")).toBe(2);
  } finally {
    const now = "12:00";
    await api.put("/calendar/priorities", { ranking: ["chores", "study", "activity", "reading", "leisure"], auto: true, today: localDay(), now });
    await api.delete(`/calendar/events/${event.id}`);
    for (const p of await mine()) await api.delete(`/calendar/plans/${p.id}`);
  }
});

test("a proposal from the chat is previewed in the calendar, applied, and refused when out of date", async ({ page, request }) => {
  await logIn(page);
  const api = await apiClient(page, request);
  const db = await supabaseRest(page, request);
  const name = `e2e-${Date.now()} chat`;
  const mine = async () => (await (await api.get("/calendar/plans")).json()).filter((p: { name: string }) => p.name.startsWith("e2e-"));
  for (const p of await mine()) await api.delete(`/calendar/plans/${p.id}`);
  await api.delete("/calendar/plan-chat");
  const form = { sleep_start: "23:00", sleep_end: "07:00", work: [], items: [{ title: "Lunch", kind: "meal", minutes: 30, days: [1, 2, 3, 4, 5, 6, 7], start: "13:00" }], buffer_min: 10 };
  const plan = await (await api.post("/calendar/plans", { name, starts_on: localDay(), ends_on: null, form, shorten_previous: false })).json();
  const film = (start: number) => ({
    op: "add_block", day: localDay(1), plan_id: plan.id, kind: "leisure", title: name, after: [start, start + 60], labels: [`Tomorrow: add ${name}`],
  });
  const task = await (await api.post("/todo/tasks", { title: `${name} task`, planned_date: localDay(1) })).json();
  const state = { planned_date: localDay(1), planned_time: null, duration_min: null, priority: "normal", deadline: null };
  const moveTask = { op: "change_task", id: task.id, labels: ["Move the task"], before: state, after: { ...state, planned_time: "10:00:00" } };

  // Claude is stubbed; its checked proposals are real rows, so previewing and applying run for real.
  const proposals = [[film(1200)], [moveTask]];
  await page.route("**/calendar/plan-chat", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const operations = proposals.shift()!;
    const saved = await db.insert("calendar_plan_messages", { role: "assistant", content: "How about this?", operations, status: "open" });
    await route.fulfill({ json: [{ ...saved, changes: operations.flatMap((o) => o.labels), first_day: localDay(1) }] });
  });

  try {
    await page.goto("/tasks/calendar");
    const chat = page.getByRole("region", { name: "Plan with Claude" });
    await chat.getByRole("textbox", { name: "Message to Claude" }).fill("A film tomorrow evening");
    await chat.getByRole("button", { name: "Send" }).click();
    const block = page.getByRole("button", { name: `${name}, 20:00 – 21:00, Pleasure in your plan` });
    await expect(block).toBeVisible();
    await expect(page.getByText(/Nothing is saved yet/)).toBeVisible();
    await page.getByRole("button", { name: "Back to my calendar" }).click();
    await expect(block).toBeHidden();
    await chat.getByRole("button", { name: "Apply" }).click();
    await expect(chat.getByText("✓ Applied")).toBeVisible();
    await expect(block).toBeVisible();

    // The task changes behind the second proposal's back.
    await chat.getByRole("textbox", { name: "Message to Claude" }).fill("And my task at 10");
    await chat.getByRole("button", { name: "Send" }).click();
    await expect(chat.getByText("Move the task")).toBeVisible();
    await api.patch(`/todo/tasks/${task.id}`, { planned_date: localDay(2) });
    await chat.getByRole("button", { name: "Apply" }).click();
    await expect(chat.getByText(/Ask for a new one/)).toBeVisible();
    await expect(chat.getByText("Out of date")).toBeVisible();

    await chat.getByRole("button", { name: "Clear the conversation" }).click();
    await chat.getByRole("button", { name: "Clear all" }).click();
    await expect(chat.getByText("How about this?")).toHaveCount(0);
  } finally {
    await api.delete("/calendar/plan-chat");
    await api.delete(`/todo/tasks/${task.id}`);
    for (const p of await mine()) await api.delete(`/calendar/plans/${p.id}`);
  }
});
