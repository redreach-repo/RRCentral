-- Phase 4F: 196 country profiles, tenant tax settings, sealed compliance
-- providers, the tax snapshot lock, e-invoice fields only the server moves,
-- frozen transmitted invoices and the credit note reason and UUID link.
begin;
\ir _fixtures.sql

select pg_temp.expect((select count(distinct country_code) from public.country_tax_profiles where version = 1) = 196, '196 countries in version 1');
select pg_temp.expect((select standard_rate from public.country_tax_profiles where country_code = 'AE' and version = 1) = 5, 'UAE 5%');
select pg_temp.expect((select einvoicing_standard from public.country_tax_profiles where country_code = 'SA') = 'ZATCA_SA', 'KSA uses ZATCA');
select pg_temp.expect((select count(*) from public.country_tax_profiles_current) = 196, 'current view has one row per country');

-- Providers: sealed only, no secret column readable.
insert into public.tenant_compliance_providers (tenant_id, kind, provider, credentials, key_last4)
values ('a0000000-0000-4000-8000-000000000001', 'asp', 'storecove', 'hmgcm:v1:a:b', 'k9z8');
select pg_temp.expect(pg_temp.fails($q$insert into public.tenant_compliance_providers (tenant_id, kind, provider, credentials) values ('b0000000-0000-4000-8000-000000000001', 'asp', 'pagero', '{"apiKey":"plain"}')$q$),
  'plain credentials are refused by the table');
select pg_temp.expect(pg_temp.fails($q$insert into public.tenant_compliance_providers (tenant_id, kind, provider, credentials) values ('b0000000-0000-4000-8000-000000000001', 'tax', 'storecove', 'hmgcm:v1:a:b')$q$),
  'an ASP cannot be saved as a tax provider');

select pg_temp.login('viewer');
select pg_temp.expect((select count(*) from public.country_tax_profiles) >= 196, 'everyone signed in reads the reference profiles');
select pg_temp.expect(pg_temp.fails($q$update public.country_tax_profiles set standard_rate = 1$q$), 'nobody edits profiles through the API');
reset role;

select pg_temp.login('admin');
select pg_temp.expect((select key_last4 from public.tenant_compliance_providers) = 'k9z8', 'admin sees masked provider metadata');
select pg_temp.expect(pg_temp.fails($q$select credentials from public.tenant_compliance_providers$q$), 'admin cannot read sealed credentials');
select pg_temp.expect(pg_temp.fails($q$insert into public.tenant_compliance_providers (tenant_id, kind, provider, credentials) values ('a0000000-0000-4000-8000-000000000001', 'tax', 'taxjar', 'hmgcm:v1:x:y')$q$),
  'providers are saved only through the server');
reset role;
select pg_temp.login('staff');
select pg_temp.expect((select count(*) from public.tenant_compliance_providers) = 0, 'staff see no provider rows');
select pg_temp.expect(pg_temp.fails($q$insert into public.tenant_tax_settings (home_country, export_note) values ('AE', 'x')$q$), 'staff cannot change tax settings');
reset role;
select pg_temp.login('manager');
insert into public.tenant_tax_settings (home_country, export_note) values ('AE', 'Zero-rated export, our wording');
select pg_temp.expect((select export_note from public.tenant_tax_settings) = 'Zero-rated export, our wording', 'Finance (manager) edits the export footnote');
reset role;
select pg_temp.login('b_admin');
select pg_temp.expect((select count(*) from public.tenant_tax_settings) = 0, 'tenant B does not see tenant A tax settings');
select pg_temp.expect((select count(*) from public.tenant_compliance_providers) = 0, 'tenant B does not see tenant A providers');
reset role;

