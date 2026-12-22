import { expect, test } from "@playwright/test";
import { LAUNCHER_URL, logIn, requireTestUser, switchApp, testUser } from "./helpers";

// Flows for a logged-in user. Needs a confirmed test account in .env.e2e.
test.beforeEach(() => requireTestUser());

test("logs in and lands on the launcher with a tile per app", async ({ page }) => {
  await logIn(page);
  await expect(page.getByRole("link", { name: "Open Tasks" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open Life" })).toBeVisible();
  for (const tab of ["Timeline", "To-do", "Calendar", "Mail"]) {
    await expect(page.getByRole("link", { name: tab, exact: true })).toBeVisible();
  }
});

test("navigates between apps and their tabs", async ({ page }) => {
  await logIn(page);
  await page.getByRole("link", { name: "Open Tasks" }).click();
  await expect(page).toHaveURL(/\/tasks\/todo$/);
  const tabs = page.getByRole("navigation", { name: "Tasks tabs" });
  await tabs.getByRole("link", { name: "Calendar" }).click();
  await expect(page).toHaveURL(/\/tasks\/calendar$/);
  await expect(tabs.getByRole("link", { name: "Calendar" })).toHaveAttribute("aria-current", "page");
  await tabs.getByRole("link", { name: "Mail" }).click();
  await expect(page).toHaveURL(/\/tasks\/mail$/);

  await switchApp(page, "Life");
  await expect(page).toHaveURL(/\/life\/timeline$/);
  await expect(page.getByRole("navigation", { name: "Life tabs" }).getByRole("link", { name: "Timeline" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Apps" }).getByRole("link", { name: "Life" })).toHaveAttribute("aria-current", "true");

  await page.getByRole("link", { name: "Me home" }).click();
  await expect(page).toHaveURL(LAUNCHER_URL);
  await expect(page.getByRole("navigation", { name: /tabs$/ })).toHaveCount(0);
});

test("keeps the session after a reload", async ({ page }) => {
  await logIn(page, "/tasks/calendar");
  await page.reload();
  await expect(page).toHaveURL(/\/tasks\/calendar$/);
  await expect(page.getByRole("button", { name: "Profile menu" })).toBeVisible();
});

test("is sent from /login to the launcher when already logged in", async ({ page }) => {
  await logIn(page);
  await page.goto("/login");
  await expect(page).toHaveURL(LAUNCHER_URL);
});

test("old module URLs open the module in its app", async ({ page }) => {
  await logIn(page);
  for (const [old, now] of [
    ["/todo", /\/tasks\/todo$/],
    ["/calendar", /\/tasks\/calendar$/],
    ["/mail", /\/tasks\/mail$/],
    ["/timeline", /\/life\/timeline$/],
    ["/tasks", /\/tasks\/todo$/],
    ["/life", /\/life\/timeline$/],
  ] as const) {
    await page.goto(old);
    await expect(page).toHaveURL(now);
  }
});

test("settings show the account and a backend that accepts the real token", async ({ page }) => {
  await logIn(page);
  await page.getByRole("button", { name: "Profile menu" }).click();
  await expect(page.getByRole("group", { name: "Account" }).getByText(testUser.email)).toBeVisible();
  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page).toHaveURL(/\/settings$/);
  // Full stack: Supabase-issued JWT verified by FastAPI via JWKS.
  await expect(page.getByText("Backend: connected")).toBeVisible();
});

test("logs out and protects pages again", async ({ page }) => {
  await logIn(page);
  await page.getByRole("button", { name: "Profile menu" }).click();
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/life/timeline");
  await expect(page).toHaveURL(/\/login\?next=%2Flife%2Ftimeline$/);
});

test("the appearance can be set to light or dark against the system's choice, and stays after a reload", async ({ page }) => {
  // The real colour, not just the class: dark styles must follow the choice, not the system's setting.
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const white = "rgb(255, 255, 255)";
  const appearance = async (choice: string) => {
    await page.getByRole("button", { name: "Profile menu" }).click();
    await page.getByRole("group", { name: "Appearance" }).getByRole("button", { name: choice }).click();
  };

  await page.emulateMedia({ colorScheme: "dark" });
  await logIn(page);
  await expect.poll(background).not.toBe(white);

  await appearance("Light");
  await expect.poll(background).toBe(white);
  await page.reload();
  await expect.poll(background).toBe(white);

  await page.emulateMedia({ colorScheme: "light" });
  await appearance("Dark");
  await expect.poll(background).not.toBe(white);
  await page.reload();
  await expect.poll(background).not.toBe(white);

  // Back to following the system, which is what the other tests expect.
  await appearance("System");
  await expect.poll(background).toBe(white);
});
