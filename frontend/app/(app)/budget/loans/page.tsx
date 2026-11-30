"use client";

import { BudgetShell } from "@/components/budget/BudgetShell";
import { LoansModule } from "@/components/budget/LoansModule";

export default function Page() {
  return <BudgetShell>{(ledger) => <LoansModule key={ledger.id} ledger={ledger} />}</BudgetShell>;
}
