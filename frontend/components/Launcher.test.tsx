import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Launcher } from "./Launcher";

const profileApi = vi.hoisted(() => ({ get: vi.fn(), update: vi.fn() }));
vi.mock("@/lib/profile", () => ({ profileApi }));
const api = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", () => ({ api }));
api.mockResolvedValue({ line: "1 bill due this week · 99,99 PLN" });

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

  it("shows an app's line at a glance and leaves it out when it fails", async () => {
    profileApi.get.mockResolvedValue({ display_name: null, birth_date: null });
    render(<Launcher />);
    expect(await screen.findByLabelText("Budget at a glance")).toHaveTextContent("1 bill due this week · 99,99 PLN");
    expect(api).toHaveBeenCalledWith(expect.stringMatching(/^\/budget\/glance\?today=\d{4}-\d{2}-\d{2}$/));
    expect(screen.queryByLabelText("Tasks at a glance")).not.toBeInTheDocument();
  });

  it("still shows the tile when the glance fails", async () => {
    api.mockRejectedValueOnce(new Error("down"));
    profileApi.get.mockResolvedValue({ display_name: null, birth_date: null });
    render(<Launcher />);
    expect(screen.getByRole("link", { name: "Open Budget" })).toBeInTheDocument();
    await Promise.resolve();
    expect(screen.queryByLabelText("Budget at a glance")).not.toBeInTheDocument();
  });
});
