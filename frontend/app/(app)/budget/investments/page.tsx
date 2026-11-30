"use client";

import { BudgetShell } from "@/components/budget/BudgetShell";
import { InvestmentsModule } from "@/components/budget/InvestmentsModule";

export default function Page() {
  return <BudgetShell>{(ledger) => <InvestmentsModule key={ledger.id} ledger={ledger} />}</BudgetShell>;
}
