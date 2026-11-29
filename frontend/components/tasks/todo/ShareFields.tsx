"use client";

import type { Household } from "@/lib/households";

const select =
  "rounded-md border border-zinc-300 bg-white px-2 py-2 text-base dark:border-zinc-700 dark:bg-zinc-900";

// "Share with <household>" and, for tasks, who it's for. Renders nothing without a household.
export function ShareFields({
  household,
  shared,
  onShared,
  assignee,
  onAssignee,
}: {
  household: Household | null | undefined;
  shared: boolean;
  onShared: (shared: boolean) => void;
  /** Tasks only: "" = anyone. */
  assignee?: string;
  onAssignee?: (userId: string) => void;
}) {
  if (!household) return null;
  return (
    <fieldset className="flex flex-col gap-2 text-sm">
      <legend className="mb-1 font-medium text-zinc-700 dark:text-zinc-300">Household</legend>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={shared} onChange={(e) => onShared(e.target.checked)} />
        Share with {household.name}
      </label>
      {shared && onAssignee && (
        <label className="flex flex-col gap-1">
          <span className="font-medium text-zinc-700 dark:text-zinc-300">For</span>
          <select value={assignee ?? ""} onChange={(e) => onAssignee(e.target.value)} className={select}>
            <option value="">Anyone</option>
            {household.members.map((m) => (
              <option key={m.user_id} value={m.user_id}>
                {m.is_me ? `Me (${m.name})` : m.name}
              </option>
            ))}
          </select>
        </label>
      )}
    </fieldset>
  );
}
