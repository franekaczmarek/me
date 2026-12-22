"use client";

import { BudgetShell } from "@/components/budget/BudgetShell";
import { CategoriesModule } from "@/components/budget/CategoriesModule";

export default function Page() {
  return <BudgetShell title="Categories">{(ledger) => <CategoriesModule key={ledger.id} ledger={ledger} />}</BudgetShell>;
}
