// Years of the year plan.

/** The year to plan by default: next year in December, else this one. */
export function defaultPlanYear(today: string): number {
  const year = Number(today.slice(0, 4));
  return today.slice(5, 7) === "12" ? year + 1 : year;
}

const NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Feb" for 2. */
export const monthName = (month: number) => NAMES[month - 1];

/** "Jan–Jun", "Mar", "the whole year". */
export function monthRange(from: number, to: number): string {
  if (from === 1 && to === 12) return "the whole year";
  return from === to ? monthName(from) : `${monthName(from)}–${monthName(to)}`;
}
