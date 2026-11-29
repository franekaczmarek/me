"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { APPS, appFor } from "@/lib/apps";
import { withAlpha } from "@/lib/colors";

// The current app's name; opens a menu to jump to the launcher or another app.
export function AppSwitcher() {
  const pathname = usePathname();
  const current = appFor(pathname);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label="Switch app"
        aria-expanded={open}
        className="flex shrink-0 items-center gap-2 rounded-full py-1 pr-3 pl-1 text-sm font-semibold text-stone-800 hover:bg-stone-100 dark:text-zinc-100 dark:hover:bg-zinc-800"
      >
        <span aria-hidden className="grid h-7 w-7 grid-cols-2 place-content-center gap-0.5 rounded-full bg-stone-100 p-1.5 dark:bg-zinc-800">
          {[0, 1, 2, 3].map((i) => (
            <span
              key={i}
              className="h-1.5 w-1.5 rounded-full bg-stone-300 dark:bg-zinc-600"
              style={APPS[i] ? { backgroundColor: APPS[i].color } : undefined}
            />
          ))}
        </span>
        {/* On a phone only the current app's name shows next to the icon. */}
        <span className={current ? "" : "hidden sm:inline"}>{current?.name ?? "Apps"}</span>
      </button>
      {open && (
        <div className="absolute left-0 z-30 mt-2 w-72 rounded-3xl border border-stone-100 bg-white p-2 shadow-[0_8px_30px_rgba(120,100,80,0.12)] dark:border-zinc-800 dark:bg-zinc-900">
          <Link
            href="/"
            onClick={() => setOpen(false)}
            className="flex items-center gap-3 rounded-2xl px-3 py-2 text-sm font-medium text-stone-700 hover:bg-stone-50 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <span aria-hidden className="flex h-9 w-9 items-center justify-center rounded-full bg-stone-100 text-base dark:bg-zinc-800">
              🏠
            </span>
            All apps
          </Link>
          {APPS.map((app) => (
            <Link
              key={app.id}
              href={app.href}
              onClick={() => setOpen(false)}
              aria-current={current?.id === app.id ? "true" : undefined}
              className={`flex items-center gap-3 rounded-2xl px-3 py-2 hover:bg-stone-50 dark:hover:bg-zinc-800 ${
                current?.id === app.id ? "bg-stone-50 dark:bg-zinc-800" : ""
              }`}
            >
              <span
                aria-hidden
                className="flex h-9 w-9 items-center justify-center rounded-full text-base"
                style={{ backgroundColor: withAlpha(app.color, 0.16) }}
              >
                {app.icon}
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-medium text-stone-800 dark:text-zinc-100">{app.name}</span>
                <span className="block truncate text-xs text-stone-500 dark:text-zinc-400">
                  {app.tabs.map((t) => t.label).join(" · ")}
                </span>
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
