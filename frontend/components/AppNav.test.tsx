import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { navigationMock } from "@/test/mocks";
import { AppNav } from "./AppNav";

vi.mock("next/navigation", async () => (await import("@/test/mocks")).navigationMock);

describe("AppNav", () => {
  it("shows only the tabs of the current app", () => {
    navigationMock.usePathname.mockReturnValue("/tasks/todo");
    render(<AppNav />);
    expect(screen.getByRole("navigation", { name: "Tasks tabs" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "To-do" })).toHaveAttribute("href", "/tasks/todo");
    expect(screen.getByRole("link", { name: "Calendar" })).toHaveAttribute("href", "/tasks/calendar");
    expect(screen.getByRole("link", { name: "Mail" })).toHaveAttribute("href", "/tasks/mail");
    expect(screen.queryByRole("link", { name: "Timeline" })).not.toBeInTheDocument();
  });

  it("marks the current tab, including nested paths", () => {
    navigationMock.usePathname.mockReturnValue("/tasks/calendar/2026");
    render(<AppNav />);
    expect(screen.getByRole("link", { name: "Calendar" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "To-do" })).not.toHaveAttribute("aria-current");
  });

  it("renders nothing outside an app", () => {
    navigationMock.usePathname.mockReturnValue("/settings");
    const { container } = render(<AppNav />);
    expect(container).toBeEmptyDOMElement();
  });
});
