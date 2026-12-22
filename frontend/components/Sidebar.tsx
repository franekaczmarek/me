"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon } from "@/components/Icon";
import { ProfileMenu } from "@/components/ProfileMenu";
import { APPS, appFor, isActiveTab } from "@/lib/apps";

const item =
  "flex min-h-9 items-center gap-2.5 rounded-[9px] px-2.5 py-2 text-sm text-stone-800 hover:bg-black/[.04] dark:text-zinc-200 dark:hover:bg-white/[.06]";
const active =
  "bg-white font-medium shadow-[0_1px_2px_rgba(0,0,0,0.06)] hover:bg-white dark:bg-zinc-800 dark:hover:bg-zinc-800";
const heading = "px-2.5 pb-1.5 text-[11px] font-semibold tracking-wide text-[#6e6e73] uppercase dark:text-zinc-400";

// Desktop navigation: the current app's sections, every app, and the profile at the bottom.
export function Sidebar() {
  const pathname = usePathname();
  const app = appFor(pathname);

  return (
    <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col gap-6 overflow-y-auto border-r border-[#e6e6ea] bg-[#f4f4f6] px-3.5 py-5 md:flex dark:border-zinc-800 dark:bg-zinc-900">
      <Link href="/" aria-label="Me home" className="flex items-center gap-2.5 px-2">
        <span aria-hidden className="grid h-[30px] w-[30px] place-items-center rounded-[9px] bg-[#ff6b57] text-[15px] font-bold text-white">
          M
        </span>
        <span className="text-[15px] font-semibold text-stone-900 dark:text-zinc-100">Me</span>
      </Link>

      {app && (
        <nav aria-label={`${app.name} tabs`} className="flex flex-col gap-0.5">
          <p className={heading}>{app.name}</p>
          {app.tabs.map((tab) => {
            const current = isActiveTab(pathname, tab);
            return (
              <Link
                key={tab.href}
                href={tab.href}
                aria-current={current ? "page" : undefined}
                className={`${item} ${current ? active : ""}`}
              >
                <span style={{ color: tab.color ?? app.color }}>
                  <Icon name={tab.icon} />
                </span>
                {tab.label}
              </Link>
            );
          })}
        </nav>
      )}

      <nav aria-label="Apps" className="flex flex-col gap-0.5">
        <p className={heading}>Apps</p>
        {APPS.map((a) => {
          const current = a.id === app?.id;
          return (
            <Link
              key={a.id}
              href={a.href}
              aria-current={current ? "true" : undefined}
              className={`${item} ${current ? "font-medium" : ""}`}
            >
              <span aria-hidden className="h-[18px] w-[18px] rounded-[5px]" style={{ backgroundColor: a.color }} />
              {a.name}
            </Link>
          );
        })}
      </nav>

      <div className="mt-auto">
        <ProfileMenu placement="up" />
      </div>
    </aside>
  );
}
