"use client";
import { Bar, BarChart, CartesianGrid, ComposedChart, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Currency } from "@/lib/finance/types";
import { money } from "@/lib/format";

const fmt = (cur: Currency, locale: string) => (v: number) => money(v, cur, locale, true);

const axis = { stroke: "var(--muted)", fontSize: 11, tickLine: false, axisLine: false } as const;
const tip = { contentStyle: { background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 6, fontSize: 12, color: "var(--text)" } };

export function ForecastChart({ data, cur, locale, labels }: { data: { label: string; net: number; balance: number }[]; cur: Currency; locale: string; labels: { net: string; balance: string } }) {
  const f = fmt(cur, locale);
  return (
    <div className="h-72">
      <ResponsiveContainer>
        <ComposedChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="var(--border)" vertical={false} />
          <XAxis dataKey="label" {...axis} />
          <YAxis yAxisId="l" tickFormatter={f} {...axis} width={64} />
          <YAxis yAxisId="r" orientation="right" tickFormatter={f} {...axis} width={64} />
          <Tooltip formatter={(v) => f(Number(v))} {...tip} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <ReferenceLine yAxisId="l" y={0} stroke="var(--muted)" />
          <Bar yAxisId="l" dataKey="net" name={labels.net} fill="var(--chart-3)" radius={[2, 2, 0, 0]} />
          <Line yAxisId="r" dataKey="balance" name={labels.balance} stroke="var(--chart-2)" strokeWidth={2} dot={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

export function FlowChart({ data, cur, locale, labels }: { data: { label: string; inflow: number; outflow: number }[]; cur: Currency; locale: string; labels: { inflow: string; outflow: string } }) {
  const f = fmt(cur, locale);
  return (
    <div className="h-64">
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="var(--border)" vertical={false} />
          <XAxis dataKey="label" {...axis} />
          <YAxis tickFormatter={f} {...axis} width={64} />
          <Tooltip formatter={(v) => f(Number(v))} {...tip} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Bar dataKey="inflow" name={labels.inflow} fill="var(--chart-1)" radius={[2, 2, 0, 0]} />
          <Bar dataKey="outflow" name={labels.outflow} fill="var(--chart-2)" radius={[2, 2, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function ScenarioLines({ series, cur, locale }: { series: { name: string; color: string; points: number[] }[]; cur: Currency; locale: string }) {
  const f = fmt(cur, locale);
  const n = series[0]?.points.length ?? 0;
  const data = Array.from({ length: n }, (_, i) => Object.fromEntries([["label", locale === "tr" ? `${i}. hf` : `W${i}`], ...series.map((s) => [s.name, s.points[i]])]));
  return (
    <div className="h-72">
      <ResponsiveContainer>
        <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="var(--border)" vertical={false} />
          <XAxis dataKey="label" {...axis} />
          <YAxis tickFormatter={f} {...axis} width={64} />
          <Tooltip formatter={(v) => f(Number(v))} {...tip} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <ReferenceLine y={0} stroke="var(--neg)" strokeDasharray="4 4" />
          {series.map((s) => <Line key={s.name} dataKey={s.name} stroke={s.color} strokeWidth={2} dot={false} />)}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Forecast and actual of the same weeks on one axis. The forecast is dashed, so the lines differ by more than colour. */
export function AccuracyChart({ data, cur, locale, labels }: { data: { label: string; predicted: number; actual: number }[]; cur: Currency; locale: string; labels: { predicted: string; actual: string } }) {
  const f = fmt(cur, locale);
  return (
    <div className="h-64">
      <ResponsiveContainer>
        <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="var(--border)" vertical={false} />
          <XAxis dataKey="label" {...axis} minTickGap={16} />
          <YAxis tickFormatter={f} {...axis} width={64} />
          <Tooltip formatter={(v) => f(Number(v))} {...tip} />
          <Legend wrapperStyle={{ fontSize: 12 }} formatter={(v) => <span style={{ color: "var(--text)" }}>{v}</span>} />
          <ReferenceLine y={0} stroke="var(--muted)" />
          <Line dataKey="actual" name={labels.actual} stroke="var(--chart-1)" strokeWidth={2} dot={{ r: 3 }} />
          <Line dataKey="predicted" name={labels.predicted} stroke="var(--chart-2)" strokeWidth={2} strokeDasharray="6 4" dot={{ r: 3 }} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function MonthBars({ data, cur, locale, name }: { data: { label: string; value: number }[]; cur: Currency; locale: string; name: string }) {
  const f = fmt(cur, locale);
  return (
    <div className="h-52">
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="var(--border)" vertical={false} />
          <XAxis dataKey="label" {...axis} />
          <YAxis tickFormatter={f} {...axis} width={64} />
          <Tooltip formatter={(v) => f(Number(v))} {...tip} cursor={{ fill: "var(--surface-2)" }} />
          <Bar dataKey="value" name={name} fill="var(--chart-1)" radius={[4, 4, 0, 0]} maxBarSize={40} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
