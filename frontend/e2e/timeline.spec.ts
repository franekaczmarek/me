import { expect, test } from "@playwright/test";
import { apiClient, logIn, switchApp, PIXEL_PNG, requireTestUser } from "./helpers";

// Timeline UI on the real stack. Data is seeded through the API and removed afterwards.
test.beforeEach(() => requireTestUser());

test("the timeline shows the user's events and their details", async ({ page, request }) => {
  await logIn(page, "/life/timeline");
  const api = await apiClient(page, request);
  await api.patch("/profile", { birth_date: null });
  const tag = `e2e-${Date.now()}`;
  const category = await (await api.post("/timeline/categories", { name: tag, color: "#2563eb" })).json();
  const school = await (
    await api.post("/timeline/events", {
      title: `${tag} school`,
      start: "2006",
      end: "2009-06",
      category_id: category.id,
      description: "Class 3B",
    })
  ).json();
  const born = await (await api.post("/timeline/events", { title: `${tag} born`, start: "1990-03-04" })).json();

  try {
    // Without a birth date the timeline suggests setting it.
    await page.reload();
    await expect(page.getByText(/set your birth date/)).toBeVisible();

    // Birth date set in Settings drives the initial view.
    await page.getByRole("button", { name: "Profile menu" }).click();
    await page.getByRole("group", { name: "Account" }).getByRole("link", { name: "Settings" }).click();
    await page.getByLabel("Birth date").fill("1990-03-04");
    await page.getByRole("button", { name: "Save profile" }).click();
    await expect(page.getByText("Profile saved.")).toBeVisible();

    await switchApp(page, "Life");
    const timeline = page.getByTestId("timeline");
    await expect(timeline.getByText(`${tag} school`)).toBeVisible();
    await expect(timeline.getByText(`${tag} born`)).toBeVisible();
    await expect(page.getByText(/set your birth date/)).toBeHidden();

    await timeline.getByText(`${tag} school`).click();
    const details = page.getByRole("complementary", { name: "Event details" });
    await expect(details).toContainText("2006 – June 2009");
    await expect(details).toContainText(tag);
    await expect(details).toContainText("Class 3B");

    await page.getByRole("button", { name: "Close panel" }).click();
    await expect(details).toBeHidden();
  } finally {
    await api.delete(`/timeline/events/${school.id}`);
    await api.delete(`/timeline/events/${born.id}`);
    await api.delete(`/timeline/categories/${category.id}`);
    await api.patch("/profile", { birth_date: null });
  }
});

test("a user adds, edits and deletes an event in the UI", async ({ page, request }) => {
  await logIn(page, "/life/timeline");
  const api = await apiClient(page, request);
  const title = `e2e-${Date.now()} first job`;

  try {
    await page.getByRole("button", { name: "Add event" }).click();
    const form = page.getByRole("complementary", { name: "New event" });
    await form.getByLabel("Title").fill(title);
    await form.getByLabel("Date year").fill(String(new Date().getFullYear() - 1));
    await form.getByLabel("Date month").selectOption("September");
    await form.getByLabel("Period (has an end date)").check();
    await form.getByLabel("End year").fill(String(new Date().getFullYear()));
    await form.getByLabel("Description").fill("Junior developer");
    await form.getByRole("button", { name: "Add event" }).click();

    const details = page.getByRole("complementary", { name: "Event details" });
    await expect(details).toContainText(title);
    await expect(details).toContainText(`September ${new Date().getFullYear() - 1} – ${new Date().getFullYear()}`);
    const timeline = page.getByTestId("timeline");
    await expect(timeline.getByText(title)).toBeVisible();

    await details.getByRole("button", { name: "Edit" }).click();
    const edit = page.getByRole("complementary", { name: "Edit event" });
    await edit.getByLabel("Title").fill(`${title} (edited)`);
    await edit.getByRole("button", { name: "Save changes" }).click();
    await expect(details).toContainText(`${title} (edited)`);
    await expect(timeline.getByText(`${title} (edited)`)).toBeVisible();

    // Survives a reload: it was really saved.
    await page.reload();
    await page.getByTestId("timeline").getByText(`${title} (edited)`).click();
    await details.getByRole("button", { name: "Delete…" }).click();
    await details.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(details).toBeHidden();
    await expect(timeline.getByText(title)).toBeHidden();
  } finally {
    const events: { id: string; title: string }[] = await (await api.get("/timeline/events")).json();
    for (const e of events.filter((e) => e.title.startsWith(title))) await api.delete(`/timeline/events/${e.id}`);
  }
});

