import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Household } from "@/lib/households";
import { HouseholdCard } from "./HouseholdCard";

const householdsApi = vi.hoisted(() => ({
  mine: vi.fn(),
  create: vi.fn(),
  rename: vi.fn(),
  setColor: vi.fn(),
  invite: vi.fn(),
  revokeInvite: vi.fn(),
  leave: vi.fn(),
  removeMember: vi.fn(),
}));
vi.mock("@/lib/households", () => ({
  householdsApi,
  inviteLink: (code: string) => `${window.location.origin}/join/${code}`,
}));

const home: Household = {
  id: "h1",
  name: "Home",
  my_role: "owner",
  members: [
    { user_id: "u1", role: "owner", color: "#ff7a6b", joined_at: "", name: "Franek", email: "me@example.com", is_me: true },
    { user_id: "u2", role: "member", color: "#56a8f5", joined_at: "", name: "Julia", email: "julia@example.com", is_me: false },
  ],
  invites: [{ code: "code123456", created_at: "2026-11-01T10:00:00Z", expires_at: "2026-11-08T10:00:00Z" }],
};

beforeEach(() => {
  householdsApi.mine.mockResolvedValue(home);
});

describe("HouseholdCard", () => {
  it("offers to create a household when there is none", async () => {
    householdsApi.mine.mockResolvedValue(null);
    householdsApi.create.mockResolvedValue({ ...home, members: home.members.slice(0, 1), invites: [] });
    const user = userEvent.setup();
    render(<HouseholdCard />);
    const name = await screen.findByLabelText("Household name");
    await user.clear(name);
    await user.type(name, "Our flat");
    await user.click(screen.getByRole("button", { name: "Create household" }));
    expect(householdsApi.create).toHaveBeenCalledWith("Our flat");
    expect(await screen.findByText("Franek")).toBeInTheDocument();
  });

  it("lists members with the owner marked and the open invite link", async () => {
    render(<HouseholdCard />);
    const members = await screen.findByRole("list", { name: "Members" });
    expect(within(members).getByText("Julia")).toBeInTheDocument();
    expect(within(members).getByText("Owner")).toBeInTheDocument();
    expect(within(members).getByText("(you)")).toBeInTheDocument();
    expect(screen.getByLabelText("Invite link")).toHaveValue(`${window.location.origin}/join/code123456`);
  });

  it("creates an invite and reloads the household", async () => {
    householdsApi.invite.mockResolvedValue(home.invites[0]);
    const user = userEvent.setup();
    render(<HouseholdCard />);
    await user.click(await screen.findByRole("button", { name: "Create invite link" }));
    expect(householdsApi.invite).toHaveBeenCalled();
    expect(householdsApi.mine).toHaveBeenCalledTimes(2);
  });

  it("removes a member only after an inline confirmation", async () => {
    householdsApi.removeMember.mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<HouseholdCard />);
    const julia = (await screen.findByText("Julia")).closest("li")!;
    await user.click(within(julia).getByRole("button", { name: "Remove" }));
    expect(householdsApi.removeMember).not.toHaveBeenCalled();
    expect(within(julia).getByText("Remove Julia?")).toBeInTheDocument();
    await user.click(within(julia).getByRole("button", { name: "Remove" }));
    expect(householdsApi.removeMember).toHaveBeenCalledWith("u2");
  });

  it("hides owner actions from members", async () => {
    householdsApi.mine.mockResolvedValue({
      ...home,
      my_role: "member",
      members: home.members.map((m) => ({ ...m, is_me: !m.is_me, role: m.is_me ? "member" : "owner" })),
    });
    render(<HouseholdCard />);
    await screen.findByText("Julia");
    expect(screen.queryByRole("button", { name: "Rename" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove" })).not.toBeInTheDocument();
  });

  it("picks my colour", async () => {
    householdsApi.setColor.mockResolvedValue(home);
    const user = userEvent.setup();
    render(<HouseholdCard />);
    expect(await screen.findByRole("button", { name: "Colour #ff7a6b" })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "Colour #9b87f5" }));
    expect(householdsApi.setColor).toHaveBeenCalledWith("#9b87f5");
  });

  it("warns that the last member leaving deletes the household, and shows errors", async () => {
    householdsApi.mine.mockResolvedValue({ ...home, members: home.members.slice(0, 1) });
    householdsApi.leave.mockRejectedValue(new Error("Database unavailable"));
    const user = userEvent.setup();
    render(<HouseholdCard />);
    await user.click(await screen.findByRole("button", { name: "Leave household" }));
    expect(screen.getByText(/the household will be deleted/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Leave" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Database unavailable");
    expect(screen.getByRole("button", { name: "Leave" })).toBeInTheDocument(); // still asking
  });

  it("offers to try again when loading fails", async () => {
    householdsApi.mine.mockRejectedValueOnce(new Error("down"));
    const user = userEvent.setup();
    render(<HouseholdCard />);
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Julia")).toBeInTheDocument();
  });
});
