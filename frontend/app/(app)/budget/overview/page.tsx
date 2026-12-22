"use client";

import { BudgetShell } from "@/components/budget/BudgetShell";
import { OverviewModule } from "@/components/budget/OverviewModule";

export default function Page() {
  return <BudgetShell title="Overview">{(ledger) => <OverviewModule key={ledger.id} ledger={ledger} />}</BudgetShell>;
}
