import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.fn();
vi.mock("@/lib/api", () => ({ api: (...args: unknown[]) => api(...args) }));

import { profileApi } from "./profile";

describe("profileApi", () => {
  beforeEach(() => api.mockReset());

  it("reads the profile", async () => {
    api.mockResolvedValue({ display_name: "Ann", birth_date: null });
    await expect(profileApi.get()).resolves.toEqual({ display_name: "Ann", birth_date: null });
    expect(api).toHaveBeenCalledWith("/profile");
  });

  it("sends only the changed fields", async () => {
    await profileApi.update({ birth_date: "1990-01-02" });
    expect(api).toHaveBeenCalledWith("/profile", { method: "PATCH", body: '{"birth_date":"1990-01-02"}' });
  });
});
