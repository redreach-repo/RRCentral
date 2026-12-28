-- Public enquiries go through lead-intake only
-- (20261375090400_website_inquiry_server_clock.sql,
--  20261375090500_website_inquiry_revoke_anon_insert.sql).
-- Anon cannot insert directly; created_at is the server clock (backdated and
-- future timestamps are ignored) except for staff imports and owner SQL; the
-- per-sender and global buckets lead-intake uses are separate and atomic;
-- the old global anon trigger is gone; the PR #790 guard is untouched;
-- service-role writes and signed-in tenant isolation still work.
begin;
\ir _fixtures.sql

create or replace function pg_temp.err(stmt text) returns text language plpgsql as $$
begin
  execute stmt;
  return '';
exception when others then
  return sqlerrm;
end $$;
grant execute on all functions in schema pg_temp to anon, authenticated, service_role;
-- Supabase's service_role bypasses RLS and has full table grants (live has
-- SELECT/INSERT/UPDATE/DELETE on website_inquiries); the CI stub role does not.
alter role service_role bypassrls;
grant select, insert on public.website_inquiries to service_role;
grant usage on schema public to service_role;
-- Live service_role can execute these (checked read-only 2026-12-28); the stub's cannot.
grant execute on function public.rr_my_tenant_id() to service_role;

------------------------------------------------------------
-- 1. No direct inserts from signed-out visitors
------------------------------------------------------------
select pg_temp.expect(not has_table_privilege('anon', 'public.website_inquiries', 'INSERT'),
  'anon has no INSERT privilege on website_inquiries');
select pg_temp.expect(
  not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'website_inquiries'
              and roles && array['anon', 'public']::name[]),
  'no website_inquiries policy names anon');

set role anon;
-- The payload the old direct fallback sent (buildWebsiteInquiry), backdated.
select pg_temp.expect(
  pg_temp.err($q$insert into public.website_inquiries (id, name, email, phone, vertical, message, status, crm_id, created_at)
    values ('c9400000-0000-4000-8000-000000000001', 'Visitor', 'visitor@example.com', '', 'Tech', 'Hello', 'new', '', now() - interval '1 day')$q$)
    like 'permission denied%',
  'anon: the old direct form insert (backdated) is refused with permission denied');
select pg_temp.expect(
  pg_temp.fails($q$insert into public.website_inquiries (name, email, message) values ('V', 'v@example.com', 'hi')$q$),
  'anon: a plain direct insert is refused');
select pg_temp.expect(pg_temp.fails('select 1 from public.website_inquiries'), 'anon still cannot read enquiries');
select pg_temp.expect(
  pg_temp.fails($q$select public.rr_rate_limit_hit('lead-intake:lead:all', 1000, 60)$q$),
  'anon cannot touch the rate limit buckets');
reset role;
select pg_temp.expect(
  (select count(*) from public.website_inquiries where id = 'c9400000-0000-4000-8000-000000000001') = 0,
  'nothing was stored from anon');

------------------------------------------------------------
-- 2. Server clock: submitted timestamps are not kept
------------------------------------------------------------
set role service_role;
select pg_temp.expect(
  pg_temp.err($q$insert into public.website_inquiries (id, name, email, message, status, created_at)
    values ('c9400000-0000-4000-8000-0000000000a1', 'Backdated', 'b@example.com', 'hi', 'converted', '2020-01-01T00:00:00Z')$q$) = '',
  'service_role (lead-intake) can still insert');
select pg_temp.expect(
  pg_temp.err($q$insert into public.website_inquiries (id, name, email, message, status, created_at)
    values ('c9400000-0000-4000-8000-0000000000a2', 'Future', 'f@example.com', 'hi', 'converted', now() + interval '30 days')$q$) = '',
  'service_role insert with a future date is accepted (and re-stamped)');
select pg_temp.expect(
  pg_temp.err($q$insert into public.website_inquiries (id, name, email, message, status)
    values ('c9400000-0000-4000-8000-0000000000a3', 'Plain', 'p@example.com', 'hi', 'converted')$q$) = '',
  'service_role insert without a date is accepted');
reset role;
select pg_temp.expect(
  (select bool_and(created_at between now() - interval '1 minute' and now() + interval '1 second')
     from public.website_inquiries where id::text like 'c9400000-0000-4000-8000-0000000000a%'),
  'backdated and future created_at from service_role are replaced by the server clock');
select pg_temp.expect(
  (select bool_and(tenant_id = 'a0000000-0000-4000-8000-000000000001')
     from public.website_inquiries where id::text like 'c9400000-0000-4000-8000-0000000000a%'),
  'service_role enquiries land in Red Reach (column default)');

-- A signed-in user who is not staff (the VA) goes through the "Public submit inquiry" policy, re-stamped.
select pg_temp.login('staff');
select pg_temp.expect(
  pg_temp.err($q$insert into public.website_inquiries (id, name, email, message, created_at)
    values ('c9400000-0000-4000-8000-0000000000b1', 'VA entry', 'va@example.com', 'hi', '2020-01-01T00:00:00Z')$q$) = '',
  'signed-in non-staff can still submit through the policy');
reset role;
select pg_temp.expect(
  (select created_at > now() - interval '1 minute' from public.website_inquiries where id = 'c9400000-0000-4000-8000-0000000000b1'),
  'a signed-in non-staff backdated created_at is replaced by the server clock');

