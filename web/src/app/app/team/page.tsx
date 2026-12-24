import { getDict } from "@/lib/i18n/server";
import { getWorkspace } from "@/lib/data/provider";
import { orgContext } from "@/lib/supabase/org-context";
import { assignableRoles, canManage, canManageTeam, isRole, type Role } from "@/lib/team/roles";
import { date } from "@/lib/format";
import { appUrl, isEmailConfigured } from "@/lib/email/send";
import { Card, PageHeader, Table, Td } from "@/components/ui";
import { InviteForm, LeaveOrgButton, MemberControls, RevokeInviteButton } from "@/components/team-forms";

const MATRIX = [
  ["owner", true, true], ["admin", true, true], ["finance_manager", true, false], ["analyst", false, false], ["viewer", false, false],
] as const;

interface MemberRow { userId: string; role: Role; joined: string; email: string; name: string | null }
interface InviteRow { id: string; email: string; role: Role; expires: string }

export default async function TeamPage() {
  const [{ t, locale }, ws] = await Promise.all([getDict(), getWorkspace()]);
  const o = t.org;
  const live = !ws.organization.isDemo;
  const ctx = live ? await orgContext(false) : null;

  let members: MemberRow[] = [];
  let invites: InviteRow[] = [];
  const me = ctx?.ok ? { id: ctx.userId, role: ctx.role } : null;
  if (ctx?.ok && ctx.org === ws.organization.id) {
    const [m, i] = await Promise.all([
      ctx.sb.from("organization_members").select("user_id, role, created_at, users(email, full_name)").eq("organization_id", ctx.org).order("created_at"),
      canManageTeam(ctx.role)
        ? ctx.sb.from("organization_invitations").select("id, email, role, expires_at").eq("organization_id", ctx.org).is("accepted_at", null).is("revoked_at", null)
            .gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false })
        : Promise.resolve({ data: [], error: null }),
    ]);
    if (m.error || i.error) throw new Error("team_load_failed");
    members = (m.data ?? []).flatMap((r) => {
      const u = r.users as unknown as { email: string; full_name: string | null } | null;
      return isRole(r.role) ? [{ userId: r.user_id as string, role: r.role, joined: (r.created_at as string).slice(0, 10), email: u?.email ?? "—", name: u?.full_name ?? null }] : [];
    });
    invites = (i.data ?? []).flatMap((r) => (isRole(r.role) ? [{ id: r.id as string, email: r.email as string, role: r.role, expires: (r.expires_at as string).slice(0, 10) }] : []));
  }

  return (
    <>
      <PageHeader title={t.nav.team} intro={live ? t.team.intro : o.noMembersDemo} />
      <div className="space-y-6">
        {me && (
          <Card title={`${t.team.members} (${members.length})`}>
            <Table head={[t.team.member, t.team.role, t.team.joined, t.team.actions]}>
              {members.map((m) => (
                <tr key={m.userId}>
                  <Td><span className="font-medium">{m.name ?? m.email}</span>{m.name && <div className="text-xs text-muted">{m.email}</div>}{m.userId === me.id && <span className="ml-1 text-xs text-muted">({t.team.you})</span>}</Td>
                  <Td>{o.roleName[m.role]}</Td>
                  <Td>{date(m.joined, locale)}</Td>
                  <Td>{m.userId !== me.id && canManage(me.role, m.role)
                    ? <MemberControls t={t} userId={m.userId} current={m.role} roles={assignableRoles(me.role, false)} email={m.email} />
                    : null}</Td>
                </tr>
              ))}
            </Table>
            <p className="mt-3 text-xs text-muted">{canManageTeam(me.role) ? t.team.hierarchy : t.team.noManage}</p>
          </Card>
        )}

        {me && canManageTeam(me.role) && (
          <Card title={t.team.invite}>
            <InviteForm t={t} roles={assignableRoles(me.role, true)} canMail={isEmailConfigured() && appUrl() !== null} />
            <h3 className="mb-2 mt-6 text-xs font-medium uppercase tracking-wide text-muted">{t.team.pending}</h3>
            {invites.length ? (
              <Table head={[t.team.inviteEmail, t.team.role, t.team.expires, ""]}>
                {invites.map((i) => (
                  <tr key={i.id}>
                    <Td>{i.email}</Td><Td>{o.roleName[i.role]}</Td><Td>{date(i.expires, locale)}</Td>
                    <Td>{canManage(me.role, i.role) && <RevokeInviteButton t={t} id={i.id} email={i.email} />}</Td>
                  </tr>
                ))}
              </Table>
            ) : <p className="text-sm text-muted">{t.team.noPending}</p>}
          </Card>
        )}

        <Card title={o.roles}>
          <Table head={[o.role, o.scope, o.writeData, o.manageMembers]}>
            {MATRIX.map(([k, w, m]) => (
              <tr key={k}><Td className="font-medium">{o.roleName[k]}</Td><Td>{o.roleDesc[k]}</Td><Td>{w ? "✓" : "—"}</Td><Td>{m ? "✓" : "—"}</Td></tr>
            ))}
          </Table>
        </Card>

        {me && <LeaveOrgButton t={t} />}
      </div>
    </>
  );
}
