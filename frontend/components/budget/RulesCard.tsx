"use client";

import { useEffect, useState } from "react";
import { budgetApi } from "@/lib/budget/api";
import { categoryLabel } from "@/lib/budget/categories";
import type { Category, Ledger, Rule } from "@/lib/budget/types";
import { card, errorBox, input, textButton } from "./ui";

// Budget → Categories: what imports learned ("biedronka" → Groceries); change or forget a rule.
export function RulesCard({ ledger, categories }: { ledger: Ledger; categories: Category[] }) {
  const [rules, setRules] = useState<Rule[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    budgetApi
      .rules(ledger.id)
      .then((r) => live && setRules(r))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [ledger.id]);

  async function act(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
      setRules(await budgetApi.rules(ledger.id));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <section aria-label="Rules" className={`${card} p-5`}>
      <h2 className="text-[17px] font-semibold text-stone-900 dark:text-zinc-100">Rules</h2>
      <p className="mb-3 text-xs text-[#6e6e73] dark:text-zinc-400">
        Learned from imports: a transaction mentioning these words gets the category without asking.
      </p>
      {error && <p className={errorBox}>{error}</p>}
      {rules && rules.length === 0 && <p className="text-sm text-[#6e6e73] dark:text-zinc-400">None yet: they appear as you import statements.</p>}
      {rules && rules.length > 0 && (
        <ul className="flex flex-col divide-y divide-stone-100 dark:divide-zinc-800">
          {rules.map((rule) => (
            <li key={rule.id} aria-label={rule.pattern} className="flex flex-wrap items-center gap-3 py-2">
              <span className="min-w-0 flex-1 truncate font-mono text-sm text-stone-800 dark:text-zinc-100">“{rule.pattern}”</span>
              <span className="w-56">
                <select
                  aria-label={`Category for ${rule.pattern}`}
                  className={`${input} py-1 text-xs`}
                  value={rule.category_id}
                  onChange={(e) => act(() => budgetApi.updateRule(rule.id, e.target.value))}
                >
                  {categories
                    .filter((c) => !c.archived || c.id === rule.category_id)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {categoryLabel(categories, c.id)}
                      </option>
                    ))}
                </select>
              </span>
              <button type="button" className={textButton} onClick={() => act(() => budgetApi.deleteRule(rule.id))}>
                Forget
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
