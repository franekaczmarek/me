"use client";

import { billAmount } from "@/lib/tasks/calendar/format";
import type { BillItem, Segment } from "@/lib/tasks/calendar/grid";
import type { Bill } from "@/lib/tasks/calendar/types";

/** A bill or expected income of the Budget app on its due date; opens its panel. */
export function BillChip({ segment, rowOffset, onOpen }: { segment: Segment<BillItem>; rowOffset: number; onOpen: (bill: Bill) => void }) {
  const { bill } = segment.occurrence;
  const paid = bill.status === "paid";
  const income = !bill.amount.startsWith("-");
  const state = paid ? (income ? "received" : "paid") : income ? "expected" : "to pay";
  return (
    <button
      type="button"
      aria-label={`${bill.name}, ${billAmount(bill)}, ${state}`}
      title={`${bill.name} · ${billAmount(bill)} · ${state}`}
      onClick={() => onOpen(bill)}
      style={{ gridColumn: `${segment.startCol + 1} / ${segment.endCol + 2}`, gridRow: segment.lane + rowOffset }}
      className={`pointer-events-auto @container mx-1 my-px flex min-w-0 items-center gap-1 rounded-full bg-[#34c38f]/15 px-2 text-left text-[11px] font-medium text-[#1f6b4a] hover:brightness-95 dark:text-[#7fe0b8] ${
        paid ? "opacity-60" : ""
      }`}
    >
      <span aria-hidden>{paid ? "✓" : "💸"}</span>
      <span className={`truncate ${paid ? "line-through" : ""}`}>{bill.name}</span>
      {/* The name matters more: the amount shows only where both fit. */}
      <span className="ml-auto hidden shrink-0 tabular-nums @[8rem]:inline">{billAmount(bill, true)}</span>
    </button>
  );
}
