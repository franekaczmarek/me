"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { APPS } from "@/lib/apps";
import { darken, lighten, withAlpha } from "@/lib/colors";
import { isoDay } from "@/lib/dates";
import { profileApi } from "@/lib/profile";

function greeting(hour: number): string {
  if (hour < 5) return "Good night";
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

// The "Me" home page: a tile per app, with its tabs as shortcuts.
export function Launcher() {
  const [name, setName] = useState<string | null>(null);
  const [glances, setGlances] = useState<Record<string, string>>({});

  useEffect(() => {
    let current = true;
    profileApi
      .get()
      .then((p) => current && setName(p.display_name))
      .catch(() => {}); // the greeting just stays without a name
    return () => {
      current = false;
    };
  }, []);

  // One line per app that has something to tell (e.g. bills due); a failure just leaves it out.
  useEffect(() => {
    let current = true;
    const today = isoDay(new Date());
    for (const app of APPS) {
      if (!app.glance) continue;
      api<{ line: string }>(`${app.glance}?today=${today}`)
        .then((g) => current && setGlances((all) => ({ ...all, [app.id]: g.line })))
        .catch(() => {});
    }
    return () => {
      current = false;
    };
  }, []);

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-10 sm:px-6">
      <h1 className="text-2xl font-semibold text-stone-800 dark:text-zinc-100">
        {greeting(new Date().getHours())}
        {name ? `, ${name}` : ""}
      </h1>
      <p className="mt-1 text-sm text-stone-500 dark:text-zinc-400">Where to today?</p>

      <ul className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {APPS.map((app) => (
          <li
            key={app.id}
            className="group relative flex flex-col rounded-3xl border border-stone-100 bg-white p-6 shadow-[0_8px_30px_rgba(120,100,80,0.06)] transition-transform hover:-translate-y-0.5 dark:border-zinc-800 dark:bg-zinc-900"
            style={
              {
                "--label": darken(app.color, 0.45),
                "--label-dark": lighten(app.color, 0.45),
              } as React.CSSProperties
            }
          >
            <span
              aria-hidden
              className="flex h-14 w-14 items-center justify-center rounded-2xl text-2xl"
              style={{ backgroundColor: withAlpha(app.color, 0.16) }}
            >
              {app.icon}
            </span>
            <h2 className="mt-4 text-lg font-semibold text-stone-800 dark:text-zinc-100">
              <Link href={app.href} aria-label={`Open ${app.name}`} className="after:absolute after:inset-0 after:rounded-3xl">
                {app.name}
              </Link>
            </h2>
            <p className="mt-1 text-sm text-stone-500 dark:text-zinc-400">{app.description}</p>
            {glances[app.id] && (
              <p aria-label={`${app.name} at a glance`} className="mt-2 text-sm font-medium text-(--label) dark:text-(--label-dark)">
                {glances[app.id]}
              </p>
            )}
            <div className="relative mt-4 flex flex-wrap gap-2">
              {app.tabs.map((tab) => (
                <Link
                  key={tab.href}
                  href={tab.href}
                  className="rounded-full px-3 py-1 text-xs font-medium text-(--label) hover:brightness-95 dark:text-(--label-dark)"
                  style={{ backgroundColor: withAlpha(app.color, 0.14) }}
                >
                  {tab.label}
                </Link>
              ))}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
