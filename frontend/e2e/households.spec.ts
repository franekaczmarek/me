import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { API_URL, accessToken, fillLogin, logIn, requireTestUser, testUser2 } from "./helpers";

// Two people: the test account creates a household and invites the second test account.
test.beforeEach(() => {
  requireTestUser();
  test.skip(!testUser2.email || !testUser2.password, "Set E2E_EMAIL_2 and E2E_PASSWORD_2 in frontend/.env.e2e");
});

async function leaveHousehold(page: Page, request: APIRequestContext) {
  const token = await accessToken(page);
  if (token) await request.post(`${API_URL}/households/me/leave`, { headers: { Authorization: `Bearer ${token}` } });
}

test("a user invites their partner, who joins through the link after logging in", async ({ browser, request }) => {
  const owner = await (await browser.newContext()).newPage();
  const partner = await (await browser.newContext()).newPage();
  await logIn(owner);
  await logIn(partner, undefined, testUser2);
  // Start clean: neither is in a household.
  await leaveHousehold(owner, request);
  await leaveHousehold(partner, request);
  await partner.getByRole("button", { name: "Profile menu" }).click();
  await partner.getByRole("button", { name: "Log out" }).click();

  try {
    await owner.goto("/settings");
    const card = owner.getByRole("region", { name: "Household" });
    await card.getByLabel("Household name").fill("E2E home");
    await card.getByRole("button", { name: "Create household" }).click();
    await expect(card.getByText("E2E home")).toBeVisible();
    await expect(card.getByText("Owner")).toBeVisible();

    await card.getByRole("button", { name: "Create invite link" }).click();
    const link = await card.getByLabel("Invite link").inputValue();
    expect(link).toMatch(/\/join\/[A-Za-z0-9_-]+$/);

    // The partner opens the link while logged out, logs in and comes back to it.
    await partner.goto(link);
    await expect(partner).toHaveURL(/\/login\?next=%2Fjoin%2F/);
    await fillLogin(partner, testUser2);
    await expect(partner).toHaveURL(new URL(link).pathname);
    await expect(partner.getByRole("heading", { name: "Join E2E home?" })).toBeVisible();
    await partner.getByRole("button", { name: "Join E2E home" }).click();

    await expect(partner).toHaveURL(/\/settings#household$/);
    const partnerCard = partner.getByRole("region", { name: "Household" });
    await expect(partnerCard.getByRole("list", { name: "Members" }).getByRole("listitem")).toHaveCount(2);
    await expect(partnerCard.getByRole("button", { name: "Rename" })).toHaveCount(0); // only the owner renames

    // The link is used up, and the owner sees the new member.
    await partner.goto(new URL(link).pathname);
    await expect(partner.getByRole("heading", { name: "This invite can't be used" })).toBeVisible();
    await owner.reload();
    await expect(card.getByText(testUser2.email)).toBeVisible();
    await expect(card.getByLabel("Invite link")).toHaveCount(0);

    // The owner removes the partner after confirming.
    const member = card.getByRole("listitem").filter({ hasText: testUser2.email });
    await member.getByRole("button", { name: "Remove" }).click();
    await member.getByRole("button", { name: "Remove" }).click();
    await expect(card.getByText(testUser2.email)).toHaveCount(0);

    // Leaving as the last member deletes the household.
    await card.getByRole("button", { name: "Leave household" }).click();
    await expect(card.getByText(/the household will be deleted/)).toBeVisible();
    await card.getByRole("button", { name: "Leave", exact: true }).click();
    await expect(card.getByRole("button", { name: "Create household" })).toBeVisible();
  } finally {
    await leaveHousehold(owner, request);
    await leaveHousehold(partner, request);
    await owner.context().close();
    await partner.context().close();
  }
});

test("an unusable invite link says so", async ({ page }) => {
  await logIn(page, "/join/notARealCode123");
  await expect(page.getByRole("heading", { name: "This invite can't be used" })).toBeVisible();
});
