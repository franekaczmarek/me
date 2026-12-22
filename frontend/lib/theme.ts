// Light / dark / follow-the-system appearance. The choice lives in localStorage; the `dark` class on <html>
// switches Tailwind's dark: variant (see globals.css). THEME_SCRIPT applies it before the first paint.

export type Theme = "system" | "light" | "dark";

export const THEME_KEY = "me.theme";

const systemDark = () => window.matchMedia("(prefers-color-scheme: dark)").matches;

export function getTheme(): Theme {
  const saved = typeof localStorage === "undefined" ? null : localStorage.getItem(THEME_KEY);
  return saved === "light" || saved === "dark" ? saved : "system";
}

/** Put the `dark` class on <html> (or take it off) for a theme. */
export function applyTheme(theme: Theme) {
  const dark = theme === "dark" || (theme === "system" && systemDark());
  document.documentElement.classList.toggle("dark", dark);
  document.documentElement.style.colorScheme = dark ? "dark" : "light";
}

export function setTheme(theme: Theme) {
  if (theme === "system") localStorage.removeItem(THEME_KEY);
  else localStorage.setItem(THEME_KEY, theme);
  applyTheme(theme);
}

/** While the theme follows the system, follow its changes too. Returns the unsubscribe function. */
export function followSystem(): () => void {
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const onChange = () => getTheme() === "system" && applyTheme("system");
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

/** Inline <head> script: the same as applyTheme(getTheme()), before React loads, so there is no flash. */
export const THEME_SCRIPT = `try{var t=localStorage.getItem("${THEME_KEY}");var d=t==="dark"||(t!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.classList.toggle("dark",d);document.documentElement.style.colorScheme=d?"dark":"light"}catch(e){}`;
