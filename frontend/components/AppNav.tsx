"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { appFor, isActiveTab } from "@/lib/apps";

// The tabs of the app the current page belongs to (none on the launcher and settings).
export function AppNav() {
  const pathname = usePathname();
  const app = appFor(pathname);
  if (!app) return null;

  return (
    <nav aria-label={`${app.name} tabs`} className="flex items-center gap-1 overflow-x-auto">
      {app.tabs.map((tab) => {
        const active = isActiveTab(pathname, tab);
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={active ? "page" : undefined}
            className={`shrink-0 rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors ${
              active
                ? "bg-stone-800 text-white shadow-sm dark:bg-zinc-100 dark:text-zinc-900"
                : "text-stone-600 hover:bg-stone-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
            }`}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
