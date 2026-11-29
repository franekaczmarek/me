import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { routerMock } from "@/test/mocks";
import { JoinHousehold } from "./JoinHousehold";

vi.mock("next/navigation", async () => (await import("@/test/mocks")).navigationMock);
const householdsApi = vi.hoisted(() => ({ preview: vi.fn(), mine: vi.fn(), join: vi.fn() }));
vi.mock("@/lib/households", () => ({ householdsApi }));

const preview = { household_id: "h1", household_name: "Home", invited_by: "Franek", member_count: 1, expires_at: "" };

beforeEach(() => {
  householdsApi.preview.mockResolvedValue(preview);
  householdsApi.mine.mockResolvedValue(null);
});

describe("JoinHousehold", () => {
  it("shows who invited you and joins", async () => {
    householdsApi.join.mockResolvedValue({});
    const user = userEvent.setup();
    render(<JoinHousehold code="code123456" />);
    expect(await screen.findByRole("heading", { name: "Join Home?" })).toBeInTheDocument();
    expect(screen.getByText(/Franek invited you\. 1 member so far\./)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Join Home" }));
    expect(householdsApi.join).toHaveBeenCalledWith("code123456");
    expect(routerMock.push).toHaveBeenCalledWith("/settings#household");
  });

  it("explains an unusable link", async () => {
    householdsApi.preview.mockRejectedValue(new Error("This invite link is invalid, used or expired"));
    render(<JoinHousehold code="code123456" />);
    expect(await screen.findByRole("heading", { name: "This invite can't be used" })).toBeInTheDocument();
    expect(screen.getByText(/invalid, used or expired/)).toBeInTheDocument();
  });

  it("does not offer to join when already in a household", async () => {
    householdsApi.mine.mockResolvedValue({ id: "h2", name: "Flat" });
    render(<JoinHousehold code="code123456" />);
    expect(await screen.findByText(/You are in Flat\. Leave it first/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Join Home" })).not.toBeInTheDocument();
  });

  it("knows when you are already in this one, and shows join errors", async () => {
    householdsApi.mine.mockResolvedValue({ id: "h1", name: "Home" });
    const { unmount } = render(<JoinHousehold code="code123456" />);
    expect(await screen.findByText("You are already in this household.")).toBeInTheDocument();
    unmount();

    householdsApi.mine.mockResolvedValue(null);
    householdsApi.join.mockRejectedValue(new Error("This invite link is invalid, used or expired"));
    const user = userEvent.setup();
    render(<JoinHousehold code="code123456" />);
    await user.click(await screen.findByRole("button", { name: "Join Home" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("invalid, used or expired");
  });
});
