-- HighMast Phase 4E: GCC multi-division demo workspace ("Gulf Crest Group (demo)").
--
-- A separate tenant, marked is_demo, so every row is isolated by the normal
-- tenant rules and the app shows the DEMO banner inside it. Fictional companies
-- and people only. No salaries, IDs or bank details.
--
-- Safe to re-run: fixed ids and "on conflict do nothing", so a second run adds
-- nothing. It never touches any other tenant.
--
-- Safety: refuses unless the session sets   set app.demo_seed = 'yes';
--
-- Usage (SQL editor):
--   set app.demo_seed = 'yes';
--   \i seed/demo/gcc_group_seed.sql        (or paste this file)
-- Then add demo users in Settings > Users of that workspace (or set
-- app_users.tenant_id to the demo tenant for a test account).
--
-- To remove: delete from public.tenants where id = 'd0000000-0000-4000-8000-0000000000c1';
--   (and the rows below, which all carry that tenant_id).

do $$
begin
  if coalesce(current_setting('app.demo_seed', true), '') <> 'yes' then
    raise exception 'DEMO SEED REFUSED: run "set app.demo_seed = ''yes'';" first';
  end if;
end $$;

insert into public.tenants (id, name, slug, status, is_demo)
values ('d0000000-0000-4000-8000-0000000000c1', 'Gulf Crest Group (demo)', 'gulf-crest-demo', 'active', true)
on conflict (id) do nothing;

insert into public.companies (id, tenant_id, name, legal_name, jurisdiction, trn, currency, is_default)
values ('d0000000-0000-4000-8000-0000000000c2', 'd0000000-0000-4000-8000-0000000000c1', 'Gulf Crest Group', 'Gulf Crest Group LLC (demo)', 'uae_mainland', '100000000000003', 'AED', true)
on conflict (id) do nothing;

insert into public.business_units (id, tenant_id, company_id, code, name) values
  ('d0000000-0000-4000-8000-0000000000b1', 'd0000000-0000-4000-8000-0000000000c1', 'd0000000-0000-4000-8000-0000000000c2', 'TRD', 'Gulf Crest Trading and Supply'),
  ('d0000000-0000-4000-8000-0000000000b2', 'd0000000-0000-4000-8000-0000000000c1', 'd0000000-0000-4000-8000-0000000000c2', 'UNI', 'Gulf Crest Uniforms'),
  ('d0000000-0000-4000-8000-0000000000b3', 'd0000000-0000-4000-8000-0000000000c1', 'd0000000-0000-4000-8000-0000000000c2', 'AMC', 'Gulf Crest Facility Services'),
  ('d0000000-0000-4000-8000-0000000000b4', 'd0000000-0000-4000-8000-0000000000c1', 'd0000000-0000-4000-8000-0000000000c2', 'CON', 'Gulf Crest Consulting')
on conflict (id) do nothing;

insert into public.accounts (id, type, name, country, city, industry, source, tenant_id) values
  ('d0000000-0000-4000-8000-0000000001a1', 'ai_crm_client', 'Dune Line Logistics (demo)', 'United Arab Emirates', 'Dubai', 'Logistics', 'demo', 'd0000000-0000-4000-8000-0000000000c1'),
  ('d0000000-0000-4000-8000-0000000001a2', 'ai_crm_client', 'Najd Hospitality Co (demo)', 'Saudi Arabia', 'Riyadh', 'Hospitality', 'demo', 'd0000000-0000-4000-8000-0000000000c1'),
  ('d0000000-0000-4000-8000-0000000001a3', 'ai_crm_client', 'Pearl Coast Clinics (demo)', 'Qatar', 'Doha', 'Healthcare', 'demo', 'd0000000-0000-4000-8000-0000000000c1'),
  ('d0000000-0000-4000-8000-0000000001a4', 'ai_crm_client', 'Muscat Marine Works (demo)', 'Oman', 'Muscat', 'Marine', 'demo', 'd0000000-0000-4000-8000-0000000000c1'),
  ('d0000000-0000-4000-8000-0000000001a5', 'ai_crm_client', 'Manama Retail Group (demo)', 'Bahrain', 'Manama', 'Retail', 'demo', 'd0000000-0000-4000-8000-0000000000c1')
on conflict (id) do nothing;

insert into public.clients (id, company_name, primary_contact, email, mobile, trn, account_id, tenant_id) values
  ('d0000000-0000-4000-8000-0000000002c1', 'Dune Line Logistics (demo)', 'Layla Haddad', 'layla@example.com', '+971 50 000 0101', '100000000000103', 'd0000000-0000-4000-8000-0000000001a1', 'd0000000-0000-4000-8000-0000000000c1'),
  ('d0000000-0000-4000-8000-0000000002c2', 'Najd Hospitality Co (demo)', 'Faisal Rahman', 'faisal@example.com', '+966 50 000 0102', '', 'd0000000-0000-4000-8000-0000000001a2', 'd0000000-0000-4000-8000-0000000000c1'),
  ('d0000000-0000-4000-8000-0000000002c3', 'Pearl Coast Clinics (demo)', 'Mariam Saleh', 'mariam@example.com', '+974 5000 0103', '', 'd0000000-0000-4000-8000-0000000001a3', 'd0000000-0000-4000-8000-0000000000c1'),
  ('d0000000-0000-4000-8000-0000000002c4', 'Muscat Marine Works (demo)', 'Omar Al Balushi', 'omar@example.com', '+968 9000 0104', '', 'd0000000-0000-4000-8000-0000000001a4', 'd0000000-0000-4000-8000-0000000000c1'),
  ('d0000000-0000-4000-8000-0000000002c5', 'Manama Retail Group (demo)', 'Huda Karim', 'huda@example.com', '+973 3000 0105', '', 'd0000000-0000-4000-8000-0000000001a5', 'd0000000-0000-4000-8000-0000000000c1')
