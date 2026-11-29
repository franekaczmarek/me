import { expect, type Page, test } from "@playwright/test";
import { apiClient, logIn, requireTestUser, testUser2 } from "./helpers";

// Two people in one household share tasks and events.
test.beforeEach(() => {
  requireTestUser();
  test.skip(!testUser2.email || !testUser2.password, "Set E2E_EMAIL_2 and E2E_PASSWORD_2 in frontend/.env.e2e");
});

const pad = (n: number) => String(n).padStart(2, "0");
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

type Api = Awaited<ReturnType<typeof apiClient>>;

async function cleanUp(api: Api, tag: string) {
  for (const [list, path] of [
    [`/todo/tasks?start=${today()}&end=${today()}`, "/todo/tasks/"],
    [`/calendar/events?start=${today()}&end=${today()}`, "/calendar/events/"],
  ]) {
    const rows: { id: string; title: string }[] = await (await api.get(list)).json();
    for (const row of rows.filter((r) => r.title.startsWith(tag))) await api.delete(`${path}${row.id}`);
  }
  await api.post("/households/me/leave", {});
}

test("a shared task for the partner shows up for them, and the owner sees who ticked it off", async ({ browser, request }) => {
  const tag = `e2e-${Date.now()}`;
  const owner: Page = await (await browser.newContext()).newPage();
  const partner: Page = await (await browser.newContext()).newPage();
  await logIn(owner);
  await logIn(partner, undefined, testUser2);
  const ownerApi = await apiClient(owner, request);
  const partnerApi = await apiClient(partner, request);
  await ownerApi.post("/households/me/leave", {});
  await partnerApi.post("/households/me/leave", {});
  const home = await (await ownerApi.post("/households", { name: "E2E home" })).json();
  const { code } = await (await ownerApi.post("/households/me/invites", {})).json();
  await partnerApi.post("/households/join", { code });

  try {
    // The owner adds a shared task for the partner, and a private one.
    await owner.goto("/tasks/todo");
    await owner.getByRole("button", { name: "Add task" }).click();
    const panel = owner.getByRole("complementary", { name: "New task" });
    await panel.getByLabel("Title").fill(`${tag} water plants`);
    await panel.getByLabel("Share with E2E home").check();
    await panel.getByLabel("For").selectOption({ label: "e2e-partner" });
    await panel.getByRole("button", { name: "Add task" }).click();
    const ownerToday = owner.getByRole("region", { name: /^Today/ });
    const ownerRow = ownerToday.getByRole("listitem").filter({ hasText: `${tag} water plants` });
    await expect(ownerRow.getByRole("img", { name: "For e2e-partner" })).toBeVisible();
    await ownerApi.post("/todo/tasks", { title: `${tag} private`, planned_date: today() });

    // A shared event too.
    await ownerApi.post("/calendar/events", {
      title: `${tag} dinner`, start_date: today(), end_date: today(), start_time: "19:00", end_time: "21:00",
      household_id: home.id,
    });

    // The partner sees the shared things, not the private task, and ticks the task off.
    await partner.goto("/tasks/todo");
    const partnerToday = partner.getByRole("region", { name: /^Today/ });
    const partnerRow = partnerToday.getByRole("listitem").filter({ hasText: `${tag} water plants` });
    await expect(partnerRow.getByRole("img", { name: "For me" })).toBeVisible();
    await expect(partnerToday.getByText(`${tag} private`)).toHaveCount(0);
    await expect(partnerToday.getByRole("link", { name: `${tag} dinner, 19:00` })).toBeVisible();
    await partnerRow.getByRole("checkbox", { name: `Complete ${tag} water plants` }).click();
    await expect(partnerRow.getByRole("checkbox", { name: `Reopen ${tag} water plants` })).toBeVisible();

    // The owner sees it done, by the partner.
    await owner.reload();
    await expect(ownerRow.getByText("by e2e-partner")).toBeVisible();

    // …and the household leaderboard puts the partner first.
    const ranking = owner.getByRole("region", { name: "Leaderboard" }).getByRole("list", { name: "Ranking" });
    await expect(ranking.getByRole("listitem").first()).toHaveAccessibleName(/^e2e-partner: 1 shared task done/);
    await expect(ranking.getByRole("listitem").nth(1)).toHaveAccessibleName(/: 0 shared tasks done$/);
  } finally {
    await cleanUp(ownerApi, tag);
    await cleanUp(partnerApi, tag);
    await owner.context().close();
    await partner.context().close();
  }
});
