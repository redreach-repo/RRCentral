-- Signed-out website enquiries always belong to Red Reach
-- (20261375090300_website_inquiry_anon_tenant_guard.sql).
-- Normal form posts still work; anon cannot pick another company, NULL, or a
-- client; anon still cannot read, change or delete; signed-in tenant
-- isolation and server inserts are unchanged; the guard fires before the
-- client stamp trigger.
begin;
\ir _fixtures.sql

-- Since 20261375090500 signed-out visitors cannot insert at all (the form goes
-- through lead-intake). The guard stays as defence in depth, so this test
-- puts the old anon INSERT grant and policy back inside its own rolled-back
-- transaction and checks the guard still refuses forged rows.
grant insert on public.website_inquiries to anon;
alter policy "Public submit inquiry" on public.website_inquiries to anon, authenticated;
alter table public.website_inquiries alter column tenant_id set default 'a0000000-0000-4000-8000-000000000001';

-- The error text a statement raises ('' when it succeeds).
create or replace function pg_temp.err(stmt text) returns text language plpgsql as $$
begin
  execute stmt;
  return '';
exception when others then
  return sqlerrm;
end $$;
grant execute on all functions in schema pg_temp to anon, authenticated;

insert into public.clients (id, company_name, tenant_id) values
  ('c9100000-0000-4000-8000-0000000000a1', 'Anon Guard Trading LLC', 'a0000000-0000-4000-8000-000000000001'),
  ('c9100000-0000-4000-8000-0000000000b1', 'Anon Guard Tenant B Client', 'b0000000-0000-4000-8000-000000000001');

------------------------------------------------------------
-- 1. Anonymous visitor
------------------------------------------------------------
set role anon;

-- The payload the website form sends (app/src/lib/websiteLeads.ts buildWebsiteInquiry).
select pg_temp.expect(
  pg_temp.err($q$insert into public.website_inquiries (id, name, email, phone, vertical, message, status, crm_id, created_at)
    values ('c9200000-0000-4000-8000-000000000001', 'Visitor', 'visitor@example.com', '+971500000000', 'Tech', 'Hello', 'new', '', now())$q$) = '',
  'anon: the normal website form post is accepted');

select pg_temp.expect(
  pg_temp.err($q$insert into public.website_inquiries (id, name, email, message, company)
    values ('c9200000-0000-4000-8000-000000000002', 'Buyer', 'buyer@example.com', 'Quote please', 'Anon Guard Trading LLC')$q$) = '',
  'anon: a form post naming a company is accepted');

select pg_temp.expect(
  pg_temp.err($q$insert into public.website_inquiries (id, name, email, message, tenant_id)
    values ('c9200000-0000-4000-8000-000000000003', 'Explicit', 'explicit@example.com', 'hi', 'a0000000-0000-4000-8000-000000000001')$q$) = '',
  'anon: sending the Red Reach tenant explicitly is accepted');

select pg_temp.expect(
  pg_temp.err($q$insert into public.website_inquiries (id, name, email, message, tenant_id)
    values ('c9200000-0000-4000-8000-0000000000f1', 'Forger', 'forger@example.com', 'hi', 'b0000000-0000-4000-8000-000000000001')$q$)
    = 'Website enquiries cannot choose a company',
  'anon: another company''s tenant_id is refused');

select pg_temp.expect(
  pg_temp.err($q$insert into public.website_inquiries (id, name, email, message, tenant_id)
    values ('c9200000-0000-4000-8000-0000000000f2', 'Forger', 'forger@example.com', 'hi', null)$q$)
    = 'Website enquiries cannot choose a company',
  'anon: an explicit NULL tenant_id is refused');

select pg_temp.expect(
  pg_temp.err($q$insert into public.website_inquiries (id, name, email, message, tenant_id)
    values ('c9200000-0000-4000-8000-0000000000f3', 'Forger', 'forger@example.com', 'hi', gen_random_uuid())$q$)
    = 'Website enquiries cannot choose a company',
  'anon: a random tenant_id is refused');

-- The guard answers before rr_client_link_stamp, so the same error comes back
-- whether the client id exists, belongs to tenant B or does not exist at all.
select pg_temp.expect(
  pg_temp.err($q$insert into public.website_inquiries (id, name, email, message, tenant_id, client_id)
    values ('c9200000-0000-4000-8000-0000000000f4', 'Forger', 'forger@example.com', 'hi',
            'b0000000-0000-4000-8000-000000000001', 'c9100000-0000-4000-8000-0000000000b1')$q$)
    = 'Website enquiries cannot choose a company',
  'anon: tenant B plus a real tenant B client gets the guard error, not a client lookup');
select pg_temp.expect(
  pg_temp.err($q$insert into public.website_inquiries (id, name, email, message, tenant_id, client_id)
    values ('c9200000-0000-4000-8000-0000000000f5', 'Forger', 'forger@example.com', 'hi',
            'b0000000-0000-4000-8000-000000000001', gen_random_uuid())$q$)
    = 'Website enquiries cannot choose a company',
  'anon: tenant B plus a made-up client id gets the same error (no existence probe)');

select pg_temp.expect(
  pg_temp.err($q$insert into public.website_inquiries (id, name, email, message, client_id)
    values ('c9200000-0000-4000-8000-0000000000f6', 'Forger', 'forger@example.com', 'hi', 'c9100000-0000-4000-8000-0000000000a1')$q$)
    = 'Website enquiries cannot choose a client',
  'anon: a client_id, even a Red Reach one, is refused');
