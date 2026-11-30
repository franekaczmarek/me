"use client";

import { useState } from "react";
import { formatMoney } from "@/lib/budget/money";
import type { ValuePoint } from "@/lib/budget/types";
import { niceStep, useWidth } from "./TrendChart";

// An investment's value over time against the money put in. Colours validated with the dataviz
// checker (light / dark steps, same pair as the trend chart); "put in" is a step line (it only
// changes on deposits and withdrawals). Identity: legend + labels at the line ends + a table view.
const SERIES = [
  { key: "value", label: "Value", stroke: "stroke-[#2f80d1] dark:stroke-[#3d8fe0]", swatch: "bg-[#2f80d1] dark:bg-[#3d8fe0]" },
  { key: "invested", label: "Put in", stroke: "stroke-[#e8772f]", swatch: "bg-[#e8772f]" },
] as const;

const HEIGHT = 200;
const PAD = { top: 12, right: 56, bottom: 22, left: 48 };
const COMPACT = new Intl.NumberFormat("pl-PL", { notation: "compact", maximumFractionDigits: 1 });
const MONTH = new Intl.DateTimeFormat("en-GB", { month: "short", year: "2-digit" });
const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

const at = (day: string) => new Date(`${day}T12:00:00`);

/** SVG path through the points; `step` holds each value until the next point. */
export function linePath(xs: number[], ys: number[], step = false): string {
  return xs
    .map((x, i) => (i === 0 ? `M${x},${ys[i]}` : step ? `H${x}V${ys[i]}` : `L${x},${ys[i]}`))
    .join("");
}

export function ValueChart({ points, currency, label }: { points: ValuePoint[]; currency: string; label: string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [table, setTable] = useState(false);
  const [hover, setHover] = useState<number | null>(null);

  if (points.length < 2) {
    return <p className="text-sm text-stone-500 dark:text-zinc-400">The chart appears once there is a month of history.</p>;
  }
  const values = points.map((p) => Number(p.value));
  const invested = points.map((p) => Number(p.invested));
  const low = Math.min(0, ...values, ...invested);
  const high = Math.max(...values, ...invested, 1);
  const step = niceStep(high - low);
  const top = Math.ceil(high / step) * step;
  const bottom = Math.floor(low / step) * step;
  const ticks: number[] = [];
  for (let t = bottom; t <= top + step / 2; t += step) ticks.push(t);
  const plotW = width - PAD.left - PAD.right;
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const t0 = at(points[0].date).getTime();
  const span = Math.max(1, at(points[points.length - 1].date).getTime() - t0);
  const xs = points.map((p) => PAD.left + ((at(p.date).getTime() - t0) / span) * plotW);
  const y = (v: number) => PAD.top + (1 - (v - bottom) / (top - bottom || 1)) * plotH;
  const series = { value: values, invested };
  const labelEvery = Math.max(1, Math.ceil(points.length / Math.max(2, Math.floor(plotW / 70))));

  function onMove(e: React.PointerEvent<SVGRectElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    const x = PAD.left + ((e.clientX - box.left) / box.width) * plotW;
    let best = 0;
    xs.forEach((px, i) => {
      if (Math.abs(px - x) < Math.abs(xs[best] - x)) best = i;
    });
    setHover(best);
  }

  const hovered = hover === null ? null : points[hover];
  return (
    <figure aria-label={label} className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <ul aria-label="Legend" className="flex gap-4 text-xs text-stone-600 dark:text-zinc-300">
          {SERIES.map((s) => (
            <li key={s.key} className="flex items-center gap-1.5">
              <span aria-hidden className={`h-0.5 w-4 rounded-full ${s.swatch}`} />
              {s.label}
            </li>
          ))}
        </ul>
        <button
          type="button"
          onClick={() => setTable(!table)}
          className="text-xs font-medium text-stone-500 hover:text-[#e0574a] dark:text-zinc-400"
        >
          {table ? "Chart view" : "Table view"}
        </button>
      </div>
      {table ? (
        <table className="w-full text-sm tabular-nums">
          <thead>
            <tr className="text-left text-xs text-stone-500 dark:text-zinc-400">
              <th className="py-1 font-medium">Date</th>
              <th className="py-1 text-right font-medium">Value</th>
              <th className="py-1 text-right font-medium">Put in</th>
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.date} className="border-t border-stone-100 text-stone-700 dark:border-zinc-800 dark:text-zinc-200">
                <td className="py-1">{DAY.format(at(p.date))}</td>
                <td className="py-1 text-right">{formatMoney(p.value, currency)}</td>
                <td className="py-1 text-right">{formatMoney(p.invested, currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div ref={ref} className="relative">
          <svg width={width} height={HEIGHT} role="img" aria-label={`${label}: value and money put in over time`}>
            {ticks.map((t) => (
              <g key={t}>
                <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} className="stroke-stone-100 dark:stroke-zinc-800" />
                <text x={PAD.left - 6} y={y(t)} dy="0.32em" textAnchor="end" className="fill-stone-400 text-[10px] dark:fill-zinc-500">
                  {COMPACT.format(t)}
                </text>
              </g>
            ))}
            {points.map((p, i) =>
              i % labelEvery === 0 || i === points.length - 1 ? (
                <text key={p.date} x={xs[i]} y={HEIGHT - 6} textAnchor="middle" className="fill-stone-500 text-[10px] dark:fill-zinc-400">
                  {MONTH.format(at(p.date))}
                </text>
              ) : null,
            )}
            {hover !== null && (
              <line x1={xs[hover]} x2={xs[hover]} y1={PAD.top} y2={PAD.top + plotH} className="stroke-stone-300 dark:stroke-zinc-600" />
            )}
            {SERIES.map((s) => {
              const ys = series[s.key].map(y);
              const last = ys.length - 1;
              return (
                <g key={s.key}>
                  <path
                    d={linePath(xs, ys, s.key === "invested")}
                    fill="none"
                    strokeWidth={2}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    className={s.stroke}
                  />
                  <circle cx={xs[last]} cy={ys[last]} r={4} strokeWidth={2} className={`${s.stroke} fill-white dark:fill-zinc-900`} />
                  <text x={xs[last] + 8} y={ys[last]} dy="0.32em" className="fill-stone-600 text-[10px] font-medium dark:fill-zinc-300">
                    {s.label}
                  </text>
                  {hover !== null && (
                    <circle cx={xs[hover]} cy={ys[hover]} r={4} strokeWidth={2} className={`${s.stroke} fill-white dark:fill-zinc-900`} />
                  )}
                </g>
              );
            })}
            <rect
              x={PAD.left}
              y={PAD.top}
              width={plotW}
              height={plotH}
              fill="transparent"
              onPointerMove={onMove}
              onPointerLeave={() => setHover(null)}
            />
          </svg>
          {hovered && hover !== null && (
            <div
              role="tooltip"
              className="pointer-events-none absolute top-0 z-10 rounded-xl bg-stone-800 px-3 py-2 text-xs whitespace-nowrap text-white shadow-lg dark:bg-zinc-700"
              style={{ left: Math.min(Math.max(0, xs[hover] - 80), width - 180) }}
            >
              <p className="font-semibold">{DAY.format(at(hovered.date))}</p>
              <p>Value {formatMoney(hovered.value, currency)}</p>
              <p>Put in {formatMoney(hovered.invested, currency)}</p>
            </div>
          )}
        </div>
      )}
    </figure>
  );
}
