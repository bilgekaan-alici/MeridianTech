import { getWorkspace } from "@/lib/data/provider";
import { getDict } from "@/lib/i18n/server";
import { PageHeader } from "@/components/ui";
import { BasisNote } from "@/components/setup";
import { readiness } from "@/lib/finance/readiness";
import { ScenarioLab } from "./lab";
import { loadScenarios } from "@/lib/data/persisted";

export default async function ScenariosPage() {
  const [{ t, locale }, ws] = await Promise.all([getDict(), getWorkspace()]);
  const saved = (await loadScenarios(ws)).map((s) => ({ id: s.id, name: s.name, a: s.assumptions, updatedAt: s.updatedAt }));
  const role = ws.organization.role ?? "";
  const canSave = !ws.organization.isDemo && ["owner", "admin", "finance_manager", "analyst"].includes(role);
  const canDelete = !ws.organization.isDemo && ["owner", "admin"].includes(role);
  // The workspace is passed to the client so recalculation is instant; it is
  // already scoped to the current organization by the data provider.
  return (
    <>
      <PageHeader title={t.scen.title} intro={t.twin.intro} />
      <BasisNote r={readiness(ws, { members: 0, addresses: 0 })} t={t} />
      <ScenarioLab ws={ws} t={t} locale={locale} saved={saved} canSave={canSave} canDelete={canDelete} />
    </>
  );
}
