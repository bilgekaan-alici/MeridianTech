-- Indexes for foreign keys used by RLS (organization_id) and by joins/cascades in the app.
-- Audit-style "*_by" user columns are left unindexed on purpose (rarely filtered).
create index if not exists financial_accounts_org on public.financial_accounts (organization_id);
create index if not exists payments_org on public.payments (organization_id);
create index if not exists invoice_items_org on public.invoice_items (organization_id);
create index if not exists forecast_predictions_org on public.forecast_predictions (organization_id);
create index if not exists ai_insights_org_created on public.ai_insights (organization_id, created_at desc);
create index if not exists transactions_account on public.transactions (account_id);
create index if not exists transactions_customer on public.transactions (customer_id) where customer_id is not null;
create index if not exists transactions_supplier on public.transactions (supplier_id) where supplier_id is not null;
create index if not exists invoices_customer on public.invoices (customer_id) where customer_id is not null;
create index if not exists invoices_supplier on public.invoices (supplier_id) where supplier_id is not null;
create index if not exists invoices_imported_file on public.invoices (imported_file_id) where imported_file_id is not null;
create index if not exists recon_transaction on public.reconciliation_matches (transaction_id);
create index if not exists recon_invoice on public.reconciliation_matches (invoice_id);
create index if not exists recon_payment on public.reconciliation_matches (payment_id) where payment_id is not null;
create index if not exists document_extractions_file on public.document_extractions (imported_file_id);
create index if not exists document_extractions_invoice on public.document_extractions (invoice_id) where invoice_id is not null;
create index if not exists risk_events_scan on public.risk_events (scan_id) where scan_id is not null;
