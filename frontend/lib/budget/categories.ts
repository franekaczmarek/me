// Categories as a two-level tree, and their labels ("Food › Groceries").
import type { Category, CategoryKind } from "./types";

export type CategoryNode = Category & { children: Category[] };

export function categoryTree(categories: Category[], kind?: CategoryKind): CategoryNode[] {
  const top = categories.filter((c) => c.parent_id === null && (!kind || c.kind === kind));
  const byPosition = (a: Category, b: Category) => a.position - b.position || a.name.localeCompare(b.name);
  return top.sort(byPosition).map((c) => ({
    ...c,
    children: categories.filter((child) => child.parent_id === c.id).sort(byPosition),
  }));
}

export function categoryLabel(categories: Category[], id: string | null): string | null {
  const category = categories.find((c) => c.id === id);
  if (!category) return null;
  const parent = categories.find((c) => c.id === category.parent_id);
  return parent ? `${parent.name} › ${category.name}` : category.name;
}
