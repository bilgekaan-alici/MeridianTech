-- 027: one more action that a signed-in person may write to the audit log: ending the other sessions of their account.
-- Only widens the list of allowed actions; changes no data.
alter policy audit_insert on public.audit_logs with check (
  is_org_member(organization_id)
  and actor_id = (select auth.uid())
  and actor_kind = 'user'
  and action = any (array[
    'account.created', 'account.updated', 'data.exported', 'document.upload_rejected', 'document.uploaded', 'file.downloaded',
    'invoice.created', 'invoices.imported', 'organization.tax_id_updated', 'payment.recorded',
    'reconciliation.proposed', 'risk.reviewed', 'risk.scan', 'scenario.created', 'scenario.deleted',
    'scenario.updated', 'transactions.imported', 'user.password_changed', 'user.mfa_enabled', 'user.mfa_disabled', 'user.sessions_revoked'
  ]::text[])
);
