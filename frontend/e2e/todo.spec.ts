import { expect, test } from "@playwright/test";
import { apiClient, logIn, requireTestUser, supabaseRest } from "./helpers";

// To-do UI on the real stack. Tasks are tagged and removed afterwards.
test.beforeEach(() => requireTestUser());

const pad = (n: number) => String(n).padStart(2, "0");
const localDay = (offset = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

test("a user plans, completes and reschedules tasks", async ({ page, request }) => {
  await logIn(page);
  const api = await apiClient(page, request);
  const tag = `e2e-${Date.now()}`;
  const late = await (await api.post("/todo/tasks", { title: `${tag} late`, planned_date: localDay(-2) })).json();

  try {
    await page.getByRole("link", { name: "To-do" }).click();
    const today = page.getByRole("region", { name: /^Today/ });
    await expect(today).toBeVisible();

    // Quick add on today, then check it off.
    await today.getByLabel("Add a task on Today").fill(`${tag} quick`);
    await today.getByLabel("Add a task on Today").press("Enter");
    await expect(today.getByText(`${tag} quick`)).toBeVisible();
    await today.getByRole("checkbox", { name: `Complete ${tag} quick` }).click();
    await expect(today.getByRole("checkbox", { name: `Reopen ${tag} quick` })).toBeVisible();

    // The overdue task sits above today; move it to today.
    const overdue = page.getByRole("region").filter({ hasText: `${tag} late` });
    await expect(overdue.getByText("Not done")).toBeVisible();
    await overdue.getByRole("button", { name: "Move to today" }).click();
    await expect(today.getByText(`${tag} late`)).toBeVisible();

    // A detailed task in the inbox.
    await page.getByRole("button", { name: "Add task" }).click();
    const panel = page.getByRole("complementary", { name: "New task" });
    await panel.getByLabel("Title").fill(`${tag} inbox`);
    await panel.getByLabel("Keep in the inbox (no day yet)").check();
    await panel.getByLabel("Duration").selectOption("30 min");
    await panel.getByRole("button", { name: "Add task" }).click();
    const inbox = page.getByRole("region", { name: "Inbox" });
    await expect(inbox.getByText(`${tag} inbox`)).toBeVisible();
    await expect(inbox.getByRole("listitem").filter({ hasText: `${tag} inbox` }).getByText("30m")).toBeVisible();

    // Edit: plan it for tomorrow.
    await inbox.getByRole("button", { name: `${tag} inbox` }).click();
    const edit = page.getByRole("complementary", { name: "Edit task" });
    await edit.getByLabel("Keep in the inbox (no day yet)").uncheck();
    await edit.getByLabel("Day", { exact: true }).fill(localDay(1));
    await edit.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("region", { name: /^Tomorrow/ }).getByText(`${tag} inbox`)).toBeVisible();
    await expect(inbox.getByText(`${tag} inbox`)).toBeHidden();
  } finally {
    const feed = await (await api.get(`/todo/days?today=${localDay()}`)).json();
    const all = [...feed.inbox, ...feed.days.flatMap((d: { tasks: unknown[] }) => d.tasks)] as { id: string; title: string }[];
    for (const t of all.filter((t) => t.title.startsWith(tag))) await api.delete(`/todo/tasks/${t.id}`);
    await api.delete(`/todo/tasks/${late.id}`);
  }
});

test("checking off shows at once, even on a slow connection, and is saved", async ({ page, request }) => {
  await logIn(page);
  const api = await apiClient(page, request);
  const tag = `e2e-${Date.now()}`;
  const fast = await (await api.post("/todo/tasks", { title: `${tag} fast`, planned_date: localDay() })).json();
  const twice = await (await api.post("/todo/tasks", { title: `${tag} twice`, planned_date: localDay() })).json();

  try {
    await page.getByRole("link", { name: "To-do" }).click();
    const today = page.getByRole("region", { name: /^Today/ });
    await expect(today.getByText(`${tag} fast`)).toBeVisible();

    // The server takes 3 s to answer; the check mark doesn't wait for it.
    await page.route("**/todo/tasks/*/complete", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 3000));
      await route.continue();
    });
    await today.getByRole("checkbox", { name: `Complete ${tag} fast` }).click();
    await expect(today.getByRole("checkbox", { name: `Reopen ${tag} fast` })).toBeVisible({ timeout: 1000 });
    await page.unrouteAll({ behavior: "wait" }); // let the slow answer finish first

    // Checked off and reopened quickly in a row: the last click wins.
    await today.getByRole("checkbox", { name: `Complete ${tag} twice` }).click();
    await today.getByRole("checkbox", { name: `Reopen ${tag} twice` }).click();
    await expect(today.getByRole("checkbox", { name: `Complete ${tag} twice` })).toBeVisible();

    await expect
      .poll(async () => (await (await api.get(`/todo/days?today=${localDay()}&sync=false`)).json()).days
        .flatMap((d: { tasks: { id: string; status: string }[] }) => d.tasks)
        .filter((t: { id: string }) => t.id === fast.id || t.id === twice.id)
        .map((t: { id: string; status: string }) => `${t.id === fast.id ? "fast" : "twice"}:${t.status}`)
        .sort(), { timeout: 10_000 })
      .toEqual(["fast:done", "twice:open"]);
    await page.reload();
    await expect(today.getByRole("checkbox", { name: `Reopen ${tag} fast` })).toBeVisible();
    await expect(today.getByRole("checkbox", { name: `Complete ${tag} twice` })).toBeVisible();
  } finally {
    await api.delete(`/todo/tasks/${fast.id}`);
    await api.delete(`/todo/tasks/${twice.id}`);
  }
});

