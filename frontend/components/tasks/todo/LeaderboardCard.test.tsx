import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Leaderboard } from "@/lib/tasks/todo/types";
import { LeaderboardCard } from "./LeaderboardCard";

const todoApi = vi.hoisted(() => ({ leaderboard: vi.fn() }));
vi.mock("@/lib/tasks/todo/api", () => ({ todoApi }));

const board: Leaderboard = {
  period: "week",
  start: "2026-03-02",
  end: "2026-03-04",
  people: [
    { user_id: "j", name: "Julia", color: "#56a8f5", is_me: false, done: 4, minutes: 90, on_time: 3, on_time_rate: 0.75 },
    { user_id: "f", name: "Franek", color: "#ff7a6b", is_me: true, done: 2, minutes: 0, on_time: 2, on_time_rate: 1 },
  ],
};

beforeEach(() => todoApi.leaderboard.mockResolvedValue(board));

describe("LeaderboardCard", () => {
  it("ranks people with their numbers, bars sized to the leader, and details", async () => {
    render(<LeaderboardCard version={0} />);
    const ranking = await screen.findByRole("list", { name: "Ranking" });
    const rows = within(ranking).getAllByRole("listitem");
    expect(rows[0]).toHaveAccessibleName("Julia: 4 shared tasks done · 1h 30m · 75% on time");
    expect(rows[1]).toHaveAccessibleName("Franek: 2 shared tasks done · 100% on time");
    expect(within(rows[1]).getByText("(you)")).toBeInTheDocument();
    const bar = (row: HTMLElement) => row.querySelector<HTMLElement>("[style*=width]")!;
    expect(bar(rows[0]).style.width).toBe("100%");
    expect(bar(rows[1]).style.width).toBe("50%");
  });

  it("switches between week and month", async () => {
    const user = userEvent.setup();
    render(<LeaderboardCard version={0} />);
    await screen.findByRole("list", { name: "Ranking" });
    expect(screen.getByRole("button", { name: "Week" })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "Month" }));
    expect(todoApi.leaderboard).toHaveBeenLastCalledWith("month");
  });

  it("says when nothing shared was done yet, and hides without a household", async () => {
    todoApi.leaderboard.mockResolvedValue({ ...board, people: board.people.map((p) => ({ ...p, done: 0, on_time_rate: null })) });
    const { unmount } = render(<LeaderboardCard version={0} />);
    expect(await screen.findByText("No shared tasks done yet this week.")).toBeInTheDocument();
    unmount();
    todoApi.leaderboard.mockResolvedValue({ ...board, people: [] });
    const { container } = render(<LeaderboardCard version={0} />);
    await vi.waitFor(() => expect(todoApi.leaderboard).toHaveBeenCalled());
    await vi.waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it("shows load errors", async () => {
    todoApi.leaderboard.mockRejectedValueOnce(new Error("down"));
    render(<LeaderboardCard version={0} />);
    expect(await screen.findByText("Could not load the leaderboard: down")).toBeInTheDocument();
  });
});
