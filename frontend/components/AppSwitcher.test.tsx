import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { navigationMock } from "@/test/mocks";
import { AppSwitcher } from "./AppSwitcher";

vi.mock("next/navigation", async () => (await import("@/test/mocks")).navigationMock);

describe("AppSwitcher", () => {
  it("names the current app, or Apps outside an app", () => {
    navigationMock.usePathname.mockReturnValue("/life/timeline");
    const { unmount } = render(<AppSwitcher />);
    expect(screen.getByRole("button", { name: "Switch app" })).toHaveTextContent("Life");
    unmount();
    navigationMock.usePathname.mockReturnValue("/");
    render(<AppSwitcher />);
    expect(screen.getByRole("button", { name: "Switch app" })).toHaveTextContent("Apps");
  });

  it("lists every app and the launcher, and closes on a choice, Escape or a click outside", async () => {
    navigationMock.usePathname.mockReturnValue("/tasks/mail");
    const user = userEvent.setup();
    render(<AppSwitcher />);
    const button = screen.getByRole("button", { name: "Switch app" });
    expect(screen.queryByRole("link")).not.toBeInTheDocument();

    await user.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: "All apps" })).toHaveAttribute("href", "/");
    expect(screen.getByRole("link", { name: /Tasks/ })).toHaveAttribute("aria-current", "true");
    const life = screen.getByRole("link", { name: /Life/ });
    expect(life).toHaveAttribute("href", "/life/timeline");

    await user.click(life);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();

    await user.click(button);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("link")).not.toBeInTheDocument();

    await user.click(button);
    await user.click(document.body);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});
