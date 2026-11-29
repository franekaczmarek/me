"use client";

import { BudgetShell } from "@/components/budget/BudgetShell";
import { TransactionsModule } from "@/components/budget/TransactionsModule";

export default function Page() {
  return <BudgetShell>{(ledger) => <TransactionsModule key={ledger.id} ledger={ledger} />}</BudgetShell>;
}
