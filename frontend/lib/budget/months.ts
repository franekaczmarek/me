// Months as "YYYY-MM".

export function monthOf(day: string): string {
  return day.slice(0, 7);
}

export function shiftMonth(month: string, by: number): string {
  const [year, m] = month.split("-").map(Number);
  const index = year * 12 + (m - 1) + by;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

const LONG = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric" });
const SHORT = new Intl.DateTimeFormat("en-GB", { month: "short" });

/** "March 2026". */
export const monthTitle = (month: string) => LONG.format(new Date(`${month}-15T12:00:00`));
/** "Mar". */
export const monthShort = (month: string) => SHORT.format(new Date(`${month}-15T12:00:00`));
