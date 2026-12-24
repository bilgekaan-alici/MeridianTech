-- 023: PDF, scan and photo invoices. They go through the same review and confirmation as e-invoice XML.

alter table public.document_extractions drop constraint if exists document_extractions_format_check;
alter table public.document_extractions add constraint document_extractions_format_check check (format in ('ubl-tr', 'pdf', 'pdf-ocr', 'image-ocr'));
alter table public.imported_files drop constraint if exists imported_files_kind_check;
alter table public.imported_files add constraint imported_files_kind_check check (kind in ('transactions', 'receivable', 'payable', 'pdf', 'ubl', 'image'));

-- A PDF or scan has no ETTN, so the file itself is what must not be pending or confirmed twice.
create unique index document_extractions_open_file_uq on public.document_extractions (imported_file_id)
  where format <> 'ubl-tr' and status in ('needs_review', 'confirmed');

update storage.buckets
   set allowed_mime_types = array['application/xml', 'text/xml', 'application/pdf', 'image/png', 'image/jpeg', 'text/csv',
                                  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel']
 where id = 'financial-documents';
