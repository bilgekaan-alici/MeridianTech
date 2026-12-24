import { getDict } from "@/lib/i18n/server";
import { fill } from "@/lib/i18n/dictionaries";
import { getWorkspace } from "@/lib/data/provider";
import { loadBilling } from "@/lib/data/billing";
import { billingProvider, PAID_PLANS } from "@/lib/billing/provider";
import { date, dateTime } from "@/lib/format";
import { PLANS, type PlanKey } from "@/lib/plans";
import { Badge, Card, PageHeader, Table, Td } from "@/components/ui";
import { ChoosePlan, ManageSubscription } from "@/components/billing-forms";

const NAMES: Record<PlanKey, string> = { starter: "Starter", growth: "Growth", business: "Business", enterprise: "Enterprise" };

export default async function BillingPage({ searchParams }: { searchParams: Promise<{ checkout?: string }> }) {
  const [{ t, locale }, ws, sp] = await Promise.all([getDict(), getWorkspace(), searchParams]);
  const o = t.org, b = t.bill, mode = billingProvider().mode(), data = await loadBilling(ws);
  const admin = ["owner", "admin"].includes(ws.organization.role ?? "");
  const num = (v: number) => (Number.isFinite(v) ? v.toLocaleString(locale === "tr" ? "tr-TR" : "en-US") : o.unlimited);
  const plans = Object.entries(PLANS) as [PlanKey, (typeof PLANS)[PlanKey]][];
  const canBuy = mode !== "off" && admin && !!data && !data.running;
  const row = (label: string, f: (p: (typeof PLANS)[PlanKey]) => string) => <tr><Td>{label}</Td>{plans.map(([k, p]) => <Td key={k}>{f(p)}</Td>)}</tr>;
  return (
    <>
      <PageHeader title={t.nav.billing} intro={b.intro} />
      {mode === "test" && <p className="mb-4 rounded border border-line bg-surface-2 p-3 text-sm">{b.testMode}</p>}
      {sp.checkout === "done" && !data?.running && <p role="status" className="mb-4 rounded border border-gold p-3 text-sm">{b.waiting}</p>}
      {sp.checkout === "cancelled" && <p role="status" className="mb-4 rounded border border-line p-3 text-sm">{b.cancelled}</p>}
      {data?.status === "past_due" && <p role="alert" className="mb-4 rounded border border-neg p-3 text-sm">{b.pastDue}</p>}

      {data && (
        <div className="mb-6 grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
          <Card title={o.currentPlan}>
            <p className="text-xl font-semibold">{NAMES[data.plan]} <Badge tone={data.status === "past_due" ? "high" : data.status === "canceled" ? "medium" : "low"}>{data.paid ? b.status[data.status] : b.free}</Badge></p>
            {data.cancelAt ? <p className="mt-2 text-sm">{fill(b.endsOn, { d: date(data.cancelAt.slice(0, 10), locale) })}</p>
              : data.running && data.periodEnd && <p className="mt-2 text-sm">{fill(b.renews, { d: date(data.periodEnd.slice(0, 10), locale) })}</p>}
            {!data.paid && <p className="mt-2 text-sm text-muted">{b.freeNote}</p>}
            {data.status === "canceled" && <p className="mt-2 text-sm text-muted">{b.canceledNote}</p>}
            {data.paid && admin && mode !== "off" && <div className="mt-4"><ManageSubscription t={t} /><p className="mt-2 text-xs text-muted">{b.manageNote}</p></div>}
          </Card>
          <Card title={b.usage}>
            <ul className="space-y-3">
              {data.usage.map((u) => {
                const share = u.max === null ? 0 : u.max === 0 ? 1 : Math.min(1, u.used / u.max);
                return (
                  <li key={u.metric} className="text-sm">
                    <div className="flex justify-between"><span>{b.metric[u.metric]}</span><span className="tabular">{num(u.used)} / {u.max === null ? o.unlimited : num(u.max)}</span></div>
                    {u.max !== null && <progress value={share} max={1} aria-label={b.metric[u.metric]} className={`mt-1 h-1.5 w-full ${share >= 1 ? "accent-[var(--neg)]" : "accent-[var(--gold)]"}`} />}
                  </li>
                );
              })}
            </ul>
            <p className="mt-3 text-xs text-muted">{b.usageNote}</p>
          </Card>
        </div>
      )}

      <Card title={b.plans}>
        <Table head={["", ...plans.map(([k]) => NAMES[k])]}>
          {row(o.seats, (p) => num(p.seats))}
          {row(o.txPerMonth, (p) => num(p.transactionsPerMonth))}
          {row(b.metric.documents, (p) => num(p.documentsPerMonth))}
          {row(o.agentRuns, (p) => num(p.agentRunsPerMonth))}
          {row(b.metric.scenarios, (p) => num(p.scenarios))}
          {canBuy && <tr><Td>{""}</Td>{plans.map(([k]) => <Td key={k}>{(PAID_PLANS as readonly string[]).includes(k) ? <ChoosePlan t={t} plan={k} label={NAMES[k]} /> : b.contact}</Td>)}</tr>}
        </Table>
        <p className="mt-3 text-xs text-muted">{b.priceNote} {mode === "off" && b.off}{mode !== "off" && !admin && data && b.adminOnly}</p>
      </Card>

      {data && data.history.length > 0 && (
        <Card title={b.history} className="mt-6">
          <Table head={[t.common.date, b.event, b.plan, t.common.status, b.result]}>
            {data.history.map((h) => <tr key={h.id}><Td className="whitespace-nowrap">{dateTime(h.at, locale)}</Td><Td className="font-mono text-xs">{h.type}</Td><Td>{h.plan ?? "—"}</Td><Td>{h.status ?? "—"}</Td><Td>{b.outcome[h.outcome as keyof typeof b.outcome] ?? h.outcome}</Td></tr>)}
          </Table>
        </Card>
      )}
    </>
  );
}
