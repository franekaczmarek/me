"use client";

import { BudgetShell } from "@/components/budget/BudgetShell";
import { ImportModule } from "@/components/budget/ImportModule";

export default function Page() {
  return <BudgetShell title="Import">{(ledger) => <ImportModule key={ledger.id} ledger={ledger} />}</BudgetShell>;
}
