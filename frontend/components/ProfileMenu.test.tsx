import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { fakeSession, setSession, supabaseMock } from "@/test/mocks";
import { AuthProvider } from "./AuthProvider";
import { ProfileMenu } from "./ProfileMenu";

vi.mock("@/lib/supabase", async () => ({ supabase: (await import("@/test/mocks")).supabaseMock }));

async function renderMenu(placement?: "up" | "down") {
  setSession(fakeSession("franek@example.com"));
  render(
    <AuthProvider>
      <ProfileMenu placement={placement} />
    </AuthProvider>,
  );
  return screen.findByRole("button", { name: "Profile menu" });
}

describe("ProfileMenu", () => {
  it("shows the email next to the initial in the sidebar's row", async () => {
    const button = await renderMenu("up");
    expect(await screen.findByText("franek@example.com")).toBeInTheDocument();
    expect(button).toHaveTextContent("F");
  });

  it("shows the user's initial and is closed by default", async () => {
    const button = await renderMenu();
    expect(await screen.findByText("F")).toBeInTheDocument();
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Settings")).not.toBeInTheDocument();
  });

  it("switches the appearance between System, Light and Dark", async () => {
    localStorage.clear();
    await userEvent.click(await renderMenu());
    const group = screen.getByRole("group", { name: "Appearance" });
    expect(within(group).getByRole("button", { name: "System" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(within(group).getByRole("button", { name: "Dark" }));
    expect(within(group).getByRole("button", { name: "Dark" })).toHaveAttribute("aria-pressed", "true");
    expect(document.documentElement).toHaveClass("dark");
    expect(localStorage.getItem("me.theme")).toBe("dark");
    await userEvent.click(within(group).getByRole("button", { name: "Light" }));
    expect(document.documentElement).not.toHaveClass("dark");
    localStorage.clear();
  });

  it("opens with email, settings link and logout", async () => {
    await userEvent.click(await renderMenu());
    expect(screen.getByText("franek@example.com")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Settings" })).toHaveAttribute("href", "/settings");
  });

  it("logs out via Supabase", async () => {
    await userEvent.click(await renderMenu());
    await userEvent.click(screen.getByRole("button", { name: "Log out" }));
    expect(supabaseMock.auth.signOut).toHaveBeenCalled();
  });

  it("closes on outside click", async () => {
    await userEvent.click(await renderMenu());
    await userEvent.click(document.body);
    expect(screen.queryByText("Settings")).not.toBeInTheDocument();
  });
});
