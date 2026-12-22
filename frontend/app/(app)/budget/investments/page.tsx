"use client";

import { BudgetShell } from "@/components/budget/BudgetShell";
import { InvestmentsModule } from "@/components/budget/InvestmentsModule";

export default function Page() {
  return <BudgetShell title="Investments">{(ledger) => <InvestmentsModule key={ledger.id} ledger={ledger} />}</BudgetShell>;
}
