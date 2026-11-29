import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.fn();
vi.mock("@/lib/api", () => ({ api: (...args: unknown[]) => api(...args) }));

import { householdsApi, inviteLink } from "./households";

describe("householdsApi", () => {
  beforeEach(() => api.mockReset());

  it("builds the join link from the code", () => {
    expect(inviteLink("abc_-123", "https://me.test")).toBe("https://me.test/join/abc_-123");
  });

  it("sends JSON bodies only where there is something to send", async () => {
    await householdsApi.create("Home");
    expect(api).toHaveBeenLastCalledWith("/households", { method: "POST", body: '{"name":"Home"}' });
    await householdsApi.invite();
    expect(api).toHaveBeenLastCalledWith("/households/me/invites", { method: "POST" });
    await householdsApi.join("abc123XYZ");
    expect(api).toHaveBeenLastCalledWith("/households/join", { method: "POST", body: '{"code":"abc123XYZ"}' });
  });

  it("escapes codes in URLs", async () => {
    await householdsApi.preview("a/b?c");
    expect(api).toHaveBeenLastCalledWith("/households/invites/a%2Fb%3Fc");
  });
});