test("double-clicking the timeline starts a new event on that day", async ({ page }) => {
  await logIn(page, "/life/timeline");
  // An empty spot near the top-left corner of the timeline.
  await page.getByTestId("timeline").dblclick({ position: { x: 24, y: 16 } });
  const form = page.getByRole("complementary", { name: "New event" });
  await expect(form.getByLabel("Date year")).not.toHaveValue("");
  await expect(form.getByLabel("Date day")).not.toHaveValue("");
  await form.getByRole("button", { name: "Cancel" }).click();
  await expect(form).toBeHidden();
});

test("a user manages categories and sees their colors on the timeline", async ({ page, request }) => {
  await logIn(page, "/life/timeline");
  const api = await apiClient(page, request);
  const tag = `e2e-${Date.now()}`;
  const event = await (await api.post("/timeline/events", { title: `${tag} trip`, start: "2024-05-10" })).json();

  try {
    await page.reload();
    await page.getByRole("button", { name: "Categories" }).click();
    const panel = page.getByRole("complementary", { name: "Categories" });
    await panel.getByLabel("New category name").fill(tag);
    await panel.getByLabel("New category color").fill("#dc2626");
    await panel.getByRole("button", { name: "Add" }).click();
    await expect(panel.getByLabel(`${tag} name`)).toHaveValue(tag);

    // Duplicate names are explained.
    await panel.getByLabel("New category name").fill(tag.toUpperCase());
    await panel.getByRole("button", { name: "Add" }).click();
    await expect(panel.getByText("A category with this name already exists.")).toBeVisible();

    // Put the event in the category; the timeline item takes its color.
    await page.getByRole("button", { name: "Fit all" }).click();
    await page.getByTestId("timeline").getByText(`${tag} trip`).click();
    await page.getByRole("complementary", { name: "Event details" }).getByRole("button", { name: "Edit" }).click();
    const edit = page.getByRole("complementary", { name: "Edit event" });
    await edit.getByLabel("Category").selectOption(tag);
    await edit.getByRole("button", { name: "Save changes" }).click();
    const item = page.getByTestId("timeline").getByRole("button", { name: `${tag} trip` });
    await expect(item).toHaveAttribute("data-color", "#dc2626");

    // Deleting the category keeps the event.
    await page.getByRole("button", { name: "Categories" }).click();
    await panel.getByRole("button", { name: `Delete ${tag}` }).click();
    await panel.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(panel.getByLabel(`${tag} name`)).toBeHidden();
    await expect(item).toBeVisible();
    await expect(item).not.toHaveAttribute("data-color", "#dc2626");
  } finally {
    await api.delete(`/timeline/events/${event.id}`);
    const categories: { id: string; name: string }[] = await (await api.get("/timeline/categories")).json();
    for (const c of categories.filter((c) => c.name.toLowerCase() === tag)) await api.delete(`/timeline/categories/${c.id}`);
  }
});

test("a user adds a photo to an event, captions it and deletes it", async ({ page, request }) => {
  await logIn(page, "/life/timeline");
  const api = await apiClient(page, request);
  const title = `e2e-${Date.now()} photo event`;
  const event = await (await api.post("/timeline/events", { title, start: "2024-05-10" })).json();

  try {
    await page.reload();
    await page.getByRole("button", { name: "Fit all" }).click();
    await page.getByTestId("timeline").getByText(title).click();
    const photos = page.getByRole("complementary", { name: "Event details" }).getByRole("region", { name: "Photos" });
    await expect(photos.getByText("No photos yet.")).toBeVisible();

    await photos.getByLabel("Add photos").setInputFiles({ name: "pixel.png", mimeType: "image/png", buffer: PIXEL_PNG });
    const thumb = photos.getByRole("img", { name: "Event photo" });
    await expect(thumb).toBeVisible();
    // The signed thumbnail URL really loads from Supabase Storage.
    await expect.poll(() => thumb.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);

    await thumb.click();
    const viewer = page.getByRole("dialog", { name: "Photo" });
    await viewer.getByLabel("Caption").fill("Tiny pixel");
    await viewer.getByRole("button", { name: "Save caption" }).click();
    await expect(photos.getByRole("list").getByRole("img", { name: "Tiny pixel" })).toBeVisible();

    await viewer.getByRole("button", { name: "Delete…" }).click();
    await viewer.getByRole("button", { name: "Delete photo" }).click();
    await expect(viewer).toBeHidden();
    await expect(photos.getByText("No photos yet.")).toBeVisible();
  } finally {
    await api.delete(`/timeline/events/${event.id}`);
  }
});
