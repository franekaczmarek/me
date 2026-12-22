"use client";

import { BudgetShell } from "@/components/budget/BudgetShell";
import { YearPlanModule } from "@/components/budget/YearPlanModule";

export default function Page() {
  return <BudgetShell title="Year plan">{(ledger, ledgers) => <YearPlanModule key={ledger.id} ledger={ledger} ledgers={ledgers} />}</BudgetShell>;
}
