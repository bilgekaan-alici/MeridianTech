"use client";
import { checkCsv, type ImportCheck } from "@/lib/import/diagnose";
import { importErrorText } from "@/lib/evidence-text";
import { fill, type Dict } from "@/lib/i18n/dictionaries";
import { Card } from "@/components/ui";

/** What the import would do with the file and why. The two downloads hold line numbers and reasons, no names or amounts. */
export function ImportReport({ t, check: c, locale }: { t: Dict; check: ImportCheck; locale: string }) {
  const x = t.hard.check, field = (f: string) => (t.imp.fields as Record<string, string>)[f] ?? f;
  function save(body: string, type: string, ext: string) {
    const url = URL.createObjectURL(new Blob([body], { type })), a = Object.assign(document.createElement("a"), { href: url, download: `${x.fileName}.${ext}` });
    a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const csv = () => save(checkCsv(c, [t.imp.row, x.outcome, x.reason, x.assumption], { outcome: (o) => x.outcomes[o], reason: (r) => importErrorText(r, locale), assumption: (a) => x.assumptions[a] }), "text/csv;charset=utf-8", "csv");
  const facts: [string, string][] = [
    [x.type, `${c.file.type.toUpperCase()} · ${x.contents[c.file.content as keyof typeof x.contents]}${c.file.encoding ? ` · ${c.file.encoding}` : ""}${c.file.separator ? ` · ${x.separator} ${c.file.separator === "\t" ? "Tab" : c.file.separator}` : ""}`],
    [x.program, c.program ? fill(x.programSeen[c.program.seenIn], { name: c.program.name }) : x.programNone],
    [x.columns, fill(x.columnsKnown, { n: c.knownColumns.known, of: c.knownColumns.of })],
    [x.amounts, `${x.styles[c.amounts.style]}${c.amounts.ambiguous ? ` · ${fill(x.ambiguous, { n: c.amounts.ambiguous })}` : ""}${c.amounts.unreadable ? ` · ${fill(x.unreadable, { n: c.amounts.unreadable })}` : ""}`],
    ...c.dates.map((d): [string, string] => [field(d.field), `${x.orders[d.order]}${d.kinds.unreadable ? ` · ${fill(x.unreadable, { n: d.kinds.unreadable })}` : ""}`]),
    [t.common.currency, [[c.currency.inColumn, x.cur.column], [c.currency.besideAmount, x.cur.beside], [c.currency.inColumnName, x.cur.name], [c.currency.assumed, x.cur.assumed]].filter(([n]) => n).map(([n, s]) => `${s}: ${n}`).join(" · ") || "—"],
    ...(c.kind === "transactions" ? [] : [[field("taxId"), c.parties.taxIdColumn ? fill(x.taxIds, { n: c.parties.taxIds, bad: c.parties.invalidTaxIds }) : x.taxNone] as [string, string]]),
    [x.repeats, fill(x.repeatsText, { rows: c.equalRows, numbers: c.repeatedNumbers })],
  ];
  return (
    <Card title={x.title}>
      <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1 text-sm">
        {(Object.keys(c.outcomes) as (keyof typeof c.outcomes)[]).filter((o) => c.outcomes[o] || o === "accepted" || o === "rejected").map((o) => <span key={o}><strong className="tabular">{c.outcomes[o]}</strong> {x.outcomes[o]}</span>)}
        <span className="ml-auto flex gap-3">
          <button type="button" onClick={csv} className="text-xs text-gold underline">{x.csv}</button>
          <button type="button" onClick={() => save(JSON.stringify(c, null, 1), "application/json", "json")} className="text-xs text-gold underline">{x.json}</button>
        </span>
      </div>
      <p className="mt-1 text-xs text-muted">{x.private}</p>
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer text-gold">{x.more}</summary>
        <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-[12rem_1fr]">{facts.map(([k, v]) => <div key={k} className="contents"><dt className="text-muted">{k}</dt><dd className="mb-1 sm:mb-0">{v}</dd></div>)}</dl>
        {c.reasons.length > 0 && <><h3 className="mt-4 font-medium">{x.whyNot}</h3><ul className="mt-1 list-disc pl-5">{c.reasons.map((r) => <li key={r.reason}>{importErrorText(r.reason, locale)}: {fill(x.rows, { n: r.rows })}</li>)}</ul></>}
        {c.assumptions.length > 0 && <><h3 className="mt-4 font-medium">{x.filledIn}</h3><ul className="mt-1 list-disc pl-5">{c.assumptions.map((a) => <li key={a.assumption}>{x.assumptions[a.assumption]}: {fill(x.rows, { n: a.rows })}</li>)}</ul></>}
        {c.unknownStatuses.length > 0 && <p className="mt-4">{x.statuses} {c.unknownStatuses.map((s) => `"${s.word}" (${s.rows})`).join(", ")}</p>}
        {c.unusedColumns.length > 0 && <p className="mt-4 text-muted">{x.unused} {c.unusedColumns.map((u) => u.column).join(", ")}</p>}
        {c.quality.score !== null && (<>
          <h3 className="mt-4 font-medium">{x.quality}: <span className="tabular">{c.quality.score}/100</span></h3>
          <p className="text-xs text-muted">{x.qualityHow}</p>
          <table className="mt-2 w-full max-w-lg text-xs"><tbody>{c.quality.measures.map((m) => <tr key={m.key} className="border-t border-line"><td className="py-1">{x.measures[m.key]}</td><td className="tabular text-right">{m.good} / {m.of}</td><td className="tabular text-right text-muted">{fill(x.weight, { n: m.weight })}</td></tr>)}</tbody></table>
        </>)}
      </details>
    </Card>
  );
}