-- Invoices: an issued one (finalised an hour ago) and a fresh one.
insert into public.invoices (id, tenant_id, client, reference_number, date, amount, currency, status, payment_status, document_kind, finalised_at, tax_country, tax_profile_version, tax_breakdown, einvoice_uuid)
values
  ('f4f00000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'Tax Test Co', 'RR-F4F-0001', current_date, 1050, 'AED', 'Sent', 'Unpaid', 'invoice', now() - interval '1 hour', 'AE', 1, '{"taxTotal":50}', 'uuid-original-1'),
  ('f4f00000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 'Tax Test Co', 'RR-F4F-0002', current_date, 525, 'AED', 'Sent', 'Unpaid', 'invoice', now(), 'AE', 1, '{"taxTotal":25}', null);

select pg_temp.login('admin');
select pg_temp.expect(pg_temp.fails($q$update public.invoices set tax_breakdown = '{"taxTotal":0}' where id = 'f4f00000-0000-4000-8000-000000000001'$q$),
  'the tax snapshot of an issued invoice is locked');
reset role;
insert into public.invoices (id, tenant_id, client, reference_number, date, amount, currency, status, payment_status, document_kind, finalised_at)
values ('f4f00000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 'Old Co', 'RR-F4F-0003', current_date, 105, 'AED', 'Sent', 'Unpaid', 'invoice', now() - interval '1 day');
select pg_temp.login('admin');
update public.invoices set tax_breakdown = '{"taxTotal":5}', tax_country = 'AE', tax_profile_version = 1 where id = 'f4f00000-0000-4000-8000-000000000003';
select pg_temp.expect((select tax_breakdown ->> 'taxTotal' from public.invoices where id = 'f4f00000-0000-4000-8000-000000000003') = '5',
  'an older issued invoice can take its first tax snapshot once');
select pg_temp.expect(pg_temp.fails($q$update public.invoices set tax_breakdown = '{"taxTotal":6}' where id = 'f4f00000-0000-4000-8000-000000000003'$q$),
  'but not a second, different one');
update public.invoices set einvoice_status = 'cleared', einvoice_uuid = 'forged' where id = 'f4f00000-0000-4000-8000-000000000002';
reset role;
select pg_temp.expect((select einvoice_status = 'not_sent' and einvoice_uuid is null from public.invoices where id = 'f4f00000-0000-4000-8000-000000000002'),
  'people cannot set e-invoice status or UUID (only the server)');

-- The server marks the fresh one transmitted: it is frozen at once (no 10-minute grace).
-- (Supabase grants service_role everything; the bare test database does not.)
grant select, update on public.invoices to service_role;
alter role service_role bypassrls;
set local role service_role;
update public.invoices set einvoice_status = 'transmitted', einvoice_uuid = 'uuid-sent-2', einvoice_transmitted_at = now() where id = 'f4f00000-0000-4000-8000-000000000002';
reset role;
select pg_temp.login('admin');
select pg_temp.expect(pg_temp.fails($q$update public.invoices set amount = 1 where id = 'f4f00000-0000-4000-8000-000000000002'$q$),
  'a transmitted invoice cannot change, even inside the grace period');
select pg_temp.expect(pg_temp.fails($q$insert into public.line_items (doc_type, reference, line_no, description, qty, unit_price) values ('Invoice', 'RR-F4F-0002', 9, 'sneaky', 1, 1)$q$),
  'lines of a transmitted invoice cannot change');

-- Credit note: needs a reason code, links the original and its e-invoice UUID.
select pg_temp.expect(pg_temp.fails($q$insert into public.invoices (client, reference_number, date, amount, currency, status, payment_status, document_kind, credits_invoice_id) values ('Tax Test Co', '', current_date, -105, 'AED', 'Sent', 'Credit', 'credit_note', 'f4f00000-0000-4000-8000-000000000001')$q$),
  'a credit note without a reason code is refused');
insert into public.invoices (client, reference_number, date, amount, currency, status, payment_status, document_kind, credits_invoice_id, credit_reason_code)
values ('Tax Test Co', '', current_date, -105, 'AED', 'Sent', 'Credit', 'credit_note', 'f4f00000-0000-4000-8000-000000000001', 'returned_goods');
select pg_temp.expect((select original_invoice_id = 'f4f00000-0000-4000-8000-000000000001' and original_einvoice_uuid = 'uuid-original-1' and reference_number ~ '^CN-'
  from public.invoices where credits_invoice_id = 'f4f00000-0000-4000-8000-000000000001'),
  'credit note carries original_invoice_id, the original e-invoice UUID and its own CN number');
select pg_temp.expect(pg_temp.fails($q$insert into public.invoices (client, reference_number, date, amount, currency, status, payment_status, document_kind, credits_invoice_id, credit_reason_code) values ('Tax Test Co', '', current_date, -1, 'AED', 'Sent', 'Credit', 'credit_note', 'f4f00000-0000-4000-8000-000000000001', 'because')$q$),
  'an unknown reason code is refused');
reset role;

set local role service_role;
update public.invoices set einvoice_status = 'cleared' where id = 'f4f00000-0000-4000-8000-000000000002';
select pg_temp.expect(pg_temp.fails($q$update public.invoices set einvoice_status = 'rejected' where id = 'f4f00000-0000-4000-8000-000000000002'$q$),
  'a cleared e-invoice stays cleared');
reset role;
rollback;
