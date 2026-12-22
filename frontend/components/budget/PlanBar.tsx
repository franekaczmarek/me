import { toCents } from "@/lib/budget/money";

const MINT = "bg-[#4cc9a0]";
const CORAL = "bg-[#ff7a6b]";

/** Bar of actual against plan: mint while within it, coral when over (the capacity-bar colours). */
export function PlanBar({ actual, planned, label }: { actual: string; planned: string | null; label: string }) {
  const a = toCents(actual) ?? 0;
  const p = planned === null ? null : (toCents(planned) ?? 0);
  if (p === null) return <div className="h-2 rounded-[4px] bg-stone-100 dark:bg-zinc-800" aria-hidden />;
  const over = a > p;
  const width = p === 0 ? (a > 0 ? 100 : 0) : Math.min(100, (a / p) * 100);
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={p / 100}
      aria-valuenow={a / 100}
      className="h-2 rounded-[4px] bg-stone-100 dark:bg-zinc-800"
    >
      {width > 0 && <div className={`h-2 rounded-[4px] ${over ? CORAL : MINT}`} style={{ width: `${width}%` }} />}
    </div>
  );
}
