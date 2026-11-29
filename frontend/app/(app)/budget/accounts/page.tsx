"use client";

import { BudgetShell } from "@/components/budget/BudgetShell";
import { AccountsModule } from "@/components/budget/AccountsModule";

export default function Page() {
  return <BudgetShell>{(ledger) => <AccountsModule key={ledger.id} ledger={ledger} />}</BudgetShell>;
}
