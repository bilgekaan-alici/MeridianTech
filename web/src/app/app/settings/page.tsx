import { getDict } from "@/lib/i18n/server";
import { getWorkspace } from "@/lib/data/provider";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { Card, PageHeader, Table, Td } from "@/components/ui";
import { LocaleSwitch } from "@/components/shell";
import { AccountForm } from "@/components/forms";
import { canWrite } from "@/lib/finance/types";
import { loadOrgTaxId } from "@/lib/data/persisted";
import { OrgTaxIdForm } from "@/components/document-forms";
import { MfaSettings, PasswordForm, SignOutOthersForm } from "@/components/account-forms";
import { DeletionForm, ExportPanel, ProfileForm } from "@/components/data-rights";
import { loadAccount } from "@/lib/data/account";
import { hasSessionCookie } from "@/lib/supabase/session";
import { isEmailConfigured } from "@/lib/email/send";
import { billingProvider } from "@/lib/billing/provider";
import { aiSettings } from "@/lib/data/ai";
import { AiSwitch } from "@/components/ai-settings";
import { fill } from "@/lib/i18n/dictionaries";
import { getMfaStatus } from "@/lib/supabase/mfa-status";

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ reset?: string; recovered?: string }> }) {
  const [{ t, locale }, ws, signedIn, sp] = await Promise.all([getDict(), getWorkspace(), hasSessionCookie(), searchParams]);
  const o = t.org;
  const [ai, taxId, mfa, account] = await Promise.all([aiSettings(ws), loadOrgTaxId(ws), signedIn ? getMfaStatus() : null, signedIn ? loadAccount(ws.organization.isDemo ? null : ws.organization.id) : null]);
  const isAdmin = ["owner", "admin"].includes(ws.organization.role ?? "");
  const integrations: [string, string][] = [
    [o.database, isSupabaseConfigured() ? o.configured : o.notConfigured],
    [o.ml, process.env.ML_SERVICE_URL ? o.configured : o.mlOff],
    [o.llm, ai.configured ? `${o.configured} (${ai.model})` : o.llmOff],
    [o.bank, o.bankOff],
    [o.fx, ws.organization.isDemo ? o.fxDemo : ws.rates.some((r) => !r.isSimulated) ? `${o.fxLive} ${ws.rates.reduce((m, r) => (!r.isSimulated && r.rateDate > m ? r.rateDate : m), "")}` : o.notConfigured],
    [t.mail.integration, isEmailConfigured() ? o.configured : o.notConfigured],
    [o.payment, billingProvider().mode() === "off" ? o.notConfigured : billingProvider().mode() === "test" ? t.bill.testShort : o.configured],
  ];
  return (
    <>
      <PageHeader title={t.nav.settings} />
      {sp.recovered === "1" && mfa && !mfa.enabled && <p role="alert" className="mb-6 rounded bg-gold-soft px-3 py-2 text-sm">{t.recovery.usedNotice}</p>}
      {account && <Card title={t.profile.title} className="mb-6"><ProfileForm t={t} fullName={account.fullName} email={account.email} /></Card>}
      {signedIn && (
        <Card title={t.account.passwordTitle} className="mb-6">
          {sp.reset === "1" && <p role="alert" className="mb-3 rounded bg-gold-soft px-3 py-2 text-sm">{t.account.resetNotice}</p>}
          <p className="mb-3 text-xs text-muted">{t.account.passwordHelp}</p>
          <PasswordForm t={t} askCurrent={!mfa?.resetLink} />
          <SignOutOthersForm t={t} />
        </Card>
      )}
      {signedIn && (
        <Card title={t.mfa.title} className="mb-6">
          <p className="mb-2"><span className={`rounded px-2 py-0.5 text-xs ${mfa?.enabled ? "bg-pos/15 text-pos" : "bg-line text-muted"}`}>{mfa?.enabled ? t.mfa.on : t.mfa.off}</span></p>
          <p className="mb-3 max-w-2xl text-xs text-muted">{t.mfa.help}</p>
          <MfaSettings t={t} enabled={!!mfa?.enabled} codesLeft={mfa?.codesLeft ?? 0} />
        </Card>
      )}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card title={o.organization}>
          <Table head={["", ""]}>
            <tr><Td>{t.common.name}</Td><Td>{ws.organization.name}</Td></tr>
            <tr><Td>{o.baseCurrency}</Td><Td>{ws.organization.baseCurrency}</Td></tr>
            <tr><Td>{o.workspaceType}</Td><Td>{ws.organization.isDemo ? o.demoWs : o.liveWs}</Td></tr>
            <tr><Td>{t.common.language}</Td><Td><LocaleSwitch locale={locale} /></Td></tr>
          </Table>
        </Card>
        <Card title={o.integrations}>
          <Table head={["", ""]}>{integrations.map(([k, v]) => <tr key={k}><Td>{k}</Td><Td className="text-muted">{v}</Td></tr>)}</Table>
        </Card>
      </div>
      {!ws.organization.isDemo && (
        <Card title={t.docs.taxIdTitle} className="mt-6">
          <p className="mb-3 text-xs text-muted">{t.docs.taxIdHelp}</p>
          {isAdmin ? <OrgTaxIdForm t={t} value={taxId} /> : <p className="text-sm">{taxId ?? "—"}</p>}
        </Card>
      )}
      {!ws.organization.isDemo && (
        <Card title={t.forms.accounts} className="mt-6">
          <p className="mb-4 text-xs text-muted">{t.forms.accountsHelp}</p>
          {canWrite(ws) ? (
            <div className="space-y-4">
              {ws.accounts.map((a) => <AccountForm key={a.id} t={t} base={ws.organization.baseCurrency} account={a} />)}
              <div className="border-t border-line pt-4"><AccountForm t={t} base={ws.organization.baseCurrency} /></div>
            </div>
          ) : <p className="text-xs text-muted">{t.forms.readOnly}</p>}
        </Card>
      )}
      {!ws.organization.isDemo && (
        <Card title={t.ai.title} className="mt-6">
          <p className="mb-2"><span className={`rounded px-2 py-0.5 text-xs ${ai.enabled ? "bg-pos/15 text-pos" : "bg-line text-muted"}`}>{ai.enabled ? t.mfa.on : t.mfa.off}</span></p>
          <p className="mb-3 max-w-3xl text-xs text-muted">{ai.provider === "ollama" ? t.ai.consentLocal : t.ai.consent}</p>
          {!ai.configured && <p className="mb-3 text-xs text-warn">{t.ai.notConfigured}</p>}
          <p className="mb-3 text-sm">{fill(t.ai.usage, { calls: ai.calls, limit: ai.limit ?? "∞", tokens: ai.tokens.toLocaleString(locale === "tr" ? "tr-TR" : "en-US"), cost: (ai.costMicroUsd / 1e6).toFixed(2) })}</p>
          {isAdmin ? <AiSwitch t={t} enabled={ai.enabled} /> : <p className="text-xs text-muted">{t.ai.adminOnly}</p>}
        </Card>
      )}
      {account && !ws.organization.isDemo && (
        <Card title={t.data.title} className="mt-6">
          <p className="mb-4 text-xs text-muted">{t.data.intro}</p>
          <ExportPanel t={t} admin={isAdmin} />
        </Card>
      )}
      {account && !ws.organization.isDemo && (
        <Card title={t.data.deleteTitle} className="mt-6">
          <p className="mb-4 max-w-3xl text-xs text-muted">{t.data.deleteHelp}</p>
          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
            {ws.organization.role === "owner" && <DeletionForm t={t} kind="organization" confirmText={ws.organization.name} open={account.orgRequest} />}
            <DeletionForm t={t} kind="account" confirmText={account.email} open={account.accountRequest} />
          </div>
        </Card>
      )}
    </>
  );
}
