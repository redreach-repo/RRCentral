-- Multi-tenant hardening + gated company signup (20261375090000, 20261375090100).
-- Tenant A = Red Reach (platform), tenant B = demo company from _fixtures.sql,
-- tenant C = a company that signs up, is approved and sets itself up here.
begin;
\ir _fixtures.sql
set client_min_messages = notice;

create or replace function pg_temp.login_as(sub text) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', sub, true);
  perform set_config('request.jwt.claim.aal', 'aal2', true);
end $$;
grant execute on all functions in schema pg_temp to anon, authenticated;

------------------------------------------------------------
-- 1. Platform admin flag
------------------------------------------------------------
select pg_temp.expect(
  (select is_platform_admin from public.tenants where id = 'a0000000-0000-4000-8000-000000000001'),
  'Red Reach is the platform tenant (by id, not by name)');

select pg_temp.login('admin');
select pg_temp.expect(public.rr_is_platform_admin(), 'a Red Reach admin is a platform super-admin');
reset role;
select pg_temp.login('manager');
select pg_temp.expect(not public.rr_is_platform_admin(), 'a Red Reach manager is not a platform super-admin');
reset role;
select pg_temp.login('b_admin');
select pg_temp.expect(not public.rr_is_platform_admin(), 'another company''s admin is not a platform super-admin');
select pg_temp.expect(
  pg_temp.fails($$update public.tenants set is_platform_admin = true where id = 'b0000000-0000-4000-8000-000000000001'$$),
  'a company admin cannot make their workspace the platform');
select pg_temp.expect(
  pg_temp.fails($$update public.tenants set status = 'active', is_demo = false where id = 'b0000000-0000-4000-8000-000000000001'$$),
  'a company admin cannot change their own status or demo flag');
select pg_temp.expect(
  pg_temp.fails($$insert into public.tenants (name, slug) values ('Sneaky', 'sneaky')$$),
  'a company admin cannot create workspaces');
update public.tenants set name = 'Demo Tenant B Renamed' where id = 'b0000000-0000-4000-8000-000000000001';
select pg_temp.expect(
  (select name from public.tenants where id = 'b0000000-0000-4000-8000-000000000001') = 'Demo Tenant B Renamed',
  'a company admin can still rename their own workspace');
reset role;

------------------------------------------------------------
-- 2. Settings per company, default tenant on insert, no cross reads
------------------------------------------------------------
select pg_temp.login('b_admin');
insert into public.app_settings (key, value) values ('companyName', 'Demo Co B LLC')
on conflict (tenant_id, key) do update set value = excluded.value;
insert into public.app_settings (key, value) values ('trn', '100000000000003')
on conflict (tenant_id, key) do update set value = excluded.value;
select pg_temp.expect(
  (select value from public.app_settings where key = 'companyName') = 'Demo Co B LLC',
  'company B saves its own companyName next to Red Reach''s');
select pg_temp.expect(
  (select count(*) from public.app_settings where key = 'companyName') = 1,
  'company B sees exactly one companyName: its own');
select pg_temp.expect(
  not exists (select 1 from public.app_settings where value = '104605407600003'),
  'company B never sees the Red Reach TRN');
select pg_temp.expect(
  pg_temp.fails($$insert into public.app_settings (key, value) values ('fle.enforce.hr', 'false')$$),
  'company B cannot hold platform encryption switches');
insert into public.clients (company_name, email) values ('B Only Client LLC', 'buyer@b-only.test');
select pg_temp.expect(
  (select tenant_id from public.clients where company_name = 'B Only Client LLC') = 'b0000000-0000-4000-8000-000000000001',
  'a row saved without tenant_id lands in the saver''s own company');
insert into public.vendors (company_name) values ('Shared Supplier Name LLC');
reset role;

insert into public.clients (company_name, tenant_id) values ('A Only Client LLC', 'a0000000-0000-4000-8000-000000000001');
insert into public.vendors (company_name, tenant_id) values ('Shared Supplier Name LLC', 'a0000000-0000-4000-8000-000000000001');
select pg_temp.expect(
  (select count(*) from public.vendors where lower(company_name) = 'shared supplier name llc') = 2,
  'two companies can each have a vendor with the same name');

select pg_temp.login('admin');
select pg_temp.expect(
  not exists (select 1 from public.clients where company_name = 'B Only Client LLC'),
  'Red Reach (even the platform admin) cannot read company B''s clients');