on conflict (id) do nothing;

insert into public.quotations (id, tenant_id, client, client_id, account_id, reference_number, quote_id, status, amount, currency, quotation_currency, date, sent_at, valid_until, division_code, vertical, description) values
  ('d0000000-0000-4000-8000-000000000301', 'd0000000-0000-4000-8000-0000000000c1', 'Dune Line Logistics (demo)', 'd0000000-0000-4000-8000-0000000002c1', 'd0000000-0000-4000-8000-0000000001a1', 'GC-TRD-26001', 'Q-DEMO-1', 'Sent', 18900, 'AED', 'AED', current_date - 12, now() - interval '12 days', current_date + 18, 'TRD', 'Trading and Supply', 'Pallet wrap and strapping, quarterly supply'),
  ('d0000000-0000-4000-8000-000000000302', 'd0000000-0000-4000-8000-0000000000c1', 'Najd Hospitality Co (demo)', 'd0000000-0000-4000-8000-0000000002c2', 'd0000000-0000-4000-8000-0000000001a2', 'GC-UNI-26002', 'Q-DEMO-2', 'Sent', 42525, 'SAR', 'SAR', current_date - 3, now() - interval '3 days', current_date + 27, 'UNI', 'Uniforms', '300 front-of-house uniforms, embroidered'),
  ('d0000000-0000-4000-8000-000000000303', 'd0000000-0000-4000-8000-0000000000c1', 'Pearl Coast Clinics (demo)', 'd0000000-0000-4000-8000-0000000002c3', 'd0000000-0000-4000-8000-0000000001a3', '', 'Q-DEMO-3', 'Draft', 9800, 'QAR', 'QAR', current_date, null, current_date + 30, 'AMC', 'Facility Services', 'Annual HVAC maintenance contract')
on conflict (id) do nothing;

insert into public.invoices (id, tenant_id, client, client_id, account_id, reference_number, date, amount, currency, status, payment_status, payment_terms, document_kind, description) values
  ('d0000000-0000-4000-8000-000000000401', 'd0000000-0000-4000-8000-0000000000c1', 'Dune Line Logistics (demo)', 'd0000000-0000-4000-8000-0000000002c1', 'd0000000-0000-4000-8000-0000000001a1', 'GC-INV-26001', current_date - 50, 12600, 'AED', 'Sent', 'Unpaid', 'Net 30', 'invoice', 'Strapping supply, October'),
  ('d0000000-0000-4000-8000-000000000402', 'd0000000-0000-4000-8000-0000000000c1', 'Muscat Marine Works (demo)', 'd0000000-0000-4000-8000-0000000002c4', 'd0000000-0000-4000-8000-0000000001a4', 'GC-INV-26002', current_date - 10, 3150, 'OMR', 'Sent', 'Unpaid', 'Net 30', 'invoice', 'Consulting, safety audit'),
  ('d0000000-0000-4000-8000-000000000403', 'd0000000-0000-4000-8000-0000000000c1', 'Manama Retail Group (demo)', 'd0000000-0000-4000-8000-0000000002c5', 'd0000000-0000-4000-8000-0000000001a5', 'GC-INV-26003', current_date - 40, 1890, 'BHD', 'Sent', 'Paid', 'Net 30', 'invoice', 'Staff uniforms, store opening')
on conflict (id) do nothing;

insert into public.hr_employees (id, tenant_id, employee_code, full_name, email, job_title, department, employment_status, start_date) values
  ('d0000000-0000-4000-8000-000000000501', 'd0000000-0000-4000-8000-0000000000c1', 'GC-001', 'Sara Nasser (demo)', 'sara.demo@example.com', 'Group Sales Manager', 'Sales', 'active', current_date - 900),
  ('d0000000-0000-4000-8000-000000000502', 'd0000000-0000-4000-8000-0000000000c1', 'GC-002', 'Arjun Menon (demo)', 'arjun.demo@example.com', 'Operations Lead', 'Operations', 'active', current_date - 500),
  ('d0000000-0000-4000-8000-000000000503', 'd0000000-0000-4000-8000-0000000000c1', 'GC-003', 'Noura Khalid (demo)', 'noura.demo@example.com', 'Finance Officer', 'Finance', 'active', current_date - 200)
on conflict (id) do nothing;
