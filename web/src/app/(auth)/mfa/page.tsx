import { redirect } from "next/navigation";
import { getDict } from "@/lib/i18n/server";
import { getMfaStatus } from "@/lib/supabase/mfa-status";
import { safeAfterMfa } from "@/lib/account/mfa";
import { safeNext } from "@/lib/security/next-path";
import { MfaLoginForm, SignOutButton } from "@/components/account-forms";

/** Second sign-in step for users with two-step verification. */
export default async function MfaPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const [{ t }, sp, status] = await Promise.all([getDict(), searchParams, getMfaStatus()]);
  const next = safeAfterMfa(sp.next);
  if (!status) redirect(safeNext(next) ? `/sign-in?next=${encodeURIComponent(next)}` : "/sign-in");
  if (!status.owed) redirect(next);
  return (
    <>
      <h1 className="display mb-2 text-2xl">{t.mfa.loginTitle}</h1>
      <p className="mb-5 text-xs text-muted">{t.mfa.loginHelp}</p>
      <MfaLoginForm t={t} next={next} />
      <p className="mt-6 text-xs text-muted">{t.recovery.lost}</p>
      <div className="mt-3"><SignOutButton t={t} /></div>
    </>
  );
}
