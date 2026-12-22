"use client";

import { BudgetShell } from "@/components/budget/BudgetShell";
import { RecurringModule } from "@/components/budget/RecurringModule";

export default function Page() {
  return <BudgetShell title="Bills & income">{(ledger) => <RecurringModule key={ledger.id} ledger={ledger} />}</BudgetShell>;
}
