"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { supabase } from "@/lib/supabase";
import { getTheme, setTheme, type Theme } from "@/lib/theme";

const THEMES: { value: Theme; label: string }[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

/** "down": the round avatar of the phone's top bar; "up": the sidebar's profile row, menu opening above it. */
export function ProfileMenu({ placement = "down" }: { placement?: "down" | "up" }) {
  const { session } = useAuth();
  const email = session?.user.email ?? "";
  const [open, setOpen] = useState(false);
  const [theme, setThemeState] = useState<Theme>("system");
  const appearanceId = useId();
  const ref = useRef<HTMLDivElement>(null);

  function choose(value: Theme) {
    setTheme(value);
    setThemeState(value);
  }

  // Close the menu on outside click.
  useEffect(() => {
    if (!open) return;
    function onClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => {
          // The saved choice lives in localStorage: read it when the menu opens (not while rendering on the server).
          setThemeState(getTheme());
          setOpen((o) => !o);
        }}
        aria-label="Profile menu"
        aria-expanded={open}
        className={
          placement === "up"
            ? "flex w-full min-h-11 items-center gap-2.5 rounded-[9px] px-2.5 text-left text-[13px] text-stone-800 hover:bg-black/[.04] dark:text-zinc-200 dark:hover:bg-white/[.06]"
            : "flex h-9 w-9 items-center justify-center rounded-full"
        }
      >
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#e5e5ea] text-xs font-semibold text-stone-700 dark:bg-zinc-700 dark:text-zinc-100">
          {email.charAt(0).toUpperCase() || "?"}
        </span>
        {placement === "up" && <span className="min-w-0 truncate">{email}</span>}
      </button>
      {open && (
        <div
          role="group"
          aria-label="Account"
          className={`absolute z-40 w-56 overflow-hidden rounded-xl border border-[#e6e6ea] bg-white py-1 shadow-[0_8px_30px_rgba(0,0,0,0.12)] dark:border-zinc-700 dark:bg-zinc-900 ${
            placement === "up" ? "bottom-full left-0 mb-2" : "right-0 mt-2"
          }`}
        >
          <p className="truncate border-b border-[#e6e6ea] px-4 py-2 text-xs text-[#6e6e73] dark:border-zinc-700 dark:text-zinc-400">
            {email}
          </p>
          <div className="border-b border-[#e6e6ea] px-4 py-2.5 dark:border-zinc-700">
            <p id={appearanceId} className="mb-1.5 text-xs text-[#6e6e73] dark:text-zinc-400">
              Appearance
            </p>
            <div role="group" aria-labelledby={appearanceId} className="flex rounded-[9px] bg-[#ececf0] p-0.5 dark:bg-zinc-800">
              {THEMES.map((t) => (
                <button
                  key={t.value}
                  type="button"
                  aria-pressed={theme === t.value}
                  onClick={() => choose(t.value)}
                  className="h-7 flex-1 rounded-[7px] text-xs font-medium text-[#6e6e73] aria-pressed:bg-white aria-pressed:text-stone-900 aria-pressed:shadow-[0_1px_2px_rgba(0,0,0,0.08)] dark:text-zinc-400 dark:aria-pressed:bg-zinc-950 dark:aria-pressed:text-zinc-100"
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
          <Link
            href="/settings"
            onClick={() => setOpen(false)}
            className="block px-4 py-2.5 text-sm hover:bg-[#f4f4f6] dark:hover:bg-zinc-800"
          >
            Settings
          </Link>
          {/* AuthGate redirects to /login once the session is gone. */}
          <button
            type="button"
            onClick={() => supabase.auth.signOut()}
            className="block w-full px-4 py-2.5 text-left text-sm hover:bg-[#f4f4f6] dark:hover:bg-zinc-800"
          >
            Log out
          </button>
        </div>
      )}
    </div>
  );
}