select pg_temp.expect(
  pg_temp.err($q$insert into public.website_inquiries (id, name, email, message, client_id)
    values ('c9200000-0000-4000-8000-0000000000f7', 'Forger', 'forger@example.com', 'hi', 'c9100000-0000-4000-8000-0000000000b1')$q$)
    = 'Website enquiries cannot choose a client',
  'anon: a tenant B client_id with the default tenant is refused');

-- Still no read, change or delete.
select pg_temp.expect(pg_temp.fails('select 1 from public.website_inquiries'), 'anon still cannot read enquiries');
select pg_temp.expect(
  pg_temp.fails($q$update public.website_inquiries set tenant_id = 'b0000000-0000-4000-8000-000000000001' where id = 'c9200000-0000-4000-8000-000000000001'$q$),
  'anon still cannot update an enquiry (including moving it to another company)');
select pg_temp.expect(
  pg_temp.fails($q$delete from public.website_inquiries where id = 'c9200000-0000-4000-8000-000000000001'$q$),
  'anon still cannot delete an enquiry');
select pg_temp.expect(
  pg_temp.fails($q$insert into public.website_inquiries (name, email, message) values ('X', 'x@example.com', 'hi') returning tenant_id$q$),
  'anon cannot read back a row through INSERT ... RETURNING');
reset role;

------------------------------------------------------------
-- 2. What was stored (as the database owner)
------------------------------------------------------------
select pg_temp.expect(
  (select count(*) from public.website_inquiries where id::text like 'c9200000-%') = 3,
  'only the three accepted anon enquiries were stored');
select pg_temp.expect(
  (select bool_and(tenant_id = 'a0000000-0000-4000-8000-000000000001') from public.website_inquiries where id::text like 'c9200000-%'),
  'every accepted anon enquiry is stored under Red Reach');
select pg_temp.expect(
  not exists (select 1 from public.website_inquiries where id::text like 'c9200000-%' and tenant_id is distinct from 'a0000000-0000-4000-8000-000000000001'),
  'no anon enquiry is stored under another company or NULL');
select pg_temp.expect(
  (select client_id from public.website_inquiries where id = 'c9200000-0000-4000-8000-000000000002') = 'c9100000-0000-4000-8000-0000000000a1',
  'rr_client_link_stamp still links an anon enquiry to the matching Red Reach client');
select pg_temp.expect(
  (select client_id from public.website_inquiries where id = 'c9200000-0000-4000-8000-000000000001') is null,
  'an anon enquiry with no matching client stays unlinked');

------------------------------------------------------------
-- 3. Signed-in users and server jobs: unchanged
------------------------------------------------------------
select pg_temp.login('admin');
select pg_temp.expect(
  (select count(*) from public.website_inquiries where id::text like 'c9200000-%') = 3,
  'Red Reach admin sees the anon enquiries');
reset role;

select pg_temp.login('b_admin');
select pg_temp.expect(
  (select count(*) from public.website_inquiries where id::text like 'c9200000-%') = 0,
  'tenant B admin sees none of Red Reach''s enquiries');
select pg_temp.expect(
  pg_temp.err($q$insert into public.website_inquiries (id, name, email, message, tenant_id)
    values ('c9300000-0000-4000-8000-0000000000b1', 'B lead', 'lead@b.test', 'hi', 'b0000000-0000-4000-8000-000000000001')$q$) = '',
  'tenant B admin can still add an enquiry to their own company');
select pg_temp.expect(
  pg_temp.fails($q$insert into public.website_inquiries (id, name, email, message, tenant_id)
    values ('c9300000-0000-4000-8000-0000000000b2', 'B lead', 'lead@b.test', 'hi', 'a0000000-0000-4000-8000-000000000001')$q$),
  'tenant B admin still cannot add an enquiry to Red Reach (tenant isolation)');
select pg_temp.fails($q$update public.website_inquiries set status = 'converted' where id = 'c9200000-0000-4000-8000-000000000001'$q$);
reset role;
select pg_temp.expect(
  (select status from public.website_inquiries where id = 'c9200000-0000-4000-8000-000000000001') = 'new',
  'the Red Reach enquiry is unchanged after tenant B tried to update it');

-- Server jobs (lead-intake, teetribe-order-sync use the service key) and SQL
-- run by the owner are not anon, so the guard leaves them alone.
select pg_temp.expect(
  pg_temp.err($q$insert into public.website_inquiries (id, name, email, message, tenant_id)
    values ('c9300000-0000-4000-8000-0000000000c1', 'Server', 'server@b.test', 'hi', 'b0000000-0000-4000-8000-000000000001')$q$) = '',
  'owner / server inserts may still set a tenant');

------------------------------------------------------------
-- 4. Catalog: the guard is in place and fires first
------------------------------------------------------------
select pg_temp.expect(
  exists (select 1 from pg_trigger t
          where t.tgrelid = 'public.website_inquiries'::regclass
            and t.tgname = 'rr_aa_website_inquiry_anon_guard' and t.tgenabled = 'O'),
  'the anon guard trigger exists and is enabled');
select pg_temp.expect(
  (select t.tgname from pg_trigger t
    where t.tgrelid = 'public.website_inquiries'::regclass and not t.tgisinternal
      and (t.tgtype & 1) = 1      -- row level
      and (t.tgtype & 2) = 2      -- before
      and (t.tgtype & 4) = 4      -- insert
    order by t.tgname limit 1) = 'rr_aa_website_inquiry_anon_guard',
  'the anon guard is the first BEFORE INSERT trigger (ahead of the server clock and the client stamp)');
select pg_temp.expect(
  not has_function_privilege('anon', 'public.rr_website_inquiry_anon_guard()', 'EXECUTE')
  and not (select prosecdef from pg_proc where oid = 'public.rr_website_inquiry_anon_guard()'::regprocedure),
  'the guard runs as the caller and is not callable directly');

rollback;