select pg_temp.expect(
  (select value from public.app_settings where key = 'companyName') <> 'Demo Co B LLC',
  'Red Reach keeps its own companyName');
with u as (update public.clients set notes = 'x' where company_name = 'B Only Client LLC' returning 1)
select pg_temp.expect((select count(*) from u) = 0, 'Red Reach cannot change company B''s rows');
reset role;

select pg_temp.login('b_admin');
select pg_temp.expect(
  not exists (select 1 from public.clients where company_name = 'A Only Client LLC'),
  'company B cannot read Red Reach''s clients');
select pg_temp.expect(
  pg_temp.fails($$insert into public.clients (company_name, tenant_id) values ('Planted', 'a0000000-0000-4000-8000-000000000001')$$),
  'company B cannot write a row into Red Reach');
reset role;

------------------------------------------------------------
-- 3. Generated PDF paths are per company
------------------------------------------------------------
select pg_temp.login('admin');
select pg_temp.expect(public.rr_generated_pdf_tenant_ok('invoices/RR-01-26003.pdf'), 'Red Reach keeps its existing PDF paths');
select pg_temp.expect(
  not public.rr_generated_pdf_tenant_ok('b0000000-0000-4000-8000-000000000001/invoices/RR-01-26003.pdf'),
  'Red Reach cannot open company B''s PDF folder');
reset role;
select pg_temp.login('b_admin');
select pg_temp.expect(not public.rr_generated_pdf_tenant_ok('invoices/RR-01-26003.pdf'),
  'company B cannot open Red Reach''s PDF with the same invoice number');
select pg_temp.expect(public.rr_generated_pdf_tenant_ok('b0000000-0000-4000-8000-000000000001/invoices/RR-01-26003.pdf'),
  'company B opens its own PDF folder');
select pg_temp.expect(
  (select doc_number from public.rr_generated_pdf_doc('b0000000-0000-4000-8000-000000000001/quotes/Q-0001.pdf')) = 'Q-0001',
  'prefixed paths still name the document');
reset role;

------------------------------------------------------------
-- 4. Register interest -> approve -> provision -> single-use invite
------------------------------------------------------------
-- The tenant-signup Edge Function writes with the service role (here: superuser).
insert into public.tenant_signup_requests (id, company_name, industry, team_size, country, currency, contact_name, work_email, phone, current_tools)
values ('c5000000-0000-4000-8000-000000000001', 'Gulf Pipes Trading LLC', 'trading', '6-20', 'United Arab Emirates', 'AED',
        'Sara Khan', 'sara@gulfpipes.test', '+971500000001', 'Excel and WhatsApp'),
       ('c5000000-0000-4000-8000-000000000002', 'Decline Me LLC', 'other', '1-5', 'Oman', 'OMR',
        'Omar', 'omar@decline.test', '', '');
select pg_temp.expect(
  (select tenant_id from public.tenant_signup_requests where id = 'c5000000-0000-4000-8000-000000000001') = 'a0000000-0000-4000-8000-000000000001',
  'signup requests belong to the platform tenant');

select pg_temp.login('b_admin');
select pg_temp.expect(not exists (select 1 from public.tenant_signup_requests), 'another company never sees signup requests');
select pg_temp.expect(
  pg_temp.fails($$select public.rr_platform_approve_signup('c5000000-0000-4000-8000-000000000001')$$),
  'another company''s admin cannot approve');
select pg_temp.expect(pg_temp.fails($$select * from public.rr_platform_companies()$$),
  'another company''s admin cannot list companies');
reset role;

select pg_temp.login('manager');
select pg_temp.expect(not exists (select 1 from public.tenant_signup_requests), 'a Red Reach manager does not see signup requests');
select pg_temp.expect(
  pg_temp.fails($$insert into public.tenant_signup_requests (company_name, contact_name, work_email) values ('X', 'Y', 'z@z.test')$$),
  'nobody signed in writes signup requests directly');
reset role;

select pg_temp.login('admin');
select pg_temp.expect((select count(*) from public.tenant_signup_requests) = 2, 'the platform admin sees both requests');
select public.rr_platform_set_signup_status('c5000000-0000-4000-8000-000000000002', 'declined', 'Outside our region');
select pg_temp.expect(
  (select status from public.tenant_signup_requests where id = 'c5000000-0000-4000-8000-000000000002') = 'declined',
  'decline keeps the reason');
