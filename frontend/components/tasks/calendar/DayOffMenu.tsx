"use client";

import type { AbsenceKind } from "@/lib/tasks/calendar/api";
import { dayOffIcon, dayOffName, KIND_OPTIONS } from "@/lib/tasks/calendar/daysOff";

type Props = {
  /** The day in words, for screen readers ("Monday 2 March"). */
  day: string;
  off?: { kind: AbsenceKind; label: string } | null;
  /** A day without work anyway (e.g. a weekend). */
  free?: boolean;
  /** For narrow columns. */
  compact?: boolean;
  /** null = a normal day again. */
  onChange: (kind: AbsenceKind | null) => void;
};

/** What kind of day it is, as a chip; clicking it marks the day off or sick (or normal again). */
export function DayOffMenu({ day, off, free, compact, onChange }: Props) {
  return (
    <span className="relative inline-flex max-w-full min-w-0 items-center rounded-md focus-within:ring-2 focus-within:ring-[#ff6b57]">
      <span
        aria-hidden
        className={`truncate rounded-md px-1.5 py-0.5 text-[11px] font-medium ${
          off || free
            ? "bg-[#fdf3d8] text-[#8a6610] dark:bg-[#3a3016] dark:text-[#f2d27a]"
            : "text-[#6e6e73] hover:bg-[#f4f4f6] dark:text-zinc-400 dark:hover:bg-zinc-800"
        }`}
      >
        {off ? `${dayOffIcon(off)} ${dayOffName(off)}` : free ? "Day off" : compact ? "+ Off" : "+ Day off"}
      </span>
      {/* The native picker lies over the chip, with a taller touch target. */}
      <select
        aria-label={`Day off or sick on ${day}`}
        value={off?.kind ?? ""}
        onChange={(e) => onChange((e.target.value || null) as AbsenceKind | null)}
        className="absolute inset-x-0 -inset-y-3 cursor-pointer opacity-0 md:inset-y-0"
      >
        <option value="">Normal day</option>
        {KIND_OPTIONS.map((k) => (
          <option key={k.value} value={k.value}>
            {k.label}
          </option>
        ))}
      </select>
    </span>
  );
}
