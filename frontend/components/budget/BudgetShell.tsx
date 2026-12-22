"use client";

import { useState } from "react";
import { budgetApi } from "@/lib/budget/api";
import type { Ledger } from "@/lib/budget/types";
import { useLedgers } from "@/lib/budget/useLedgers";
import { useHousehold } from "@/lib/useHousehold";
import { pageEyebrow, pageTitle } from "@/components/styles";
import { errorBox, secondary } from "./ui";

// Loads the user's budgets, shows the switcher (own / shared) and renders the page for the chosen one.
export function BudgetShell({
  title,
  children,
}: {
  /** The tab's name, shown as the page title. */
  title?: string;
  children: (ledger: Ledger, ledgers: Ledger[]) => React.ReactNode;
}) {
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
  if (!ledgers || !ledger) return <p className="p-6 text-sm text-[#6e6e73]">Loading your budget…</p>;

  const canShare = !!household && !ledgers.some((l) => l.shared);
  return (
    <div className="flex flex-1 flex-col gap-6 px-4 py-5 md:px-10 md:py-9">
      <header className="flex flex-wrap items-end gap-x-4 gap-y-3">
        <div className="mr-auto">
          <p className={pageEyebrow}>
            {ledger.shared ? "👥 " : ""}
            {ledger.name}
          </p>
          {title && <h1 className={pageTitle}>{title}</h1>}
        </div>
        {ledgers.length > 1 && (
          <div role="group" aria-label="Budget" className="flex rounded-[10px] bg-[#ececf0] p-0.5 dark:bg-zinc-800">
            {ledgers.map((l) => (
              <button
                key={l.id}
                type="button"
                aria-pressed={l.id === ledger.id}
                onClick={() => select(l.id)}
                className="h-8 rounded-[8px] px-3 text-[13px] font-medium text-[#6e6e73] hover:text-stone-900 aria-pressed:bg-white aria-pressed:text-stone-900 aria-pressed:shadow-[0_1px_2px_rgba(0,0,0,0.08)] dark:text-zinc-400 dark:aria-pressed:bg-zinc-950 dark:aria-pressed:text-zinc-100"
              >
                {l.shared ? "👥 " : ""}
                {l.name}
              </button>
            ))}
          </div>
        )}
        {canShare && (
          <button type="button" className={secondary} disabled={creating} onClick={createShared}>
            {creating ? "Creating…" : `Start a shared budget with ${household.name}`}
          </button>
        )}
        {createError && <p className={`${errorBox} w-full`}>{createError}</p>}
      </header>
      {children(ledger, ledgers)}
    </div>
  );
}
