// Describing recurring bills and income.
import type { Frequency } from "./types";

const ORDINAL = (n: number) => {
  const tail = n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n}${tail}`;
};
const WEEKDAY = new Intl.DateTimeFormat("en-GB", { weekday: "long" });
const MONTH_DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long" });

/** "Every month on the 10th", "Every 2 weeks on Monday", "Every year on 3 March". */
export function describeSchedule(frequency: Frequency, every: number, startsOn: string): string {
  const start = new Date(`${startsOn}T12:00:00`);
  const unit = { weekly: "week", monthly: "month", yearly: "year" }[frequency];
  const period = every === 1 ? `Every ${unit}` : `Every ${every} ${unit}s`;
  if (frequency === "weekly") return `${period} on ${WEEKDAY.format(start)}`;
  if (frequency === "monthly") return `${period} on the ${ORDINAL(start.getDate())}`;
  return `${period} on ${MONTH_DAY.format(start)}`;
}

/** Days from today to a date (negative = past). */
export function daysUntil(day: string, today: string): number {
  return Math.round((Date.parse(`${day}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);
}

/** "today", "tomorrow", "in 5 days", "3 days late". */
export function dueLabel(day: string, today: string): string {
  const n = daysUntil(day, today);
  if (n === 0) return "today";
  if (n === 1) return "tomorrow";
  if (n > 1) return `in ${n} days`;
  return n === -1 ? "1 day late" : `${-n} days late`;
}