select pg_temp.expect(
  pg_temp.fails($$select public.rr_platform_approve_signup('c5000000-0000-4000-8000-000000000002')$$),
  'a declined request cannot be approved');

create temp table t_approved as
  select public.rr_platform_approve_signup('c5000000-0000-4000-8000-000000000001', 'trading',
         '{"delivery":false,"marketing":false}') as r;
grant all on t_approved to authenticated;
select pg_temp.expect((select (r->>'token') ~ '^[0-9a-f]{64}$' from t_approved), 'approve returns a 64 character token once');
select pg_temp.expect(
  pg_temp.fails($$select public.rr_platform_approve_signup('c5000000-0000-4000-8000-000000000001')$$),
  'a request is approved only once');
reset role;

select pg_temp.expect(
  exists (select 1 from public.tenants t, t_approved a
          where t.id = (a.r->>'tenant_id')::uuid and t.name = 'Gulf Pipes Trading LLC'
            and not t.is_platform_admin and t.status = 'active' and t.industry_preset = 'trading'),
  'approval creates a new active workspace with the preset');
select pg_temp.expect(
  (select value from public.app_settings s, t_approved a
   where s.tenant_id = (a.r->>'tenant_id')::uuid and s.key = 'companyName') = 'Gulf Pipes Trading LLC',
  'the new workspace starts with its own company name');
select pg_temp.expect(
  (select value from public.app_settings s, t_approved a
   where s.tenant_id = (a.r->>'tenant_id')::uuid and s.key = 'trn') = '',
  'the new workspace starts with a blank TRN, not Red Reach''s');
select pg_temp.expect(
  (select value from public.app_settings s, t_approved a
   where s.tenant_id = (a.r->>'tenant_id')::uuid and s.key = 'moduleFlags') = '{"delivery":false,"marketing":false}',
  'the preset''s module switches are pre-applied');
select pg_temp.expect(
  (select token_hash from public.tenant_invites i, t_approved a where i.id = (a.r->>'invite_id')::uuid)
    = (select public.rr_invite_token_hash(r->>'token') from t_approved),
  'only the SHA-256 of the token is stored');
select pg_temp.expect(
  not exists (select 1 from public.tenant_invites i, t_approved a where i.token_hash = a.r->>'token'),
  'the plain token is never stored');
select pg_temp.expect(
  (select expires_at between now() + interval '6 days 23 hours' and now() + interval '7 days 1 minute'
   from public.tenant_invites i, t_approved a where i.id = (a.r->>'invite_id')::uuid),
  'the invite expires in 7 days');

-- Setup page: peek, consume once, then the link is dead.
select pg_temp.expect(
  (select public.rr_tenant_invite_peek(public.rr_invite_token_hash(r->>'token'))->>'state' from t_approved) = 'ok',
  'the setup link is valid before use');
select pg_temp.expect(
  (public.rr_tenant_invite_peek(public.rr_invite_token_hash('not-the-token'))->>'state') = 'invalid',
  'a made up token is refused');
select pg_temp.expect(
  (select public.rr_tenant_invite_consume(public.rr_invite_token_hash(r->>'token'), 'Sara Khan')->>'email' from t_approved) = 'sara@gulfpipes.test',
  'using the link makes the company''s first admin');
select pg_temp.expect(
  pg_temp.fails($$select public.rr_tenant_invite_consume(public.rr_invite_token_hash(r->>'token'), 'Again') from t_approved$$),
  'the setup link works only once');
select pg_temp.expect(
  (select public.rr_tenant_invite_peek(public.rr_invite_token_hash(r->>'token'))->>'state' from t_approved) = 'used',
  'a used link says so');
select pg_temp.expect(
  exists (select 1 from public.app_users u, t_approved a
          where u.email = 'sara@gulfpipes.test' and u.role = 'admin' and u.active and u.tenant_id = (a.r->>'tenant_id')::uuid),
  'the first admin belongs to the new workspace only');

-- Release puts the link back (login creation failed), then it can be used again.
select public.rr_tenant_invite_release((select (r->>'invite_id')::uuid from t_approved));
select pg_temp.expect(
  (select public.rr_tenant_invite_peek(public.rr_invite_token_hash(r->>'token'))->>'state' from t_approved) = 'ok',
  'a released link works again');
