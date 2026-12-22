import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { navigationMock } from "@/test/mocks";
import { Sidebar } from "./Sidebar";

vi.mock("next/navigation", async () => (await import("@/test/mocks")).navigationMock);
vi.mock("@/lib/supabase", async () => ({ supabase: (await import("@/test/mocks")).supabaseMock }));

describe("Sidebar", () => {
  it("lists the current app's sections and marks the current one, including nested paths", () => {
    navigationMock.usePathname.mockReturnValue("/tasks/calendar/2026");
    render(<Sidebar />);
    const tabs = screen.getByRole("navigation", { name: "Tasks tabs" });
    expect(within(tabs).getByRole("link", { name: "To-do" })).toHaveAttribute("href", "/tasks/todo");
    expect(within(tabs).getByRole("link", { name: "Mail" })).toHaveAttribute("href", "/tasks/mail");
    expect(within(tabs).getByRole("link", { name: "Calendar" })).toHaveAttribute("aria-current", "page");
    expect(within(tabs).getByRole("link", { name: "To-do" })).not.toHaveAttribute("aria-current");
    expect(within(tabs).queryByRole("link", { name: "Timeline" })).not.toBeInTheDocument();
  });

  it("lists every app, marks the current one and links home", () => {
    navigationMock.usePathname.mockReturnValue("/budget/loans");
    render(<Sidebar />);
    const apps = screen.getByRole("navigation", { name: "Apps" });
    expect(within(apps).getByRole("link", { name: "Budget" })).toHaveAttribute("aria-current", "true");
    expect(within(apps).getByRole("link", { name: "Life" })).toHaveAttribute("href", "/life/timeline");
    expect(screen.getByRole("link", { name: "Me home" })).toHaveAttribute("href", "/");
    expect(screen.getByRole("button", { name: "Profile menu" })).toBeInTheDocument();
  });

  it("shows only the apps outside an app", () => {
    navigationMock.usePathname.mockReturnValue("/settings");
    render(<Sidebar />);
    expect(screen.getAllByRole("navigation")).toHaveLength(1);
    expect(within(screen.getByRole("navigation", { name: "Apps" })).getAllByRole("link")).toHaveLength(3);
  });
});
