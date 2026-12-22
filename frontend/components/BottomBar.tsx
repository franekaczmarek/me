"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Icon } from "@/components/Icon";
import { appFor, isActiveTab } from "@/lib/apps";

const slot =
  "flex min-h-[52px] flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-[#6e6e73] aria-[current=page]:text-[#e8573f] aria-expanded:text-stone-900 dark:text-zinc-400 dark:aria-[current=page]:text-[#ff8a7a] dark:aria-expanded:text-zinc-100";

// Phone navigation: the app's main sections at the bottom of the screen; the others under "More".
export function BottomBar() {
  const pathname = usePathname();
  const app = appFor(pathname);
  const [more, setMore] = useState(false);

  useEffect(() => {
    if (!more) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMore(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [more]);

  if (!app || app.tabs.length < 2) return null;
  const main = app.tabs.filter((t) => t.primary).slice(0, 4);
  const rest = app.tabs.filter((t) => !main.includes(t));
  const inRest = rest.some((t) => isActiveTab(pathname, t));

  return (
    <>
      <nav
        aria-label={`${app.name} tabs`}
        className="fixed inset-x-0 bottom-0 z-30 flex border-t border-[#e6e6ea] bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden dark:border-zinc-800 dark:bg-zinc-950/95"
      >
        {main.map((tab) => (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={isActiveTab(pathname, tab) ? "page" : undefined}
            className={slot}
          >
            <Icon name={tab.icon} className="h-[22px] w-[22px]" />
            {tab.label}
          </Link>
        ))}
        {rest.length > 0 && (
          <button
            type="button"
            aria-expanded={more}
            aria-current={inRest ? "page" : undefined}
            onClick={() => setMore((m) => !m)}
            className={slot}
          >
            <Icon name="more" className="h-[22px] w-[22px]" />
            More
          </button>
        )}
      </nav>

      {more && (
        <div className="fixed inset-0 z-40 flex flex-col justify-end md:hidden">
          <button type="button" aria-label="Close" onClick={() => setMore(false)} className="absolute inset-0 bg-black/30" />
          <div
            role="dialog"
            aria-label={`More ${app.name}`}
            className="relative flex flex-col gap-0.5 rounded-t-2xl bg-white px-3 pt-3 pb-[calc(env(safe-area-inset-bottom)+12px)] dark:bg-zinc-900"
          >
            <span aria-hidden className="mx-auto mb-2 h-1 w-9 rounded-full bg-stone-300 dark:bg-zinc-700" />
            {rest.map((tab) => (
              <Link
                key={tab.href}
                href={tab.href}
                onClick={() => setMore(false)}
                aria-current={isActiveTab(pathname, tab) ? "page" : undefined}
                className="flex min-h-11 items-center gap-3 rounded-xl px-3 text-[15px] text-stone-800 aria-[current=page]:bg-[#f4f4f6] aria-[current=page]:font-medium dark:text-zinc-100 dark:aria-[current=page]:bg-zinc-800"
              >
                <span style={{ color: tab.color ?? app.color }}>
                  <Icon name={tab.icon} className="h-5 w-5" />
                </span>
                {tab.label}
              </Link>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
