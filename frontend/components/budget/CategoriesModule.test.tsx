import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CategoriesModule } from "./CategoriesModule";
import { categories, ledger } from "./fixtures";

const budgetApi = vi.hoisted(() => ({
  categories: vi.fn(), createCategory: vi.fn(), updateCategory: vi.fn(), deleteCategory: vi.fn(),
  rules: vi.fn(), updateRule: vi.fn(), deleteRule: vi.fn(),
}));
vi.mock("@/lib/budget/api", () => ({ budgetApi }));

beforeEach(() => {
  budgetApi.categories.mockResolvedValue(categories);
  for (const fn of [budgetApi.createCategory, budgetApi.updateCategory, budgetApi.deleteCategory, budgetApi.updateRule, budgetApi.deleteRule]) fn.mockResolvedValue({});
  budgetApi.rules.mockResolvedValue([{ id: "r1", ledger_id: "l1", pattern: "biedronka", category_id: "groc", hits: 3 }]);
});

describe("CategoriesModule", () => {
  it("shows spending and income trees", async () => {
    render(<CategoriesModule ledger={ledger} />);
    const spending = await screen.findByRole("region", { name: "Spending" });
    expect(within(spending).getByText("Groceries")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Income" })).getByText("Salary")).toBeInTheDocument();
  });

  it("adds a subcategory with its parent's colour and kind", async () => {
    render(<CategoriesModule ledger={ledger} />);
    const spending = await screen.findByRole("region", { name: "Spending" });
    const food = within(spending).getByText("Food").parentElement!;
    await userEvent.click(within(food).getByRole("button", { name: "+ Sub" }));
    await userEvent.type(screen.getByLabelText("Category name"), "Snacks{Enter}");
    expect(budgetApi.createCategory).toHaveBeenCalledWith("l1", { name: "Snacks", kind: "expense", color: "#4cc9a0", parent_id: "food" });
  });

  it("renames, recolours and deletes after confirming", async () => {
    render(<CategoriesModule ledger={ledger} />);
    const spending = await screen.findByRole("region", { name: "Spending" });
    const home = within(spending).getByText("Home").parentElement!;
    await userEvent.click(within(home).getByRole("button", { name: "Rename" }));
    const name = screen.getByLabelText("Category name");
    await userEvent.clear(name);
    await userEvent.type(name, "Flat{Enter}");
    expect(budgetApi.updateCategory).toHaveBeenCalledWith("home", { name: "Flat" });
    await userEvent.click(await screen.findByRole("button", { name: "Colour of Home" }));
    await userEvent.click(within(screen.getByRole("group", { name: "Colours for Home" })).getByRole("button", { name: "Colour #9b87f5" }));
    expect(budgetApi.updateCategory).toHaveBeenCalledWith("home", { color: "#9b87f5" });
    const row = within(screen.getByRole("region", { name: "Spending" })).getByText("Home").parentElement!;
    await userEvent.click(within(row).getByRole("button", { name: "Delete…" }));
    await userEvent.click(within(row).getByRole("button", { name: "Delete" }));
    expect(budgetApi.deleteCategory).toHaveBeenCalledWith("home");
  });

  it("lists learned rules, changes their category and forgets them", async () => {
    render(<CategoriesModule ledger={ledger} />);
    const rules = await screen.findByRole("region", { name: "Rules" });
    const rule = await within(rules).findByRole("listitem", { name: "biedronka" });
    expect(within(rule).getByRole("combobox")).toHaveValue("groc");
    expect(within(rule).getByRole("option", { name: "Food › Groceries" })).toBeInTheDocument();
    await userEvent.selectOptions(within(rule).getByRole("combobox"), "home");
    expect(budgetApi.updateRule).toHaveBeenCalledWith("r1", "home");
    await userEvent.click(within(rule).getByRole("button", { name: "Forget" }));
    expect(budgetApi.deleteRule).toHaveBeenCalledWith("r1");
  });
});
