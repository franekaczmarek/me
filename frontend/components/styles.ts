// Shared class names of the "Soft native" look (white page, grey cards, grouped lists, solid coral buttons).

/** Grey summary card (no border, no shadow). */
export const card = "rounded-2xl bg-[#f4f4f6] dark:bg-zinc-900";
/** White card with a hairline: forms and editors in the side column. */
export const panel = "rounded-2xl border border-[#e6e6ea] bg-white dark:border-zinc-800 dark:bg-zinc-900";
/** A grouped list: rounded box, rows split by hairlines. */
export const list =
  "overflow-hidden rounded-[14px] border border-[#ececf0] bg-white divide-y divide-[#f0f0f3] dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-900";

export const primary =
  "inline-flex h-9 items-center justify-center gap-1.5 rounded-[10px] bg-[#ff6b57] px-3.5 text-[13px] font-semibold text-white hover:bg-[#f25a46] disabled:opacity-40 disabled:hover:bg-[#ff6b57]";
export const secondary =
  "inline-flex h-9 items-center justify-center gap-1.5 rounded-[10px] border border-[#e6e6ea] bg-white px-3.5 text-[13px] font-medium text-stone-800 hover:bg-[#f7f7f9] disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800";

export const pageHeader = "flex flex-wrap items-end gap-x-4 gap-y-3";
export const pageEyebrow = "text-[13px] font-medium text-[#6e6e73] dark:text-zinc-400";
export const pageTitle = "text-[30px] leading-tight font-bold tracking-[-0.02em] text-stone-900 md:text-[34px] dark:text-zinc-50";
export const sectionTitle = "text-[15px] font-semibold text-stone-900 dark:text-zinc-100";
/** Small grey text (meets 4.5:1 on white and on the grey cards). */
export const meta = "text-xs text-[#6e6e73] dark:text-zinc-400";
