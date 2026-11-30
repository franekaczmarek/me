"use client";

import { useEffect, useRef, useState } from "react";
import { formatMoney, fromCents, toCents } from "@/lib/budget/money";
import { monthShort, monthTitle } from "@/lib/budget/months";
import type { TrendPoint } from "@/lib/budget/types";

// Colours validated with the dataviz checker (light / dark steps): income blue, spending orange.
const SERIES = [
  { key: "income", label: "Income", fill: "fill-[#2f80d1] dark:fill-[#3d8fe0]", swatch: "bg-[#2f80d1] dark:bg-[#3d8fe0]" },
  { key: "spending", label: "Spending", fill: "fill-[#e8772f]", swatch: "bg-[#e8772f]" },
] as const;

const HEIGHT = 200;
const PAD = { top: 8, right: 4, bottom: 22, left: 44 };
const COMPACT = new Intl.NumberFormat("pl-PL", { notation: "compact", maximumFractionDigits: 1 });

/** A round step for about four gridlines up to `max`. */
export function niceStep(max: number): number {
  if (max <= 0) return 1;
  const raw = max / 4;
  const power = 10 ** Math.floor(Math.log10(raw));
  return ([1, 2, 2.5, 5, 10].find((m) => m * power >= raw) ?? 10) * power;
}

/** A bar with 4 px rounded top corners standing on the baseline. */
function barPath(x: number, y: number, w: number, h: number): string {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

export function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(640);
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(280, Math.round(entry.contentRect.width))));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

// Income and spending per month as paired bars, with a hover/focus tooltip and a table view.
export function TrendChart({ points, currency }: { points: TrendPoint[]; currency: string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const [table, setTable] = useState(false);

  const values = points.map((p) => ({ income: (toCents(p.income) ?? 0) / 100, spending: (toCents(p.spending) ?? 0) / 100 }));
  const step = niceStep(Math.max(0, ...values.flatMap((v) => [v.income, v.spending])));
  const top = Math.max(step, Math.ceil(Math.max(0, ...values.flatMap((v) => [v.income, v.spending])) / step) * step);
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const plotW = width - PAD.left - PAD.right;
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const band = plotW / Math.max(1, points.length);
  const barW = Math.max(3, Math.min(18, (band - 10) / 2));
  const y = (v: number) => PAD.top + plotH - (v / top) * plotH;
  const net = (i: number) => (toCents(points[i].income) ?? 0) - (toCents(points[i].spending) ?? 0);
  const describe = (i: number) =>
    `${monthTitle(points[i].month)}: income ${formatMoney(points[i].income, currency)}, spending ${formatMoney(points[i].spending, currency)}`;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ul aria-label="Legend" className="flex gap-4 text-xs text-stone-600 dark:text-zinc-300">
          {SERIES.map((s) => (
            <li key={s.key} className="flex items-center gap-1.5">
              <span aria-hidden className={`size-2.5 rounded-[3px] ${s.swatch}`} />
              {s.label}
            </li>
          ))}
        </ul>
        <button
          type="button"
          aria-pressed={table}
          onClick={() => setTable((t) => !t)}
          className="text-xs font-medium text-stone-500 hover:text-[#e0574a] dark:text-zinc-400"
        >
          {table ? "Chart" : "Table"}
        </button>
      </div>

      {table ? (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-stone-500 dark:text-zinc-400">
              <th className="py-1 font-medium">Month</th>
              <th className="py-1 text-right font-medium">Income</th>
              <th className="py-1 text-right font-medium">Spending</th>
              <th className="py-1 text-right font-medium">Net</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {points.map((p, i) => (
              <tr key={p.month} className="border-t border-stone-100 text-stone-700 dark:border-zinc-800 dark:text-zinc-200">
                <td className="py-1">{monthTitle(p.month)}</td>
                <td className="py-1 text-right">{formatMoney(p.income, currency)}</td>
                <td className="py-1 text-right">{formatMoney(p.spending, currency)}</td>
                <td className="py-1 text-right">{formatMoney(fromCents(net(i)), currency, { sign: true })}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div ref={ref} className="relative">
          <svg width={width} height={HEIGHT} role="group" aria-label="Income and spending by month" className="block max-w-full overflow-visible">
            {ticks.map((t) => (
              <g key={t}>
                <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} className="stroke-stone-100 dark:stroke-zinc-800" />
                <text x={PAD.left - 6} y={y(t)} dy="0.32em" textAnchor="end" className="fill-stone-400 text-[10px] dark:fill-zinc-500">
                  {COMPACT.format(t)}
                </text>
              </g>
            ))}
            {points.map((p, i) => {
              const x0 = PAD.left + i * band + band / 2 - barW - 1; // 2 px gap between the pair
              return (
                <g key={p.month}>
                  {SERIES.map((s, j) => {
                    const v = values[i][s.key];
                    if (v <= 0) return null;
                    const h = Math.max(1, (v / top) * plotH);
                    return <path key={s.key} d={barPath(x0 + j * (barW + 2), PAD.top + plotH - h, barW, h)} className={`${s.fill} ${active !== null && active !== i ? "opacity-40" : ""}`} />;
                  })}
                  <text x={PAD.left + i * band + band / 2} y={HEIGHT - 6} textAnchor="middle" className="fill-stone-500 text-[10px] dark:fill-zinc-400">
                    {monthShort(p.month)}
                  </text>
                  {/* Hit target: the whole month column, also reachable by keyboard. */}
                  <rect
                    x={PAD.left + i * band}
                    y={PAD.top}
                    width={band}
                    height={plotH}
                    fill="transparent"
                    tabIndex={0}
                    role="img"
                    aria-label={describe(i)}
                    onMouseEnter={() => setActive(i)}
                    onMouseLeave={() => setActive(null)}
                    onFocus={() => setActive(i)}
                    onBlur={() => setActive(null)}
                    className="outline-none"
                  />
                </g>
              );
            })}
            <line x1={PAD.left} x2={width - PAD.right} y1={PAD.top + plotH} y2={PAD.top + plotH} className="stroke-stone-300 dark:stroke-zinc-700" />
          </svg>
          {active !== null && (
            <div
              role="tooltip"
              className="pointer-events-none absolute top-0 z-10 rounded-xl bg-stone-800 px-3 py-2 text-xs whitespace-nowrap text-white shadow-lg dark:bg-zinc-700"
              style={{ left: Math.min(Math.max(0, PAD.left + active * band + band / 2 - 80), width - 170) }}
            >
              <p className="font-semibold">{monthTitle(points[active].month)}</p>
              <p>Income {formatMoney(points[active].income, currency)}</p>
              <p>Spending {formatMoney(points[active].spending, currency)}</p>
              <p className="opacity-80">Net {formatMoney(fromCents(net(active)), currency, { sign: true })}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