test("a user adds a routine that shows up on its days, and sees statistics", async ({ page, request }) => {
  await logIn(page);
  const api = await apiClient(page, request);
  const tag = `e2e-${Date.now()}`;

  try {
    await page.getByRole("link", { name: "To-do" }).click();
    const routines = page.getByRole("region", { name: "Routines" });
    await routines.getByRole("button", { name: /Routines/ }).click();
    await routines.getByLabel("Routine title").fill(`${tag} stretch`);
    await routines.getByLabel("Routine duration").selectOption("15m");
    await routines.getByRole("button", { name: "Add routine" }).click();
    await expect(routines.getByText(`${tag} stretch`)).toBeVisible();
    await expect(routines.getByText("Every day · 15m")).toBeVisible();

    // A daily routine appears today and tomorrow.
    const today = page.getByRole("region", { name: /^Today/ });
    await expect(today.getByText(`${tag} stretch`)).toBeVisible();
    await expect(page.getByRole("region", { name: /^Tomorrow/ }).getByText(`${tag} stretch`)).toBeVisible();

    // Doing it today shows up in the statistics.
    await today.getByRole("checkbox", { name: `Complete ${tag} stretch` }).click();
    const stats = page.getByRole("region", { name: "Statistics" });
    await expect(stats.getByText(/\d+%/)).toBeVisible();

    // Pausing removes the upcoming ones (today's done one stays).
    await routines.getByRole("switch", { name: `${tag} stretch active` }).click();
    await expect(page.getByRole("region", { name: /^Tomorrow/ }).getByText(`${tag} stretch`)).toBeHidden();
    await expect(today.getByText(`${tag} stretch`)).toBeVisible();

    await routines.getByRole("button", { name: `Delete ${tag} stretch` }).click();
    await expect(routines.getByText(`${tag} stretch`)).toBeHidden();
  } finally {
    const all: { id: string; title: string }[] = await (await api.get("/todo/routines")).json();
    for (const r of all.filter((r) => r.title.startsWith(tag))) await api.delete(`/todo/routines/${r.id}?today=${localDay()}`);
    const feed = await (await api.get(`/todo/days?today=${localDay()}`)).json();
    const tasks = [...feed.inbox, ...feed.days.flatMap((d: { tasks: unknown[] }) => d.tasks)] as { id: string; title: string }[];
    for (const t of tasks.filter((t) => t.title.startsWith(tag))) await api.delete(`/todo/tasks/${t.id}`);
  }
});

test("a user drags tasks between the inbox and the days", async ({ page, request }) => {
  await logIn(page);
  const api = await apiClient(page, request);
  const title = `e2e-${Date.now()} drag`;
  const task = await (await api.post("/todo/tasks", { title })).json();

  async function dragTo(target: import("@playwright/test").Locator) {
    // The statistics above the inbox load on their own and push it down: measure only after that.
    await expect(page.getByRole("region", { name: "Statistics" })).toHaveAttribute("aria-busy", "false");
    const row = page.getByRole("listitem").filter({ hasText: title });
    await row.hover();
    const handle = (await row.locator("[data-drag-handle]").boundingBox())!;
    const box = (await target.boundingBox())!;
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + 30, { steps: 12 });
    await expect(page.getByTestId("drag-ghost")).toHaveText(title);
    await page.mouse.up();
  }

  try {
    await page.getByRole("link", { name: "To-do" }).click();
    const inbox = page.getByRole("region", { name: "Inbox" });
    const tomorrow = page.getByRole("region", { name: /^Tomorrow/ });
    await expect(inbox.getByText(title)).toBeVisible();

    await dragTo(tomorrow);
    await expect(tomorrow.getByText(title)).toBeVisible();
    await expect(inbox.getByText(title)).toBeHidden();

    await dragTo(inbox);
    await expect(inbox.getByText(title)).toBeVisible();
    await expect(tomorrow.getByText(title)).toBeHidden();
  } finally {
    await api.delete(`/todo/tasks/${task.id}`);
  }
});

