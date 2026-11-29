"use client";

import { useEffect, useState } from "react";
import { MemberAvatar } from "@/components/MemberAvatar";
import { todoApi } from "@/lib/tasks/todo/api";
import { formatMinutes } from "@/lib/tasks/todo/format";
import type { Leaderboard, LeaderboardPeriod, LeaderboardPerson } from "@/lib/tasks/todo/types";

// One hue for every bar: bars show how much, the avatar and name show who (validated with the
// dataviz checker: the "on time" green, light / dark steps; values are always printed).
const BAR = "bg-[#2fb88a] dark:bg-[#229a74]";
const PERIODS: { value: LeaderboardPeriod; label: string }[] = [
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
];

function details(p: LeaderboardPerson): string {
  const parts = [`${p.done} shared ${p.done === 1 ? "task" : "tasks"} done`];
  if (p.minutes) parts.push(formatMinutes(p.minutes));
  if (p.on_time_rate !== null) parts.push(`${Math.round(p.on_time_rate * 100)}% on time`);
  return parts.join(" · ");
}

/** Who did the most shared tasks this week or month. `version` changes → reload. */
export function LeaderboardCard({ version }: { version: number }) {
  const [period, setPeriod] = useState<LeaderboardPeriod>("week");
  const [board, setBoard] = useState<Leaderboard | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    todoApi
      .leaderboard(period)
      .then((b) => {
        if (!current) return;
        setBoard(b);
        setError(null);
      })
      .catch((e: Error) => current && setError(`Could not load the leaderboard: ${e.message}`));
    return () => {
      current = false;
    };
  }, [period, version]);

  if (board && board.people.length === 0) return null; // not in a household
  const max = Math.max(1, ...(board?.people.map((p) => p.done) ?? []));
  const nobody = board !== null && board.people.every((p) => p.done === 0);

  return (
    <section
      aria-label="Leaderboard"
      className="rounded-3xl border border-stone-100 bg-white p-5 shadow-[0_8px_30px_rgba(120,100,80,0.06)] dark:border-zinc-800 dark:bg-zinc-900"
    >
      <header className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-stone-800 dark:text-zinc-100">Shared tasks</h2>
        <div role="group" aria-label="Period" className="flex rounded-full bg-stone-100 p-0.5 dark:bg-zinc-800">
          {PERIODS.map((p) => (
            <button
              key={p.value}
              type="button"
              aria-pressed={period === p.value}
              onClick={() => setPeriod(p.value)}
              className="rounded-full px-3 py-1 text-xs font-medium text-stone-500 aria-pressed:bg-white aria-pressed:text-stone-800 aria-pressed:shadow-sm dark:text-zinc-400 dark:aria-pressed:bg-zinc-900 dark:aria-pressed:text-zinc-100"
            >
              {p.label}
            </button>
          ))}
        </div>
      </header>
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
      {board && (
        <>
          <ol aria-label="Ranking" className="mt-4 flex flex-col gap-3">
            {board.people.map((p, i) => (
              <li key={p.user_id} className="group relative flex items-center gap-3" aria-label={`${p.name}: ${details(p)}`}>
                <span className="w-4 text-right text-xs font-semibold text-stone-400 tabular-nums">{i + 1}</span>
                <MemberAvatar member={p} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-sm font-medium text-stone-800 dark:text-zinc-100">
                      {p.name}
                      {p.is_me && <span className="ml-1 text-xs font-normal text-stone-500">(you)</span>}
                    </span>
                    <span className="text-sm font-semibold text-stone-700 tabular-nums dark:text-zinc-200">{p.done}</span>
                  </div>
                  {/* Track + bar: 4 px rounded data end anchored at the left. */}
                  <div className="mt-1.5 h-2 rounded-[4px] bg-stone-100 dark:bg-zinc-800">
                    {p.done > 0 && (
                      <div className={`h-2 rounded-[4px] ${BAR}`} style={{ width: `${(p.done / max) * 100}%` }} />
                    )}
                  </div>
                </div>
                {/* Hover layer: the details of the row. */}
                <span
                  role="tooltip"
                  className="pointer-events-none absolute top-full left-11 z-10 mt-1 hidden rounded-xl bg-stone-800 px-2.5 py-1 text-[11px] whitespace-nowrap text-white shadow-lg group-hover:block dark:bg-zinc-700"
                >
                  {details(p)}
                </span>
              </li>
            ))}
          </ol>
          <p className="mt-3 text-xs text-stone-500 dark:text-zinc-400">
            {nobody
              ? `No shared tasks done yet this ${period}.`
              : "Shared tasks count for whoever ticks them off."}
          </p>
        </>
      )}
    </section>
  );
}