-- Staff (admin) CSV import keeps its historical dates; owner SQL too.
select pg_temp.login('admin');
select pg_temp.expect(
  pg_temp.err($q$insert into public.website_inquiries (id, name, email, message, status, created_at)
    values ('c9400000-0000-4000-8000-0000000000c1', 'Imported', 'i@example.com', 'old', 'closed', '2025-03-01T09:00:00Z')$q$) = '',
  'admin can import an old enquiry');
reset role;
insert into public.website_inquiries (id, name, email, message, created_at)
  values ('c9400000-0000-4000-8000-0000000000c2', 'Owner SQL', 'o@example.com', 'x', '2025-04-01T09:00:00Z');
select pg_temp.expect(
  (select created_at from public.website_inquiries where id = 'c9400000-0000-4000-8000-0000000000c1') = '2025-03-01T09:00:00Z'::timestamptz,
  'a staff import keeps its date');
select pg_temp.expect(
  (select created_at from public.website_inquiries where id = 'c9400000-0000-4000-8000-0000000000c2') = '2025-04-01T09:00:00Z'::timestamptz,
  'owner SQL keeps its date');

------------------------------------------------------------
-- 3. Buckets lead-intake uses: per sender, then the global breaker
------------------------------------------------------------
set role service_role;
select pg_temp.expect(
  (select bool_and(public.rr_rate_limit_hit('lead-intake:lead:sender:test-a', 5, 600)) from generate_series(1, 5)),
  'sender A: five leads in ten minutes are allowed');
select pg_temp.expect(not public.rr_rate_limit_hit('lead-intake:lead:sender:test-a', 5, 600),
  'sender A: the sixth is refused');
select pg_temp.expect(public.rr_rate_limit_hit('lead-intake:lead:sender:test-b', 5, 600),
  'sender B is not blocked by sender A');
select pg_temp.expect(
  (select bool_and(public.rr_rate_limit_hit('lead-intake:lead:all', 3, 60)) from generate_series(1, 3))
  and not public.rr_rate_limit_hit('lead-intake:lead:all', 3, 60),
  'the global breaker trips at its own limit');
select pg_temp.expect(public.rr_rate_limit_hit('lead-intake:click:all', 3, 60),
  'WhatsApp clicks have their own global bucket, so they cannot block leads');
reset role;
select pg_temp.login('sales');
select pg_temp.expect(pg_temp.fails($q$select public.rr_rate_limit_hit('lead-intake:lead:all', 1000, 60)$q$),
  'signed-in users cannot reset or burn the buckets');
reset role;

------------------------------------------------------------
-- 4. Signed-in tenant isolation unchanged
------------------------------------------------------------
select pg_temp.login('b_admin');
select pg_temp.expect(
  pg_temp.err($q$insert into public.website_inquiries (id, name, email, message, tenant_id)
    values ('c9400000-0000-4000-8000-0000000000d1', 'B lead', 'lead@b.test', 'hi', 'b0000000-0000-4000-8000-000000000001')$q$) = '',
  'tenant B admin can still add an enquiry to their own company');
select pg_temp.expect(
  pg_temp.err($q$insert into public.website_inquiries (id, name, email, message)
    values ('c9400000-0000-4000-8000-0000000000d3', 'B default', 'lead2@b.test', 'hi')$q$) = '',
  'tenant B admin without a tenant_id gets their own company by default');
select pg_temp.expect(
  pg_temp.fails($q$insert into public.website_inquiries (id, name, email, message, tenant_id)
    values ('c9400000-0000-4000-8000-0000000000d2', 'B lead', 'lead@b.test', 'hi', 'a0000000-0000-4000-8000-000000000001')$q$),
  'tenant B admin still cannot add an enquiry to Red Reach');
select pg_temp.expect(
  (select count(*) from public.website_inquiries where id::text like 'c9400000-0000-4000-8000-0000000000a%') = 0,
  'tenant B admin sees none of Red Reach''s enquiries');
reset role;
select pg_temp.expect(
  (select tenant_id from public.website_inquiries where id = 'c9400000-0000-4000-8000-0000000000d3') = 'b0000000-0000-4000-8000-000000000001',
  'the tenant default follows the signed-in member (rr_default_tenant_id)');

------------------------------------------------------------
-- 5. Catalog: triggers in the right order, old global trigger gone
------------------------------------------------------------
select pg_temp.expect(
  array(select t.tgname::text from pg_trigger t
         where t.tgrelid = 'public.website_inquiries'::regclass and not t.tgisinternal
           and (t.tgtype & 2) = 2 and (t.tgtype & 4) = 4 order by t.tgname)
  = array['rr_aa_website_inquiry_anon_guard', 'rr_ab_website_inquiry_created_at', 'rr_client_link_stamp'],
  'BEFORE INSERT triggers: PR #790 guard, then the server clock, then the client stamp (no global anon limit)');
select pg_temp.expect(to_regprocedure('public.rr_website_inquiry_rate_limit()') is null,
  'the global anon rate limit function is gone');
select pg_temp.expect(
  (select t.tgenabled from pg_trigger t where t.tgrelid = 'public.website_inquiries'::regclass
     and t.tgname = 'rr_aa_website_inquiry_anon_guard') = 'O',
  'the PR #790 anon guard is still enabled');
select pg_temp.expect(
  not has_function_privilege('anon', 'public.rr_website_inquiry_created_at()', 'EXECUTE')
  and not (select prosecdef from pg_proc where oid = 'public.rr_website_inquiry_created_at()'::regprocedure),
  'the server clock trigger runs as the caller and is not callable directly');

rollback;
