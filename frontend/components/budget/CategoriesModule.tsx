"use client";

import { useCallback, useEffect, useState } from "react";
import { budgetApi } from "@/lib/budget/api";
import { type CategoryNode, categoryTree } from "@/lib/budget/categories";
import type { Category, CategoryKind, Ledger } from "@/lib/budget/types";
import { PALETTE } from "@/lib/colors";
import { RulesCard } from "./RulesCard";
import { card, errorBox, input, secondary, textButton } from "./ui";

type Editing = { id: string } | { parent: string | null; kind: CategoryKind } | null;

function NameForm({ initial, onSave, onCancel }: { initial: string; onSave: (name: string) => void; onCancel: () => void }) {
  const [name, setName] = useState(initial);
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) onSave(name.trim());
      }}
    >
      <input aria-label="Category name" className={`${input} py-1`} value={name} maxLength={60} autoFocus onChange={(e) => setName(e.target.value)} />
      <button type="submit" className={textButton}>
        Save
      </button>
      <button type="button" className={textButton} onClick={onCancel}>
        Cancel
      </button>
    </form>
  );
}

// Budget → Categories: two levels per kind; rename, recolour, add subcategories, delete.
export function CategoriesModule({ ledger }: { ledger: Ledger }) {
  const [categories, setCategories] = useState<Category[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing>(null);
  const [colorFor, setColorFor] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  const load = useCallback(() => budgetApi.categories(ledger.id), [ledger.id]);
  useEffect(() => {
    let current = true;
    load()
      .then((list) => current && (setCategories(list), setError(null)))
      .catch((e: Error) => current && setError(e.message));
    return () => {
      current = false;
    };
  }, [load, attempt]);

  async function act(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
      setCategories(await load());
      setEditing(null);
      setConfirm(null);
      setColorFor(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  if (!categories) {
    return error ? (
      <div className="flex flex-col items-start gap-3">
        <p className={errorBox}>Could not load categories: {error}</p>
        <button type="button" className={secondary} onClick={() => setAttempt((n) => n + 1)}>
          Try again
        </button>
      </div>
    ) : (
      <p className="text-sm text-[#6e6e73]">Loading categories…</p>
    );
  }

  // Render functions, not components: a component defined in here would be rebuilt on every render.
  function row(category: Category, child = false) {
    const isEditing = editing && "id" in editing && editing.id === category.id;
    return (
      <div key={category.id} className={`flex items-center gap-2 py-1.5 ${child ? "pl-6" : ""}`}>
        <button
          type="button"
          aria-label={`Colour of ${category.name}`}
          className="size-3 shrink-0 rounded-full ring-offset-2 hover:ring-2 hover:ring-stone-300"
          style={{ background: category.color }}
          onClick={() => setColorFor(colorFor === category.id ? null : category.id)}
        />
        {isEditing ? (
          <NameForm initial={category.name} onCancel={() => setEditing(null)} onSave={(name) => act(() => budgetApi.updateCategory(category.id, { name }))} />
        ) : (
          <span className={`flex-1 text-sm ${child ? "text-stone-600 dark:text-zinc-300" : "font-medium text-stone-800 dark:text-zinc-100"}`}>
            {category.name}
          </span>
        )}
        {!isEditing &&
          (confirm === category.id ? (
            <span className="flex items-center gap-2 text-xs">
              <span className="text-[#6e6e73]">{child ? "Delete?" : "Delete with its subcategories?"}</span>
              <button type="button" className="font-semibold text-[#e0475e]" onClick={() => act(() => budgetApi.deleteCategory(category.id))}>
                Delete
              </button>
              <button type="button" className={textButton} onClick={() => setConfirm(null)}>
                Keep
              </button>
            </span>
          ) : (
            <span className="flex gap-3 opacity-70 hover:opacity-100">
              {!child && (
                <button type="button" className={textButton} onClick={() => setEditing({ parent: category.id, kind: category.kind })}>
                  + Sub
                </button>
              )}
              <button type="button" className={textButton} onClick={() => setEditing({ id: category.id })}>
                Rename
              </button>
              <button type="button" className={textButton} onClick={() => setConfirm(category.id)}>
                Delete…
              </button>
            </span>
          ))}
        {colorFor === category.id && (
          <span role="group" aria-label={`Colours for ${category.name}`} className="flex gap-1">
            {PALETTE.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`Colour ${c}`}
                className="size-4 rounded-full"
                style={{ background: c }}
                onClick={() => act(() => budgetApi.updateCategory(category.id, { color: c }))}
              />
            ))}
          </span>
        )}
      </div>
    );
  }

  function adder(parent: string | null, kind: CategoryKind, color: string) {
    const open = editing && "parent" in editing && editing.parent === parent && editing.kind === kind;
    if (!open) return null;
    return (
      <div className={parent ? "pl-6" : ""}>
        <NameForm
          initial=""
          onCancel={() => setEditing(null)}
          onSave={(name) => act(() => budgetApi.createCategory(ledger.id, { name, kind, color, parent_id: parent }))}
        />
      </div>
    );
  }

  const column = (kind: CategoryKind, title: string) => {
    const tree: CategoryNode[] = categoryTree(categories, kind);
    return (
      <section aria-label={title} className={`${card} flex-1 p-5`}>
        <header className="mb-2 flex items-center justify-between">
          <h2 className="text-[17px] font-semibold text-stone-900 dark:text-zinc-100">{title}</h2>
          <button type="button" className={secondary} onClick={() => setEditing({ parent: null, kind })}>
            Add category
          </button>
        </header>
        {adder(null, kind, PALETTE[(tree.length * 3) % PALETTE.length])}
        <ul className="divide-y divide-stone-100 dark:divide-zinc-800">
          {tree.map((parent) => (
            <li key={parent.id} className="py-1">
              {row(parent)}
              {parent.children.map((c) => row(c, true))}
              {adder(parent.id, kind, parent.color)}
            </li>
          ))}
        </ul>
      </section>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      {error && <p className={errorBox}>{error}</p>}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        {column("expense", "Spending")}
        {column("income", "Income")}
      </div>
      <RulesCard ledger={ledger} categories={categories} />
    </div>
  );
}
