"use client";

import { useState } from "react";
import { budgetApi } from "@/lib/budget/api";
import type { Ledger } from "@/lib/budget/types";
import { useLedgers } from "@/lib/budget/useLedgers";
import { useHousehold } from "@/lib/useHousehold";
import { errorBox, secondary } from "./ui";

// Loads the user's budgets, shows the switcher (own / shared) and renders the page for the chosen one.
export function BudgetShell({ children }: { children: (ledger: Ledger, ledgers: Ledger[]) => React.ReactNode }) {
  const { ledgers, ledger, select, reload, error } = useLedgers();
  const household = useHousehold();
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  async function createShared() {
    setCreating(true);
    setCreateError(null);
    try {
      const created = await budgetApi.createShared(`${household?.name ?? "Our"} budget`);
      select(created.id);
      reload();
    } catch (e) {
      setCreateError((e as Error).message);
    } finally {
      setCreating(false);
    }
  }

  if (error) {
    return (
      <div className="flex flex-col items-start gap-3 p-6">
        <p className={errorBox}>Could not load your budgets: {error}</p>
        <button type="button" className={secondary} onClick={reload}>
          Try again
        </button>
      </div>
    );
  }
  if (!ledgers || !ledger) return <p className="p-6 text-sm text-stone-500">Loading your budget…</p>;

  const canShare = !!household && !ledgers.some((l) => l.shared);
  return (
    <div className="flex flex-1 flex-col gap-4 p-4 md:p-6">
      <div className="flex flex-wrap items-center gap-2">
        {ledgers.length > 1 && (
          <div role="group" aria-label="Budget" className="flex rounded-full bg-stone-100 p-0.5 dark:bg-zinc-800">
            {ledgers.map((l) => (
              <button
                key={l.id}
                type="button"
                aria-pressed={l.id === ledger.id}
                onClick={() => select(l.id)}
                className="rounded-full px-3.5 py-1 text-sm font-medium text-stone-500 aria-pressed:bg-white aria-pressed:text-stone-800 aria-pressed:shadow-sm dark:text-zinc-400 dark:aria-pressed:bg-zinc-900 dark:aria-pressed:text-zinc-100"
              >
                {l.shared ? "👥 " : ""}
                {l.name}
              </button>
            ))}
          </div>
        )}
        {ledgers.length === 1 && (
          <h1 className="text-lg font-semibold text-stone-800 dark:text-zinc-100">{ledger.name}</h1>
        )}
        {canShare && (
          <button type="button" className={secondary} disabled={creating} onClick={createShared}>
            {creating ? "Creating…" : `Start a shared budget with ${household.name}`}
          </button>
        )}
        {createError && <p className={errorBox}>{createError}</p>}
      </div>
      {children(ledger, ledgers)}
    </div>
  );
}