test("a user reviews Claude's plan and applies part of it", async ({ page, request }) => {
  await logIn(page);
  const api = await apiClient(page, request);
  const tag = `e2e-${Date.now()}`;
  const passport = await (await api.post("/todo/tasks", { title: `${tag} passport`, duration_min: 60 })).json();
  const photos = await (await api.post("/todo/tasks", { title: `${tag} photos` })).json();

  // The proposal itself is canned (a live Claude call costs money); applying it runs on the real stack.
  await page.route("**/todo/plan", (route) =>
    route.fulfill({
      json: {
        summary: "Passport tomorrow; photos can wait.",
        warnings: [],
        changes: [
          { task_id: passport.id, title: passport.title, from_date: null, to_date: localDay(1), order: 0, duration_min: 60, reason: "Needs doing soon" },
          { task_id: photos.id, title: photos.title, from_date: null, to_date: localDay(2), order: 0, duration_min: null, reason: "Light day" },
        ],
        days: [],
      },
    }),
  );

  try {
    await page.getByRole("link", { name: "To-do" }).click();
    await page.getByRole("button", { name: "✨ Plan with Claude" }).click();
    const dialog = page.getByRole("dialog", { name: "Plan with Claude" });
    await expect(dialog.getByText("Passport tomorrow; photos can wait.")).toBeVisible();
    await dialog.getByRole("checkbox", { name: new RegExp(`${tag} photos`) }).uncheck();
    await dialog.getByRole("button", { name: "Apply 1 change" }).click();
    await expect(dialog).toBeHidden();

    await expect(page.getByRole("region", { name: /^Tomorrow/ }).getByText(`${tag} passport`)).toBeVisible();
    await expect(page.getByRole("region", { name: "Inbox" }).getByText(`${tag} photos`)).toBeVisible();
  } finally {
    await api.delete(`/todo/tasks/${passport.id}`);
    await api.delete(`/todo/tasks/${photos.id}`);
  }
});

test("a user types tasks in plain words, reviews them and adds them", async ({ page, request }) => {
  await logIn(page);
  const api = await apiClient(page, request);
  const tag = `e2e-${Date.now()}`;

  // What Claude read is canned (a live call costs money); creating the tasks runs on the real stack.
  await page.route("**/todo/parse", (route) =>
    route.fulfill({
      json: {
        warnings: [],
        tasks: [
          { title: `${tag} dentist`, notes: "at 15:00", planned_date: localDay(1), deadline: null, duration_min: 60, duration_estimated: true, priority: "high", fixed_day: true },
          { title: `${tag} garage`, notes: "", planned_date: null, deadline: null, duration_min: 180, duration_estimated: true, priority: "low", fixed_day: false },
        ],
      },
    }),
  );

  try {
    await page.getByRole("link", { name: "To-do" }).click();
    const bar = page.getByRole("region", { name: "Quick add" });
    await bar.getByLabel("Type tasks").fill("dentist tomorrow at 3pm, important; someday clean the garage");
    await bar.getByRole("button", { name: "Read" }).click();
    await expect(bar.getByLabel("Task title").first()).toHaveValue(`${tag} dentist`);
    await expect(bar.getByText("⏱ ~1h")).toBeVisible();
    await bar.getByRole("button", { name: "Add 2 tasks" }).click();

    await expect(page.getByRole("region", { name: /^Tomorrow/ }).getByText(`${tag} dentist`)).toBeVisible();
    await expect(page.getByRole("region", { name: "Inbox" }).getByText(`${tag} garage`)).toBeVisible();
    await expect(bar.getByLabel("Type tasks")).toHaveValue("");
  } finally {
    const feed = await (await api.get(`/todo/days?today=${localDay()}`)).json();
    const all = [...feed.inbox, ...feed.days.flatMap((d: { tasks: unknown[] }) => d.tasks)] as { id: string; title: string }[];
    for (const t of all.filter((t) => t.title.startsWith(tag))) await api.delete(`/todo/tasks/${t.id}`);
  }
});

