// Money in the UI: amounts stay decimal strings ("-54.20"); arithmetic is done in whole cents.

/** "1 234,50", "-54.2", "12" → cents (an integer), or null when it isn't an amount with ≤ 2 decimals. */
export function toCents(text: string): number | null {
  const clean = text.replace(/[\s ]/g, "").replace(",", ".");
  if (!/^[-+]?\d+(\.\d{1,2})?$/.test(clean)) return null;
  const negative = clean.startsWith("-");
  const [whole, fraction = ""] = clean.replace(/^[-+]/, "").split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(cents)) return null;
  return negative ? -cents : cents;
}

/** Cents → the API's decimal string. */
export function fromCents(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

const formatters = new Map<string, Intl.NumberFormat>();

/** "-1234.50" → "−1 234,50 zł" (Polish formatting, the budget's currency). */
export function formatMoney(amount: string, currency = "PLN", { sign = false } = {}): string {
  const key = `${currency}:${sign}`;
  let format = formatters.get(key);
  if (!format) {
    format = new Intl.NumberFormat("pl-PL", { style: "currency", currency, signDisplay: sign ? "exceptZero" : "auto" });
    formatters.set(key, format);
  }
  const cents = toCents(amount) ?? 0;
  return format.format(cents / 100);
}

/** Sum of decimal strings, exact. */
export function sumMoney(amounts: string[]): string {
  return fromCents(amounts.reduce((total, a) => total + (toCents(a) ?? 0), 0));
}
