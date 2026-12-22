// Shared class names of the Budget screens, in the app-wide "soft native" look (components/styles.ts).

import { card as greyCard, panel, primary as solidPrimary, secondary as plainSecondary } from "@/components/styles";

/** White card with a hairline: lists, tables and forms. */
export const card = panel;
/** Grey card: summary tiles and side cards. */
export const tile = greyCard;
export const primary = solidPrimary;
export const secondary = plainSecondary;
export const textButton = "text-xs font-medium text-[#6e6e73] hover:text-[#d9472f] dark:text-zinc-400 dark:hover:text-[#ff8a7a]";
export const input =
  "w-full rounded-[10px] border border-[#e6e6ea] bg-white px-3 py-2 text-sm outline-none focus:border-[#ff6b57] dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100";
export const label = "flex flex-col gap-1 text-xs font-medium text-[#6e6e73] dark:text-zinc-400";
export const errorBox =
  "rounded-xl bg-[#fff6f4] px-4 py-2 text-sm text-[#c2412f] dark:bg-[#3a1d19] dark:text-[#ffb3a8]";
/** Money in (income) / out: text tones, not series colours. */
export const incomeText = "text-[#1f8a66] dark:text-[#5fd3aa]";
