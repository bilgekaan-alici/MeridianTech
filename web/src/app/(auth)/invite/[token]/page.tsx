import Link from "next/link";
import { getDict } from "@/lib/i18n/server";
import { fill } from "@/lib/i18n/dictionaries";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { isRole } from "@/lib/team/roles";
import { AcceptInviteForm } from "@/components/team-forms";

export const dynamic = "force-dynamic";

/** Invitation landing page. The token is the only key; nothing is shown without it and a signed-in user. */
export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const [{ t }, { token }] = await Promise.all([getDict(), params]);
  const tm = t.team;
  const box = (body: React.ReactNode) => <><h1 className="display mb-4 text-2xl">{tm.acceptTitle}</h1>{body}</>;
  if (!/^[0-9a-f]{64}$/.test(token)) return box(<p className="text-sm">{tm.states.notFound}</p>);
  if (!isSupabaseConfigured()) return box(<p className="text-sm">{t.auth.notConfigured}</p>);

  const { supabaseServer } = await import("@/lib/supabase/server");
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  const next = encodeURIComponent(`/invite/${token}`);
  if (!user) {
    return box(
      <div className="space-y-4 text-sm">
        <p>{tm.signInFirst}</p>
        <Link href={`/sign-in?next=${next}`} className="block rounded bg-gold px-4 py-2 text-center font-medium text-navy">{tm.signInToAccept}</Link>
        <Link href={`/sign-up?next=${next}`} className="block text-center text-xs text-gold underline">{tm.signUpToAccept}</Link>
      </div>,
    );
  }

  const { data, error } = await sb.rpc("invitation_preview", { p_token: token });
  if (error) throw new Error("invitation_load_failed");
  const inv = (data as { organization_name: string; role: string; email: string; state: string; email_matches: boolean }[] | null)?.[0];
  if (!inv) return box(<p className="text-sm">{tm.states.notFound}</p>);
  if (inv.state !== "open") return box(<p className="text-sm">{tm.states[inv.state as "expired" | "revoked" | "accepted"] ?? tm.states.notFound}</p>);
  const roleName = isRole(inv.role) ? t.org.roleName[inv.role] : inv.role;
  return box(
    <div className="space-y-4 text-sm">
      <p>{fill(tm.acceptIntro, { org: inv.organization_name, role: roleName })}</p>
      {inv.email_matches ? <AcceptInviteForm t={t} token={token} /> : <p className="rounded bg-gold-soft px-3 py-2">{fill(tm.wrongEmail, { email: inv.email })}</p>}
    </div>,
  );
}
