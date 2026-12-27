"use client";

import Link from "next/link";
import { useState } from "react";
import { meta, primary, secondary, sectionTitle } from "@/components/styles";
import { Message } from "@/components/ui";
import { ROUTES } from "@/lib/apps";
import { billAmount, fullDay } from "@/lib/tasks/calendar/format";
import type { Bill } from "@/lib/tasks/calendar/types";

type Props = {
  bill: Bill;
  /** Records the payment, or undoes it. */
  onPay: (paid: boolean) => Promise<void>;
  onClose: () => void;
};

/** A bill (or expected income) of the Budget app: what, how much, when; paid with one click. */
export function BillPanel({ bill, onPay, onClose }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const income = !bill.amount.startsWith("-");
  const paid = bill.status === "paid";

  async function act() {
    setBusy(true);
    setError(null);
    try {
      await onPay(!paid);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className={`break-words ${sectionTitle}`}>{bill.name}</h2>
          <p className={meta}>{bill.shared ? `👥 ${bill.ledger_name}` : bill.ledger_name}</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="grid size-8 shrink-0 place-items-center rounded-lg text-lg text-[#6e6e73] hover:bg-[#f4f4f6] dark:hover:bg-zinc-800">
          ×
        </button>
      </header>
      <div>
        <p className="text-2xl font-semibold text-stone-900 tabular-nums dark:text-zinc-100">{billAmount(bill)}</p>
        <p className={meta}>
          {income ? "Expected" : "Due"} {fullDay(bill.due_date)}
          {paid && ` · ${income ? "received" : "paid"}`}
        </p>
      </div>
      {error && <Message kind="error">{error}</Message>}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={act} className={paid ? secondary : primary}>
          {paid ? "Undo" : income ? "Mark received" : "Mark paid"}
        </button>
        <Link href={ROUTES.recurring} className={secondary}>
          Open in Budget
        </Link>
      </div>
      {!paid && <p className={meta}>Records it in Budget with today&apos;s date and ticks off its reminder in To-do.</p>}
    </>
  );
}
