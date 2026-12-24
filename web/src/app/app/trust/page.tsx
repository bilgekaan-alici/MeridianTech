import type { ReactNode } from "react";
import { ButtonLink, Card, PageHeader, Table, Td } from "@/components/ui";
import { llmConfig } from "@/lib/ai/provider";
import { billingProvider } from "@/lib/billing/provider";
import { isEmailConfigured } from "@/lib/email/send";
import { getDict } from "@/lib/i18n/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";

/** What happens to data, how figures are made, and what is not claimed. States come from the running configuration, not from text. */
export default async function TrustPage() {
  const { t } = await getDict();
  const l = t.ready.trust, ai = llmConfig();
  const list = (items: ReactNode[]) => <ul className="list-disc space-y-1.5 pl-5 text-sm">{items.map((x, i) => <li key={i}>{x}</li>)}</ul>;
  const on: Record<string, boolean> = { supabase: isSupabaseConfigured(), tcmb: isSupabaseConfigured(), markets: true, ai: !!ai, mail: isEmailConfigured(), pay: billingProvider().mode() !== "off" };
  return (
    <>
      <PageHeader title={l.title} intro={l.intro} />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card title={l.kindsTitle}><dl className="space-y-3 text-sm">{l.kinds.map(([k, v]) => <div key={k}><dt className="font-medium">{k}</dt><dd className="text-muted">{v}</dd></div>)}</dl></Card>
        <Card title={l.fcTitle}>{list(l.fc)}</Card>
        <Card title={l.scoreTitle}><p className="text-sm">{l.score}</p></Card>
        <Card title={l.aiTitle}>{list([...l.aiDoes, ...l.aiDoesNot])}<p className="mt-3 text-sm text-muted">{l.aiState[ai?.provider ?? "none"]}</p></Card>
        <Card title={l.whoTitle} className="xl:col-span-2">
          <Table head={l.who}>{Object.entries(l.services).map(([k, [name, what]]) => <tr key={k}><Td className="whitespace-normal">{name}</Td><Td className="whitespace-normal">{what}</Td><Td>{on[k] ? l.on : <span className="text-muted">{l.off}</span>}</Td></tr>)}</Table>
        </Card>
        <Card title={l.storeTitle} className="xl:col-span-2"><Table head={l.storeHead}>{l.store.map(([k, v]) => <tr key={k}><Td className="whitespace-normal font-medium">{k}</Td><Td className="whitespace-normal">{v}</Td></tr>)}</Table></Card>
        <Card title={l.accessTitle}>{list(l.access)}<div className="mt-4"><ButtonLink href="/app/team" variant="ghost">{l.team}</ButtonLink></div></Card>
        <Card title={l.rightsTitle}>{list(l.rights)}<div className="mt-4"><ButtonLink href="/app/settings" variant="ghost">{l.settings}</ButtonLink></div></Card>
        <Card title={l.limitsTitle} className="xl:col-span-2">{list(l.limits)}</Card>
      </div>
    </>
  );
}
