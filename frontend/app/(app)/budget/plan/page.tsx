"use client";

import { BudgetShell } from "@/components/budget/BudgetShell";
import { PlanModule } from "@/components/budget/PlanModule";

export default function Page() {
  return <BudgetShell>{(ledger) => <PlanModule key={ledger.id} ledger={ledger} />}</BudgetShell>;
}
