import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Launcher } from "./Launcher";

const profileApi = vi.hoisted(() => ({ get: vi.fn(), update: vi.fn() }));
vi.mock("@/lib/profile", () => ({ profileApi }));

describe("Launcher", () => {
  afterEach(() => vi.useRealTimers());

  it("shows a tile per app with its tabs as shortcuts", async () => {
    profileApi.get.mockResolvedValue({ display_name: null, birth_date: null });
    render(<Launcher />);
    expect(screen.getByRole("link", { name: "Open Tasks" })).toHaveAttribute("href", "/tasks/todo");
    expect(screen.getByRole("link", { name: "Open Life" })).toHaveAttribute("href", "/life/timeline");
    expect(screen.getByRole("link", { name: "Calendar" })).toHaveAttribute("href", "/tasks/calendar");
    expect(screen.getByRole("link", { name: "Timeline" })).toHaveAttribute("href", "/life/timeline");
  });

  it("greets the user by name for the time of day", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 28, 8, 0));
    profileApi.get.mockResolvedValue({ display_name: "Franek", birth_date: null });
    render(<Launcher />);
    expect(await screen.findByRole("heading", { level: 1, name: "Good morning, Franek" })).toBeInTheDocument();
  });

  it("still greets when the profile can't be loaded", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 28, 21, 0));
    profileApi.get.mockRejectedValue(new Error("down"));
    render(<Launcher />);
    expect(screen.getByRole("heading", { level: 1, name: "Good evening" })).toBeInTheDocument();
    await Promise.resolve();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Good evening");
  });
});