test("undone tasks stay on their past day, count on that day when ticked off, and can be marked not done", async ({ page, request }) => {
  await logIn(page);
  const api = await apiClient(page, request);
  const db = await supabaseRest(page, request);
  const tag = `e2e-${Date.now()}`;
  // A paused routine with an undone occurrence yesterday, and a regular task from yesterday.
  const routine = await db.insert("todo_routines", { title: `${tag} walk`, kind: "daily", starts_on: localDay(-5), active: false });
  const walk = await db.insert("todo_tasks", {
    title: `${tag} walk`,
    routine_id: routine.id,
    occurrence_date: localDay(-1),
    planned_date: localDay(-1),
  });
  const bills = await (await api.post("/todo/tasks", { title: `${tag} bills`, planned_date: localDay(-1) })).json();

  try {
    await page.getByRole("link", { name: "To-do" }).click();
    const yesterday = page.getByRole("region", { name: /^Yesterday/ });
    await expect(yesterday.getByText(`${tag} walk`)).toBeVisible();
    await expect(yesterday.getByText(`${tag} bills`)).toBeVisible();

    await yesterday.getByRole("checkbox", { name: `Complete ${tag} bills` }).click();
    await expect(yesterday.getByRole("checkbox", { name: `Reopen ${tag} bills` })).toBeVisible();

    // After a reload it is still there, ticked, next to the undone routine.
    await page.reload();
    await expect(yesterday.getByRole("checkbox", { name: `Reopen ${tag} bills` })).toBeVisible();
    await expect(yesterday.getByRole("checkbox", { name: `Complete ${tag} walk` })).toBeVisible();
    const saved = await (await api.get(`/todo/tasks?start=${localDay(-1)}&end=${localDay(-1)}`)).json();
    const done = saved.find((t: { id: string }) => t.id === bills.id);
    expect(done.completed_at.slice(0, 10)).toBe(localDay(-1));

    // The routine wasn't done: marking it so clears it, and with nothing left undone the day goes away.
    await yesterday.getByRole("button", { name: `Didn't do ${tag} walk` }).click();
    await expect(yesterday.getByText(`${tag} walk`)).toBeHidden();
    await page.reload();
    await expect(page.getByRole("region", { name: "Inbox" })).toBeVisible();
    await expect(page.getByText(`${tag} bills`)).toBeHidden();
  } finally {
    await api.delete(`/todo/tasks/${bills.id}`);
    await db.delete("todo_tasks", walk.id);
    await db.delete("todo_routines", routine.id);
  }
});

test("daily things are ticked off and counted apart from the tasks", async ({ page, request }) => {
  await logIn(page);
  const api = await apiClient(page, request);
  const name = `e2e-${Date.now()} water`;
  const stats = async () => (await api.get(`/todo/stats?today=${localDay()}`)).json();
  const before = await stats();

  try {
    await page.goto("/tasks/todo");
    const daily = page.getByRole("region", { name: "Daily", exact: true });
    // The form is open right away only while the card is empty.
    await expect(daily).toHaveAttribute("aria-busy", "false");
    const edit = daily.getByRole("button", { name: "Edit daily things" });
    if (await edit.isVisible()) await edit.click();
    await daily.getByLabel("Name").fill(name);
    await daily.getByRole("button", { name: "Add", exact: true }).click();
    const finish = daily.getByRole("button", { name: "Finish editing daily things" });
    await expect(daily.getByText(name).first()).toBeVisible();
    if (await finish.isVisible()) await finish.click();

    const saved = page.waitForResponse((r) => r.url().includes("/checks/") && r.request().method() === "PUT");
    await daily.getByRole("checkbox", { name }).click();
    await expect(daily.getByRole("checkbox", { name })).toBeChecked();
    expect((await saved).status()).toBe(204);
    await page.reload();
    await expect(daily.getByRole("checkbox", { name })).toBeChecked();
    await expect(daily.getByRole("group", { name: "Last 7 days" }).getByRole("listitem", { name })).toContainText("1-day streak · 100%");
    expect(await stats()).toEqual(before);

    await daily.getByRole("button", { name: "Edit daily things" }).click();
    await daily.getByRole("button", { name: `Delete ${name}` }).click();
    await daily.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(daily.getByText(name)).toHaveCount(0);
  } finally {
    const { items } = await (await api.get(`/todo/dailies?today=${localDay()}`)).json();
    for (const d of items.filter((d: { title: string }) => d.title === name)) await api.delete(`/todo/dailies/${d.id}`);
  }
});
