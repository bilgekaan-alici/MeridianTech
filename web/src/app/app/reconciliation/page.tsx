import { getWorkspace } from "@/lib/data/provider";
import { getDict } from "@/lib/i18n/server";
import { loadMatches, type MatchRow } from "@/lib/data/persisted";
import { emptyHistory, pairKey, reconcile, txReconStatus } from "@/lib/reconciliation/matcher";
import { makeCtx, outstanding } from "@/lib/finance/engine";
import { canWrite, type Currency } from "@/lib/finance/types";
import { fill } from "@/lib/i18n/dictionaries";
import { date, money } from "@/lib/format";
import { Badge, Card, Kpi, PageHeader, Table, Td } from "@/components/ui";
import { DecideButtons, ManualMatchForm, ProposeButton } from "@/components/intel-forms";

export default async function ReconciliationPage() {
  const [{ t, locale }, ws] = await Promise.all([getDict(), getWorkspace()]);
  const writable = canWrite(ws);
  const stored = await loadMatches(ws);
  const h = emptyHistory();
  for (const m of stored) {
    const k = pairKey(m.transactionId, m.invoiceId);
    if (m.status === "rejected" || m.status === "reversed") h.rejectedPairs.add(k);
    if (m.status === "proposed") {
      h.openPairs.add(k);
      h.openAllocByTx.set(m.transactionId, (h.openAllocByTx.get(m.transactionId) ?? 0) + m.amountMinor);
      h.openAllocByInvoice.set(m.invoiceId, (h.openAllocByInvoice.get(m.invoiceId) ?? 0) + m.amountMinor);
    }
  }
  const live = reconcile(ws, h);
  // Real workspaces review stored proposals; the demo shows live proposals read-only.
  const pending: MatchRow[] = ws.organization.isDemo
    ? live.proposals.map((p, i) => ({ id: `demo-${i}`, transactionId: p.transactionId, invoiceId: p.invoiceId, amountMinor: p.amountMinor, currency: p.currency, action: p.action, score: p.score, reasons: p.reasons, group: p.groupKey, status: "proposed", proposedBy: "engine", createdAt: ws.asOf, decidedAt: null, note: null }))
    : stored.filter((m) => m.status === "proposed");
  const decided = stored.filter((m) => m.status !== "proposed").slice(0, 50);

  const txById = new Map(ws.transactions.map((x) => [x.id, x]));
  const invById = new Map(ws.invoices.map((x) => [x.id, x]));
  const party = new Map([...ws.customers, ...ws.suppliers].map((p) => [p.id, p.name]));
  const ctx = makeCtx(ws);
  const mm = (v: number, c: string) => money(v, c as Currency, locale);
  const invLabel = (id: string) => { const i = invById.get(id); return i ? `${i.number} · ${party.get(i.customerId ?? i.supplierId ?? "") ?? "?"}` : id.slice(0, 8); };
  const txLabel = (id: string) => { const x = txById.get(id); return x ? `${date(x.bookedOn, locale)} · ${x.counterparty ?? x.description ?? "—"}` : id.slice(0, 8); };
  const reason = (r: MatchRow["reasons"][number], cur: string) => fill((t.recon.reasons as Record<string, string>)[r.code] ?? r.code,
    Object.fromEntries(Object.entries(r.params ?? {}).map(([k, v]) => [k, k === "open" && typeof v === "number" ? mm(v, cur) : k.endsWith("On") || k === "dueDate" ? date(String(v), locale) : v])));

  const statusCount = { reconciled: 0, partial: 0, unreconciled: 0 };
  for (const x of ws.transactions) statusCount[txReconStatus(x, ws.payments)]++;
  const unmatched = live.unmatched.map((id) => txById.get(id)!).filter(Boolean).sort((a, b) => b.bookedOn.localeCompare(a.bookedOn)).slice(0, 50);
  const openInvoices = ws.invoices.filter((i) => i.status !== "void" && i.status !== "draft").map((i) => ({ i, open: outstanding(ctx, i) })).filter((x) => x.open > 0);
  const overdueNoBank = openInvoices.filter(({ i }) => i.dueDate < ws.asOf && !ws.payments.some((p) => p.invoiceId === i.id && p.transactionId));

  return (
    <>
      <PageHeader title={t.recon.title} intro={t.recon.intro} actions={writable ? <ProposeButton t={t} /> : undefined} />
      {ws.organization.isDemo && <p className="mb-4 rounded border border-line bg-surface-2 px-3 py-2 text-xs text-muted">{t.recon.demo}</p>}
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-5">
        <Kpi label={t.recon.reconciled} value={statusCount.reconciled} sub={`/ ${ws.transactions.length}`} />
        <Kpi label={t.recon.partial} value={statusCount.partial} />
        <Kpi label={t.recon.unreconciled} value={statusCount.unreconciled} />
        <Kpi label={t.recon.proposals} value={pending.length} />
        <Kpi label={t.recon.duplicates} value={live.duplicates.length} tone={live.duplicates.length ? "warn" : undefined} />
      </div>

      <Card title={`${t.recon.proposals} (${pending.length})`}>
        <p className="mb-3 text-xs text-muted">{t.recon.score}: {t.recon.scoreHelp}</p>
        {!pending.length ? <p className="text-sm text-muted">{t.recon.none}</p> : (
          <Table head={[t.recon.txn, t.recon.invoice, t.common.amount, t.recon.score, t.risk.explanation, ""]}>
            {pending.map((m) => {
              const tx = txById.get(m.transactionId);
              return (
                <tr key={m.id} className="align-top">
                  <Td className="whitespace-normal">{txLabel(m.transactionId)}<div className="text-[11px] text-muted">{tx ? mm(tx.amountMinor, tx.currency) : ""}{tx?.description ? ` · ${tx.description}` : ""}</div></Td>
                  <Td className="whitespace-normal">{invLabel(m.invoiceId)}{m.group && <div className="text-[11px] text-gold">{t.recon.group}</div>}</Td>
                  <Td className="tabular">{mm(m.amountMinor, m.currency)}<div className="text-[11px] text-muted">{t.recon.actions[m.action]}</div></Td>
                  <Td>{m.score === null ? "—" : <Badge tone={m.score >= 0.8 ? "low" : m.score >= 0.6 ? "medium" : "high"}>{Math.round(m.score * 100)}</Badge>}</Td>
                  <Td className="whitespace-normal"><ul className="list-disc space-y-0.5 pl-4 text-xs">{m.reasons.map((r, i) => <li key={i}>{reason(r, m.currency)}{r.points ? <span className="text-muted"> (+{r.points})</span> : null}</li>)}</ul></Td>
                  <Td>{writable && !ws.organization.isDemo ? <DecideButtons t={t} id={m.id} confirmText={`${t.recon.approve}: ${invLabel(m.invoiceId)} ← ${mm(m.amountMinor, m.currency)}?`} /> : null}</Td>
                </tr>
              );
            })}
          </Table>
        )}
      </Card>

      {live.duplicates.length > 0 && (
        <Card title={`${t.recon.duplicates} (${live.duplicates.length})`} className="mt-6">
          <ul className="divide-y divide-line text-sm">
            {live.duplicates.map((d, i) => (
              <li key={i} className="py-2">
                <Badge tone="high">{t.recon.dupKinds[d.kind]}</Badge>
                <span className="ml-2 tabular">{mm(d.amountMinor, d.currency)}</span>
                <span className="ml-2 text-muted">{d.transactionIds.map(txLabel).join(" · ")}{d.invoiceId ? ` → ${invLabel(d.invoiceId)}` : ""}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card title={`${t.recon.unmatched} (${live.unmatched.length})`}>
          {!unmatched.length ? <p className="text-sm text-muted">{t.common.noData}</p> : (
            <ul className="divide-y divide-line text-sm">
              {unmatched.map((x) => {
                const kind = x.direction === "inflow" ? "receivable" : "payable";
                const cands = openInvoices.filter(({ i }) => i.kind === kind && i.currency === x.currency).slice(0, 100)
                  .map(({ i, open }) => ({ id: i.id, label: `${i.number} · ${party.get(i.customerId ?? i.supplierId ?? "") ?? "?"} · ${mm(open, i.currency)}`, openMinor: open }));
                const linked = ws.payments.filter((p) => p.transactionId === x.id).reduce((s, p) => s + p.amountMinor, 0);
                return (
                  <li key={x.id} className="flex flex-wrap items-center gap-2 py-2">
                    <span className="flex-1">{txLabel(x.id)}</span>
                    <span className={`tabular ${x.direction === "inflow" ? "text-pos" : "text-neg"}`}>{mm(x.direction === "inflow" ? x.amountMinor : -x.amountMinor, x.currency)}</span>
                    {writable && <ManualMatchForm t={t} transactionId={x.id} remainingMinor={x.amountMinor - linked} invoices={cands} />}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
        <Card title={`${t.recon.overdueOpen} (${overdueNoBank.length})`}>
          {!overdueNoBank.length ? <p className="text-sm text-muted">{t.common.noData}</p> : (
            <ul className="divide-y divide-line text-sm">
              {overdueNoBank.slice(0, 50).map(({ i, open }) => (
                <li key={i.id} className="flex flex-wrap gap-2 py-2">
                  <span className="flex-1">{invLabel(i.id)}</span>
                  <span className="text-xs text-muted">{t.forms.dueDate} {date(i.dueDate, locale)}</span>
                  <span className="tabular">{mm(open, i.currency)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {decided.length > 0 && (
        <Card title={t.recon.history} className="mt-6">
          <Table head={[t.common.status, t.recon.txn, t.recon.invoice, t.common.amount, t.recon.by, t.common.date]}>
            {decided.map((m) => (
              <tr key={m.id}>
                <Td><Badge tone={m.status === "approved" ? "low" : "medium"}>{t.recon.statuses[m.status]}</Badge></Td>
                <Td className="whitespace-normal">{txLabel(m.transactionId)}</Td>
                <Td>{invLabel(m.invoiceId)}</Td>
                <Td className="tabular">{mm(m.amountMinor, m.currency)}</Td>
                <Td>{m.proposedBy === "engine" ? t.recon.engine : t.recon.user}</Td>
                <Td>{m.decidedAt ? date(m.decidedAt.slice(0, 10), locale) : "—"}{m.note ? <div className="text-[11px] text-muted">{m.note}</div> : null}</Td>
              </tr>
            ))}
          </Table>
        </Card>
      )}
    </>
  );
}
