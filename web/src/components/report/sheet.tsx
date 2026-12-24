import type { ReactNode } from "react";
import { cn } from "@/components/ui";

/** Building blocks shared by all six reports. Server-rendered; the sheet looks the same on screen and on paper. */
export function Section({ title, children, keep }: { title: string; children: ReactNode; keep?: boolean }) {
  return <section className={cn("rep-section", keep && "rep-keep")}><h2 className="rep-h2">{title}</h2>{children}</section>;
}
export const Sub = ({ children }: { children: ReactNode }) => <h3 className="rep-h3">{children}</h3>;
export const Empty = ({ children }: { children: ReactNode }) => <p className="rep-empty">{children}</p>;

export interface Figure { label: string; value: string; delta?: { text: string; tone: "good" | "bad" | "flat" } | null; sub?: string | null }
export function Figures({ items }: { items: Figure[] }) {
  return (
    <dl className="rep-figures">
      {items.map((k) => (
        <div key={k.label} className="rep-figure">
          <dt>{k.label}</dt>
          <dd className="rep-value">{k.value}</dd>
          {k.delta && <dd className={cn("rep-delta", k.delta.tone === "good" && "text-pos", k.delta.tone === "bad" && "text-neg")}>{k.delta.text}</dd>}
          {k.sub && <dd className="rep-delta">{k.sub}</dd>}
        </div>
      ))}
    </dl>
  );
}

export type Cell = ReactNode;
export interface Column { label: string; num?: boolean; wrap?: boolean }
export interface TableRow { key: string; cells: Cell[]; kind?: "total" | "group" | "sub" }
/** Table heads repeat on every printed page and rows are never split. */
export function Grid({ columns, rows, dense }: { columns: Column[]; rows: TableRow[]; dense?: boolean }) {
  return (
    <div tabIndex={0} className={cn("rep-grid overflow-x-auto print:overflow-visible", rows.length <= 8 && "rep-keep")}>
      <table className={cn("rep-table", dense && "rep-dense")}>
        <thead><tr>{columns.map((c, i) => <th key={i} scope="col" className={cn(c.num && "num")}>{c.label}</th>)}</tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className={r.kind}>
              {r.cells.map((c, i) => <td key={i} className={cn(columns[i]?.num && "num", columns[i]?.wrap && "wrap")}>{c}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Ranked bars, one colour: name, bar, value. Widths are shares of the largest absolute value. */
export function Bars({ items }: { items: { key: string; label: string; value: number; text: string; sub?: string }[] }) {
  const max = Math.max(1, ...items.map((i) => Math.abs(i.value)));
  return (
    <ul className="rep-bars">
      {items.map((i) => (
        <li key={i.key}>
          <span className="rep-bar-label">{i.label}</span>
          <span aria-hidden className="rep-bar-track">{i.value !== 0 && <span style={{ width: `${Math.max(0.5, (Math.abs(i.value) / max) * 100)}%` }} />}</span>
          <span className="rep-bar-value">{i.text}{i.sub && <small>{i.sub}</small>}</span>
        </li>
      ))}
    </ul>
  );
}
