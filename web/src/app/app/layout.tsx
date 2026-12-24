import { AppShell } from "@/components/shell";
import { getWorkspace } from "@/lib/data/provider";
import { getDict } from "@/lib/i18n/server";
import { hasSessionCookie } from "@/lib/supabase/session";

export const dynamic = "force-dynamic";

export default async function Layout({ children }: { children: React.ReactNode }) {
  const [{ t, locale }, ws, signedIn] = await Promise.all([getDict(), getWorkspace(), hasSessionCookie()]);
  return (
    <AppShell t={t} locale={locale} orgName={ws.organization.name} isDemo={ws.organization.isDemo} orgs={ws.memberships ?? []} activeOrg={ws.organization.id} signedIn={signedIn}>
      {children}
    </AppShell>
  );
}
