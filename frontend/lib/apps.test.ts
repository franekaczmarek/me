import { describe, expect, it } from "vitest";
import { APPS, LEGACY_REDIRECTS, ROUTES, appFor, isActiveTab } from "./apps";

describe("apps registry", () => {
  it("has Tasks, Life and Budget, each opening on its first tab inside its own folder", () => {
    expect(APPS.map((a) => a.id)).toEqual(["tasks", "life", "budget"]);
    for (const app of APPS) {
      expect(app.href).toBe(app.tabs[0].href);
      for (const tab of app.tabs) expect(tab.href.startsWith(`/${app.id}/`)).toBe(true);
    }
  });

  it("puts at most 4 sections of each app on the phone's bottom bar", () => {
    for (const app of APPS) {
      const primary = app.tabs.filter((t) => t.primary).length;
      expect(primary).toBeGreaterThan(0);
      expect(primary).toBeLessThanOrEqual(4);
    }
  });

  it("finds the app of a page, but not of the launcher, settings or a look-alike path", () => {
    expect(appFor("/tasks/calendar")?.id).toBe("tasks");
    expect(appFor("/tasks")?.id).toBe("tasks");
    expect(appFor("/life/timeline/2020")?.id).toBe("life");
    expect(appFor("/")).toBeUndefined();
    expect(appFor("/settings")).toBeUndefined();
    expect(appFor("/tasksforce")).toBeUndefined();
  });

  it("marks the current tab, including nested pages", () => {
    const calendar = { href: ROUTES.calendar, label: "Calendar", icon: "calendar" as const };
    expect(isActiveTab("/tasks/calendar", calendar)).toBe(true);
    expect(isActiveTab("/tasks/calendar/2026", calendar)).toBe(true);
    expect(isActiveTab("/tasks/calendarx", calendar)).toBe(false);
    expect(isActiveTab("/tasks/todo", calendar)).toBe(false);
  });

  it("redirects old module URLs and bare app URLs", () => {
    const map = Object.fromEntries(LEGACY_REDIRECTS.map((r) => [r.source, r.destination]));
    expect(map).toEqual({
      "/todo": "/tasks/todo",
      "/calendar": "/tasks/calendar",
      "/mail": "/tasks/mail",
      "/timeline": "/life/timeline",
      "/tasks": "/tasks/todo",
      "/life": "/life/timeline",
      "/budget": "/budget/overview",
    });
  });
});
