import { describe, expect, it } from "vitest";
import { categoryLabel, categoryTree } from "./categories";
import type { Category } from "./types";

const cat = (id: string, name: string, fields: Partial<Category> = {}): Category => ({
  id, name, ledger_id: "l", parent_id: null, kind: "expense", color: "#56a8f5", archived: false, position: 0, ...fields,
});
const all = [
  cat("food", "Food", { position: 1 }),
  cat("home", "Home", { position: 0 }),
  cat("groc", "Groceries", { parent_id: "food", position: 0 }),
  cat("out", "Eating out", { parent_id: "food", position: 1 }),
  cat("salary", "Salary", { kind: "income" }),
];

describe("categories", () => {
  it("builds a sorted two-level tree, optionally of one kind", () => {
    const tree = categoryTree(all, "expense");
    expect(tree.map((c) => c.name)).toEqual(["Home", "Food"]);
    expect(tree[1].children.map((c) => c.name)).toEqual(["Groceries", "Eating out"]);
    expect(categoryTree(all, "income").map((c) => c.name)).toEqual(["Salary"]);
  });

  it("labels subcategories with their parent", () => {
    expect(categoryLabel(all, "groc")).toBe("Food › Groceries");
    expect(categoryLabel(all, "home")).toBe("Home");
    expect(categoryLabel(all, null)).toBeNull();
  });
});
