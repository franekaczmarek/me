import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { navigationMock } from "@/test/mocks";
import { BottomBar } from "./BottomBar";

vi.mock("next/navigation", async () => (await import("@/test/mocks")).navigationMock);

describe("BottomBar", () => {
  it("shows an app's sections without More when they all fit", () => {
    navigationMock.usePathname.mockReturnValue("/tasks/todo");
    render(<BottomBar />);
    const bar = screen.getByRole("navigation", { name: "Tasks tabs" });
    expect(within(bar).getAllByRole("link").map((l) => l.textContent)).toEqual(["To-do", "Calendar", "Mail"]);
    expect(within(bar).getByRole("link", { name: "To-do" })).toHaveAttribute("aria-current", "page");
    expect(screen.queryByRole("button", { name: "More" })).not.toBeInTheDocument();
  });

  it("puts the other sections under More, which closes on a choice, Escape or a tap outside", async () => {
    navigationMock.usePathname.mockReturnValue("/budget/loans");
    const user = userEvent.setup();
    render(<BottomBar />);
    const bar = screen.getByRole("navigation", { name: "Budget tabs" });
    expect(within(bar).getAllByRole("link")).toHaveLength(4);
    const more = screen.getByRole("button", { name: "More" });
    // The current page (Loans) lives under More, so More is the highlighted slot.
    expect(more).toHaveAttribute("aria-current", "page");

    await user.click(more);
    const sheet = screen.getByRole("dialog", { name: "More Budget" });
    expect(within(sheet).getByRole("link", { name: "Loans" })).toHaveAttribute("aria-current", "page");
    await user.click(within(sheet).getByRole("link", { name: "Categories" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    await user.click(more);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    await user.click(more);
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("is not shown outside an app or for a one-section app", () => {
    navigationMock.usePathname.mockReturnValue("/settings");
    const { container, unmount } = render(<BottomBar />);
    expect(container).toBeEmptyDOMElement();
    unmount();
    navigationMock.usePathname.mockReturnValue("/life/timeline");
    const second = render(<BottomBar />);
    expect(second.container).toBeEmptyDOMElement();
  });
});
