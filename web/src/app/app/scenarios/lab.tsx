"use client";
import { useActionState, useMemo, useState } from "react";
import { BASELINE, explainScenario, PRESETS, project, type ScenarioAssumptions } from "@/lib/finance/twin";
import type { Workspace } from "@/lib/finance/types";
import { fill, type Dict } from "@/lib/i18n/dictionaries";
import { money } from "@/lib/format";
import { Card, Table, Td } from "@/components/ui";
import { ScenarioLines } from "@/components/charts";
import { deleteScenario, saveScenario } from "@/lib/actions/intel";
import type { ActionResult } from "@/lib/actions/finance";

type Saved = { id: string; name: string; a: ScenarioAssumptions; updatedAt: string };

function Msg({ t, state }: { t: Dict; state: ActionResult }) {
  if (!state) return null;
  const m = t.forms.msg as Record<string, string>;
  return <p role="status" className={`text-[11px] ${state.ok ? "text-pos" : "text-neg"}`}>{m[state.msg] ?? `${m.error}: ${state.msg}`}</p>;
}

function Slider({ label, value, min, max, step = 1, unit, onChange }: { label: string; value: number; min: number; max: number; step?: number; unit: string; onChange: (v: number) => void }) {
  return (
    <label className="block text-sm">
      <div className="flex justify-between"><span className="text-muted">{label}</span><span className="tabular font-medium">{value > 0 && unit === "%" ? "+" : ""}{value}{unit}</span></div>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="mt-1 w-full accent-[var(--gold)]" />
    </label>
  );
}

