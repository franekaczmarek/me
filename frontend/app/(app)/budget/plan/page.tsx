"use client";

import { BudgetShell } from "@/components/budget/BudgetShell";
import { YearPlanModule } from "@/components/budget/YearPlanModule";

export default function Page() {
  return <BudgetShell>{(ledger, ledgers) => <YearPlanModule key={ledger.id} ledger={ledger} ledgers={ledgers} />}</BudgetShell>;
}