select public.rr_tenant_invite_consume(public.rr_invite_token_hash(r->>'token'), 'Sara Khan') from t_approved;

-- Expired links are refused.
insert into public.tenant_invites (tenant_id, email, token_hash, expires_at)
select (r->>'tenant_id')::uuid, 'late@gulfpipes.test', public.rr_invite_token_hash('expired-token'), now() - interval '1 minute' from t_approved;
select pg_temp.expect(
  (public.rr_tenant_invite_peek(public.rr_invite_token_hash('expired-token'))->>'state') = 'expired',
  'an expired link says so');
select pg_temp.expect(
  pg_temp.fails($$select public.rr_tenant_invite_consume(public.rr_invite_token_hash('expired-token'))$$),
  'an expired link cannot be used');

------------------------------------------------------------
-- 5. The new company works in its own space only
------------------------------------------------------------
insert into auth.users values ('00000000-0000-0000-0000-0000000001c1', 'sara@gulfpipes.test', now()) on conflict (id) do nothing;
select pg_temp.login_as('00000000-0000-0000-0000-0000000001c1');
select pg_temp.expect(
  public.rr_my_tenant_id() = (select (r->>'tenant_id')::uuid from t_approved),
  'the new admin signs in to the new workspace');
select pg_temp.expect(not public.rr_is_platform_admin(), 'the new admin is not a platform admin');
select pg_temp.expect(
  (select value from public.app_settings where key = 'companyName') = 'Gulf Pipes Trading LLC',
  'the new admin reads their own settings');
select pg_temp.expect(
  not exists (select 1 from public.clients where company_name in ('A Only Client LLC', 'B Only Client LLC')),
  'the new admin cannot read Red Reach''s or company B''s clients');
select pg_temp.expect(
  pg_temp.fails($$select 1 from public.tenant_invites$$),
  'invites are never readable directly, even for the own workspace');
update public.app_settings set value = '100200300400003' where key = 'trn';
insert into public.clients (company_name, trn) values ('Gulf Pipes First Client', '100999888777003');
select pg_temp.expect(
  (select count(*) from public.clients) = 1,
  'the new workspace sees exactly its own client');
reset role;

select pg_temp.login('admin');
select pg_temp.expect(
  exists (select 1 from public.rr_platform_companies() where name = 'Gulf Pipes Trading LLC' and user_count = 1 and setup_done),
  'Active Companies shows the new workspace with its user count');
select pg_temp.expect(
  not exists (select 1 from public.clients where company_name = 'Gulf Pipes First Client'),
  'the platform admin still cannot read the new company''s records');
select public.rr_platform_set_tenant_status((select (r->>'tenant_id')::uuid from t_approved), 'suspended');
select pg_temp.expect(
  pg_temp.fails($$select public.rr_platform_set_tenant_status('a0000000-0000-4000-8000-000000000001', 'suspended')$$),
  'the platform workspace cannot be suspended');
reset role;

select pg_temp.login_as('00000000-0000-0000-0000-0000000001c1');
select pg_temp.expect(public.rr_my_tenant_id() is null, 'a suspended workspace''s members have no tenant');
select pg_temp.expect(not exists (select 1 from public.clients), 'a suspended workspace sees no records');
reset role;

------------------------------------------------------------
-- 6. Defaults: nothing still defaults to the Red Reach tenant for signed in inserts
------------------------------------------------------------
select pg_temp.expect(
  not exists (
    select 1 from pg_attribute a
    join pg_class c on c.oid = a.attrelid
    join pg_namespace n on n.oid = c.relnamespace
    join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
    where n.nspname = 'public' and c.relkind = 'r' and a.attname = 'tenant_id'
      and pg_get_expr(d.adbin, d.adrelid) like '%a0000000-0000-4000-8000-000000000001%'
      and not exists (
        select 1 from pg_policies p
        where p.schemaname = 'public' and p.tablename = c.relname
          and p.permissive = 'PERMISSIVE' and p.cmd in ('INSERT', 'ALL')
          and ('anon' = any (p.roles) or 'public' = any (p.roles)))),
  'no table defaults new rows to the Red Reach tenant (new tables: use public.rr_default_tenant_id())');

rollback;