export function ScenarioLab({ ws, t, locale, saved, canSave, canDelete }: { ws: Workspace; t: Dict; locale: string; saved: Saved[]; canSave: boolean; canDelete: boolean }) {
  const cur = ws.organization.baseCurrency;
  const m = (v: number) => money(v, cur, locale);
  const wk = (n: number) => t.common.weekN.replace("{n}", String(n));
  const [a, setA] = useState<ScenarioAssumptions>(BASELINE);
  const [compare, setCompare] = useState<string[]>(() => saved.slice(0, 3).map((s) => s.id));
  const [saveState, saveAction, saving] = useActionState(saveScenario, null);
  const [delState, delAction] = useActionState(deleteScenario, null);
  const [name, setName] = useState("");
  const set = <K extends keyof ScenarioAssumptions>(k: K, v: ScenarioAssumptions[K]) => setA((x) => ({ ...x, [k]: v }));


  const base = useMemo(() => project(ws), [ws]);
  const cur_ = useMemo(() => project(ws, a), [ws, a]);
  const drivers = useMemo(() => explainScenario(ws, a), [ws, a]);
  const compared = useMemo(() => saved.filter((s) => compare.includes(s.id)).map((s) => ({ name: s.name, p: project(ws, s.a) })), [ws, saved, compare]);
  const palette = ["var(--chart-3)", "var(--warn)", "var(--pos)", "#8a6fb0"];

  const row = (label: string, p: ReturnType<typeof project>) => (
    <tr key={label}>
      <Td className="font-medium">{label}</Td>
      <Td>{m(p.endingBalance)}</Td>
      <Td className={p.endingBalance - base.endingBalance < 0 ? "text-neg" : "text-pos"}>{m(p.endingBalance - base.endingBalance)}</Td>
      <Td>{m(p.minBalance)} · {wk(p.minBalanceWeek)}</Td>
      <Td>{m(Math.min(0, p.minBalance))}</Td>
      <Td className={p.firstNegativeWeek ? "text-neg" : ""}>{p.firstNegativeWeek ? wk(p.firstNegativeWeek) : t.twin.never}</Td>
    </tr>
  );

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-[340px_minmax(0,1fr)]">
      <Card title={t.common.assumptions} action={<button onClick={() => setA(BASELINE)} className="text-xs text-gold">{t.common.reset}</button>}>
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-xs"><span className="text-muted">{t.ux.startFrom}</span>
            {(["optimistic", "pessimistic"] as const).map((k) => <button key={k} type="button" onClick={() => setA(PRESETS[k])} className="rounded border border-line px-2 py-1 hover:border-gold">{t.twin[k]}</button>)}
          </div>
          <Slider label={t.scen.revenue} value={a.revenueChangePct} min={-50} max={50} unit="%" onChange={(v) => set("revenueChangePct", v)} />
          <Slider label={t.scen.expenses} value={a.expenseChangePct} min={-30} max={50} unit="%" onChange={(v) => set("expenseChangePct", v)} />
          <Slider label={t.scen.custDelay} value={a.customerDelayDays} min={0} max={90} unit={` ${t.common.days}`} onChange={(v) => set("customerDelayDays", v)} />
          <label className="block text-sm">
            <span className="text-muted">{t.scen.appliesTo}</span>
            <select multiple value={a.delayedCustomerIds} onChange={(e) => set("delayedCustomerIds", [...e.target.selectedOptions].map((o) => o.value))}
              className="mt-1 h-24 w-full rounded border border-line bg-surface p-1 text-xs">
              {ws.customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <span className="text-[11px] text-muted">{a.delayedCustomerIds.length ? `${a.delayedCustomerIds.length} ${t.ux.selected}` : t.scen.allCustomers}</span>
          </label>
          <Slider label={t.scen.suppDelay} value={a.supplierDelayDays} min={0} max={60} unit={` ${t.common.days}`} onChange={(v) => set("supplierDelayDays", v)} />
          <Slider label={t.scen.fx} value={a.fxShockPct} min={-20} max={20} unit="%" onChange={(v) => set("fxShockPct", v)} />
          <div className="grid grid-cols-2 gap-2">
            <Slider label={t.scen.hires} value={a.newHires} min={0} max={20} unit="" onChange={(v) => set("newHires", v)} />
            <Slider label={t.scen.hireStart} value={a.hireStartWeek} min={1} max={13} unit="" onChange={(v) => set("hireStartWeek", v)} />
          </div>
          <label className="block text-sm"><span className="text-muted">{t.scen.hireCost} ({cur})</span>
            <input type="number" min={0} step={500} value={a.monthlyCostPerHireMinor / 100} onChange={(e) => set("monthlyCostPerHireMinor", Math.max(0, Math.round(Number(e.target.value) * 100)))} className="mt-1 w-full rounded border border-line bg-surface px-2 py-1 tabular" />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block text-sm"><span className="text-muted">{t.scen.financing} ({cur})</span>
              <input type="number" min={0} step={10000} value={a.financingMinor / 100} onChange={(e) => set("financingMinor", Math.max(0, Math.round(Number(e.target.value) * 100)))} className="mt-1 w-full rounded border border-line bg-surface px-2 py-1 tabular" />
            </label>
            <Slider label={t.scen.financingWeek} value={a.financingWeek} min={1} max={13} unit="" onChange={(v) => set("financingWeek", v)} />
          </div>
          {canSave ? (
            <form action={saveAction} className="space-y-1 border-t border-line pt-3">
              <input type="hidden" name="assumptions" value={JSON.stringify(a)} />
              <div className="flex gap-2">
                <input name="name" value={name} onChange={(e) => setName(e.target.value)} placeholder={t.scen.nameIt} maxLength={80} required className="min-w-0 flex-1 rounded border border-line bg-surface px-2 py-1 text-sm" />
                <button disabled={!name.trim() || saving} className="rounded bg-gold px-3 py-1 text-sm font-medium text-navy disabled:opacity-40">{t.common.save}</button>
              </div>
              <Msg t={t} state={saveState} />
            </form>
          ) : <p className="border-t border-line pt-3 text-[11px] text-muted">{ws.organization.isDemo ? t.intel.scenarioDemo : t.intel.scenarioReadOnly}</p>}
        </div>
      </Card>

      <div className="space-y-6">
        <Card title={t.dash.balance}>
          <ScenarioLines cur={cur} locale={locale} series={[
            { name: t.twin.baseline, color: "var(--chart-1)", points: [base.openingBalance, ...base.weeks.map((w) => w.closingBalance)] },
            { name: t.scen.title, color: "var(--chart-2)", points: [cur_.openingBalance, ...cur_.weeks.map((w) => w.closingBalance)] },
            ...compared.map((c, i) => ({ name: c.name, color: palette[i % palette.length], points: [c.p.openingBalance, ...c.p.weeks.map((w) => w.closingBalance)] })),
          ]} />
        </Card>
        <Card title={t.scen.compare}>
          <Table head={["", t.twin.ending, t.scen.delta, t.twin.minBalance, t.scen.liquidityGap, t.twin.firstNegative]}>
            {row(t.twin.baseline, base)}
            {row(t.scen.title, cur_)}
            {compared.map((c) => row(c.name, c.p))}
          </Table>
        </Card>
        <Card title={t.ux.why}>
          {!drivers.length ? <p className="text-sm text-muted">{t.ux.whyNone}</p> : (
            <>
              <dl className="divide-y divide-line text-sm">
                {drivers.map((d) => <div key={d.driver} className="flex justify-between py-1.5"><dt>{t.ux.drivers[d.driver]}</dt><dd className={`tabular ${d.deltaMinor < 0 ? "text-neg" : "text-pos"}`}>{d.deltaMinor > 0 ? "+" : ""}{m(d.deltaMinor)}</dd></div>)}
                <div className="flex justify-between py-1.5 font-semibold"><dt>{t.scen.delta}</dt><dd className="tabular">{m(cur_.endingBalance - base.endingBalance)}</dd></div>
              </dl>
              {cur_.firstNegativeWeek && <p role="alert" className="mt-3 rounded border border-neg p-2 text-sm">{fill(t.ux.shortage, { w: cur_.firstNegativeWeek, gap: m(-cur_.minBalance), low: cur_.minBalanceWeek })}</p>}
              <p className="mt-2 text-xs text-muted">{t.ux.whyNote}</p>
            </>
          )}
        </Card>
        <Card title={`${t.intel.savedScenarios} (${saved.length})`}>
          {!saved.length ? <p className="text-sm text-muted">{ws.organization.isDemo ? t.intel.scenarioDemo : t.common.noData}</p> : (
            <ul className="divide-y divide-line text-sm">
              {saved.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center gap-3 py-2">
                  <label className="flex items-center gap-2 text-xs">
                    <input type="checkbox" checked={compare.includes(s.id)} onChange={(e) => setCompare((c) => e.target.checked ? [...c, s.id].slice(-4) : c.filter((x) => x !== s.id))} />
                    {t.intel.compareSaved}
                  </label>
                  <span className="flex-1 font-medium">{s.name}</span>
                  <span className="text-[11px] text-muted">{t.intel.updated} {new Date(s.updatedAt).toLocaleDateString(locale === "tr" ? "tr-TR" : "en-GB")}</span>
                  <button onClick={() => { setA(s.a); setName(s.name); }} className="text-xs text-gold hover:underline">{t.intel.load}</button>
                  {canDelete && (
                    <form action={delAction} onSubmit={(e) => { if (!window.confirm(`${t.intel.del}: ${s.name}?`)) e.preventDefault(); }}>
                      <input type="hidden" name="id" value={s.id} />
                      <button className="text-xs text-muted hover:text-neg">{t.intel.del}</button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          )}
          <Msg t={t} state={delState} />
        </Card>
      </div>
    </div>
  );
}
