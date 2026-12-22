import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { THEME_KEY, THEME_SCRIPT, applyTheme, followSystem, getTheme, setTheme } from "./theme";

let systemDark = false;
const listeners = new Set<() => void>();

beforeEach(() => {
  systemDark = false;
  listeners.clear();
  localStorage.clear();
  document.documentElement.className = "";
  vi.stubGlobal("matchMedia", (query: string) => ({
    get matches() {
      return query.includes("dark") && systemDark;
    },
    addEventListener: (_: string, fn: () => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
  }));
});
afterEach(() => vi.unstubAllGlobals());

const isDark = () => document.documentElement.classList.contains("dark");

describe("theme", () => {
  it("follows the system until the user picks light or dark", () => {
    expect(getTheme()).toBe("system");
    systemDark = true;
    applyTheme(getTheme());
    expect(isDark()).toBe(true);

    setTheme("light");
    expect(localStorage.getItem(THEME_KEY)).toBe("light");
    expect(isDark()).toBe(false);
    expect(document.documentElement.style.colorScheme).toBe("light");

    setTheme("dark");
    systemDark = false;
    expect(getTheme()).toBe("dark");
    expect(isDark()).toBe(true);

    setTheme("system");
    expect(localStorage.getItem(THEME_KEY)).toBeNull();
    expect(isDark()).toBe(false);
  });

  it("ignores an unknown saved value", () => {
    localStorage.setItem(THEME_KEY, "purple");
    expect(getTheme()).toBe("system");
  });

  it("switches with the system only while the theme is System", () => {
    const stop = followSystem();
    systemDark = true;
    listeners.forEach((fn) => fn());
    expect(isDark()).toBe(true);

    setTheme("light");
    listeners.forEach((fn) => fn());
    expect(isDark()).toBe(false);

    stop();
    expect(listeners.size).toBe(0);
  });

  it("applies the saved choice from the inline head script", () => {
    localStorage.setItem(THEME_KEY, "dark");
    new Function(THEME_SCRIPT)();
    expect(isDark()).toBe(true);
    localStorage.setItem(THEME_KEY, "light");
    systemDark = true;
    new Function(THEME_SCRIPT)();
    expect(isDark()).toBe(false);
  });
});
