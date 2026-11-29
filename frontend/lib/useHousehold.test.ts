import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const householdsApi = vi.hoisted(() => ({ mine: vi.fn() }));
vi.mock("@/lib/households", () => ({ householdsApi }));

import { resetHouseholdCache, useHousehold } from "./useHousehold";

const home = { id: "h1", name: "Home", my_role: "owner", members: [], invites: [] };

describe("useHousehold", () => {
  beforeEach(() => resetHouseholdCache());

  it("loads the household once for every component", async () => {
    householdsApi.mine.mockResolvedValue(home);
    const first = renderHook(() => useHousehold());
    const second = renderHook(() => useHousehold());
    await waitFor(() => expect(first.result.current).toEqual(home));
    await waitFor(() => expect(second.result.current).toEqual(home));
    expect(householdsApi.mine).toHaveBeenCalledTimes(1);
  });

  it("reads as null when loading fails, and tries again later", async () => {
    householdsApi.mine.mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce(home);
    const failed = renderHook(() => useHousehold());
    await waitFor(() => expect(householdsApi.mine).toHaveBeenCalledTimes(1));
    expect(failed.result.current).toBeNull();
    const retry = renderHook(() => useHousehold());
    await waitFor(() => expect(retry.result.current).toEqual(home));
  });
});
