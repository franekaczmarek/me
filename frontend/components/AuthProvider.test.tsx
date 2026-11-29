import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { fakeSession, routerMock, setSession } from "@/test/mocks";
import { AuthGate, AuthProvider, nextPath } from "./AuthProvider";

vi.mock("@/lib/supabase", async () => ({ supabase: (await import("@/test/mocks")).supabaseMock }));
vi.mock("next/navigation", async () => (await import("@/test/mocks")).navigationMock);

function renderGate(requireAuth: boolean) {
  return render(
    <AuthProvider>
      <AuthGate requireAuth={requireAuth}>
        <p>secret content</p>
      </AuthGate>
    </AuthProvider>,
  );
}

describe("AuthGate", () => {
  it("shows a loading state before the session is known", () => {
    setSession(null);
    renderGate(true);
    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("redirects logged-out users to /login, remembering the page", async () => {
    setSession(null);
    window.history.replaceState(null, "", "/join/abc123XYZ");
    renderGate(true);
    await waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith("/login?next=%2Fjoin%2Fabc123XYZ"));
    window.history.replaceState(null, "", "/");
    expect(screen.queryByText("secret content")).not.toBeInTheDocument();
  });

  it("renders protected content for logged-in users", async () => {
    setSession(fakeSession());
    renderGate(true);
    expect(await screen.findByText("secret content")).toBeInTheDocument();
    expect(routerMock.replace).not.toHaveBeenCalled();
  });

  it("redirects from the home page to plain /login", async () => {
    setSession(null);
    window.history.replaceState(null, "", "/");
    renderGate(true);
    await waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith("/login"));
  });

  it("sends logged-in users to the remembered page after logging in", async () => {
    window.history.replaceState(null, "", "/login?next=%2Fjoin%2Fabc123XYZ");
    setSession(fakeSession());
    renderGate(false);
    await waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith("/join/abc123XYZ"));
    window.history.replaceState(null, "", "/");
  });

  it("sends logged-in users away from login/signup pages", async () => {
    setSession(fakeSession());
    renderGate(false);
    await waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith("/"));
    expect(screen.queryByText("secret content")).not.toBeInTheDocument();
  });

  it("shows login/signup pages to logged-out users", async () => {
    setSession(null);
    renderGate(false);
    expect(await screen.findByText("secret content")).toBeInTheDocument();
  });
});

describe("nextPath", () => {
  it("keeps pages of this app and ignores anything else", () => {
    expect(nextPath("?next=%2Ftasks%2Ftodo")).toBe("/tasks/todo");
    expect(nextPath("")).toBe("/");
    expect(nextPath("?next=https%3A%2F%2Fevil.example")).toBe("/");
    expect(nextPath("?next=%2F%2Fevil.example")).toBe("/");
    expect(nextPath("?next=%2F%5Cevil.example")).toBe("/");
  });
});
