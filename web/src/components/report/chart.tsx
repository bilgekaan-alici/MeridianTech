"use client";
import { useState } from "react";
import type { Currency } from "@/lib/finance/types";
import { money } from "@/lib/format";

/**
 * Print-safe SVG charts: drawn at a fixed viewBox on the server, so the PDF has
 * the same chart as the screen. Hover and keyboard focus only add a tooltip;
 * every value is also in the table under the chart or in the report itself.
 */
const W = 720, H = 236, L = 62, R = 14, T = 12, B = 26;
const PW = W - L - R, PH = H - T - B;
const COLORS = ["var(--rep-1)", "var(--rep-2)"];

export interface ChartSeries { name: string; values: number[] }
interface Props { type: "columns" | "line"; labels: string[]; titles?: string[]; series: ChartSeries[]; currency: Currency; locale: string; label: string; dataLabel: string }

/** Round tick values covering [min, max] and always including zero. */
export function ticks(min: number, max: number, count = 4): number[] {
  const lo = Math.min(0, min), hi = Math.max(0, max);
  if (lo === hi) return [0];
  const raw = (hi - lo) / count, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
  const out: number[] = [];
  for (let i = Math.floor(lo / step + 1e-9); i <= Math.ceil(hi / step - 1e-9); i++) out.push(i === 0 ? 0 : i * step);
  return out;
}

/** Column with a 4px rounded data end and a square baseline. */
function column(x: number, w: number, y0: number, y1: number) {
  const r = Math.min(4, w / 2, Math.abs(y1 - y0)), s = y1 < y0 ? 1 : -1;
  return `M${x},${y0}V${y1 + s * r}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 + s * r}V${y0}Z`;
}

export function ReportChart({ type, labels, titles, series, currency, locale, label, dataLabel }: Props) {
  const [at, setAt] = useState<number | null>(null);
  const all = series.flatMap((s) => s.values);
  const ys = ticks(Math.min(...all), Math.max(...all));
  const lo = ys[0], hi = ys[ys.length - 1] === lo ? lo + 1 : ys[ys.length - 1];
  const y = (v: number) => T + PH * (1 - (v - lo) / (hi - lo));
  const band = PW / labels.length;
  const x = (i: number) => (type === "columns" ? L + band * (i + 0.5) : labels.length === 1 ? L + PW / 2 : L + (PW * i) / (labels.length - 1));
  const f = (v: number) => money(v, currency, locale);
  const bar = Math.min(24, (band * 0.7 - 2) / series.length);
  const every = Math.ceil(labels.length / 9);
  const hit = type === "columns" ? band : PW / Math.max(1, labels.length - 1);
  return (
    <figure className="rep-chart">
      {series.length > 1 && (
        <figcaption className="mb-2 flex gap-4 text-xs text-muted">
          {series.map((s, i) => <span key={s.name} className="inline-flex items-center gap-1.5"><span aria-hidden className={type === "line" ? "h-0.5 w-4" : "h-2.5 w-2.5 rounded-sm"} style={{ background: COLORS[i] }} />{s.name}</span>)}
        </figcaption>
      )}
      <div tabIndex={0} className="overflow-x-auto print:overflow-visible">
        <div className="relative min-w-[560px] print:min-w-0" onMouseLeave={() => setAt(null)}>
          <svg viewBox={`0 0 ${W} ${H}`} className="block w-full" role="group" aria-label={label}>
            {ys.map((v) => (
              <g key={v}>
                <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke={v === 0 ? "var(--muted)" : "var(--border)"} strokeWidth={1} />
                <text x={L - 8} y={y(v) + 3.5} textAnchor="end" fontSize={10.5} fill="var(--muted)" className="tabular">{money(v, currency, locale, true)}</text>
              </g>
            ))}
            {labels.map((l, i) => (i % every === 0 || (type === "line" && i === labels.length - 1 && i % every > every / 2)) && (
              <text key={i} x={x(i)} y={H - 8} textAnchor={type === "line" && i === 0 ? "start" : type === "line" && i === labels.length - 1 ? "end" : "middle"} fontSize={10.5} fill="var(--muted)">{l}</text>
            ))}
            {type === "columns" && series.map((s, k) => s.values.map((v, i) => v !== 0 && (
              <path key={`${k}-${i}`} d={column(x(i) - (bar * series.length + 2 * (series.length - 1)) / 2 + k * (bar + 2), bar, y(0), y(v))} fill={COLORS[k]} opacity={at === null || at === i ? 1 : 0.55} />
            )))}
            {type === "line" && at !== null && <line x1={x(at)} x2={x(at)} y1={T} y2={T + PH} stroke="var(--muted)" strokeWidth={1} />}
            {type === "line" && series.map((s, k) => {
              const pts = s.values.map((v, i) => `${x(i)},${y(v)}`);
              const last = s.values.length - 1;
              return (
                <g key={s.name}>
                  {series.length === 1 && <path d={`M${x(0)},${y(0)}L${pts.join("L")}L${x(last)},${y(0)}Z`} fill={COLORS[k]} opacity={0.1} />}
                  <path d={`M${pts.join("L")}`} fill="none" stroke={COLORS[k]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                  <circle cx={x(at ?? last)} cy={y(s.values[at ?? last])} r={4} fill={COLORS[k]} stroke="var(--surface)" strokeWidth={2} />
                </g>
              );
            })}
            {labels.map((l, i) => (
              <rect key={i} x={x(i) - hit / 2} y={T} width={hit} height={PH} fill="transparent" tabIndex={0} role="img" className="outline-none"
                aria-label={`${titles?.[i] ?? l}: ${series.map((s) => `${s.name} ${f(s.values[i])}`).join(", ")}`}
                onMouseEnter={() => setAt(i)} onFocus={() => setAt(i)} onBlur={() => setAt(null)} />
            ))}
          </svg>
          {at !== null && (
            <div className="no-print pointer-events-none absolute top-1 z-10 rounded border border-line bg-surface px-2.5 py-1.5 text-xs shadow-sm"
              style={x(at) > W / 2 ? { right: `${100 - ((x(at) - 10) / W) * 100}%` } : { left: `${((x(at) + 10) / W) * 100}%` }}>
              <div className="mb-1 text-muted">{titles?.[at] ?? labels[at]}</div>
              {series.map((s, k) => <div key={s.name} className="flex items-center gap-2 whitespace-nowrap"><span aria-hidden className="h-0.5 w-3" style={{ background: COLORS[k] }} /><span className="tabular font-semibold">{f(s.values[at])}</span><span className="text-muted">{s.name}</span></div>)}
            </div>
          )}
        </div>
      </div>
      <details className="no-print mt-2 text-xs">
        <summary className="cursor-pointer text-muted hover:text-ink">{dataLabel}</summary>
        <table className="tabular mt-2 w-full">
          <thead><tr className="text-left text-muted"><th className="py-1 font-medium" />{series.map((s) => <th key={s.name} className="py-1 text-right font-medium">{s.name}</th>)}</tr></thead>
          <tbody>{labels.map((l, i) => <tr key={i} className="border-t border-line"><td className="py-1">{titles?.[i] ?? l}</td>{series.map((s) => <td key={s.name} className="py-1 text-right">{f(s.values[i])}</td>)}</tr>)}</tbody>
        </table>
      </details>
    </figure>
  );
}
