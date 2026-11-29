// Date helpers shared by all apps.

/** The local calendar day of `date` as `YYYY-MM-DD`. */
export function isoDay(date: Date): string {
  const pad = (n: number, width = 2) => String(n).padStart(width, "0");
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
