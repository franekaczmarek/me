import { expect, test } from "@playwright/test";
import { API_URL, apiClient, logIn, requireTestUser } from "./helpers";

// The budget API through the real stack (browser login → token → FastAPI → Supabase).
test("a logged-in user records spending and sees the account balance change", async ({ page, request }) => {
  requireTestUser();
  await logIn(page);
  const api = await apiClient(page, request);
  const tag = `e2e-${Date.now()}`;
  const budgets: { id: string; shared: boolean }[] = await (await api.get("/budget/ledgers")).json();
  const mine = budgets.find((b) => !b.shared)!;
  const account = await (await api.post(`/budget/ledgers/${mine.id}/accounts`, { name: `${tag} wallet`, kind: "cash", opening_balance: "200" })).json();
  try {
    const spent = await api.post(`/budget/ledgers/${mine.id}/transactions`, {
      account_id: account.id, date: "2026-03-04", amount: "-54,20", description: `${tag} groceries`,
    });
    expect(spent.status()).toBe(201);
    expect((await spent.json()).amount).toBe("-54.20");
    const accounts: { id: string; balance: string }[] = await (await api.get(`/budget/ledgers/${mine.id}/accounts`)).json();
    expect(accounts.find((a) => a.id === account.id)!.balance).toBe("145.80");
    expect((await api.post(`/budget/ledgers/${mine.id}/transactions`, { account_id: account.id, date: "2026-03-04", amount: "1.234" })).status()).toBe(422);
    await api.delete(`/budget/transactions/${(await spent.json()).id}`);
  } finally {
    await api.delete(`/budget/accounts/${account.id}`);
  }
});

test("the budget API rejects requests without a token", async ({ request }) => {
  expect((await request.get(`${API_URL}/budget/ledgers`)).status()).toBe(401);
});
