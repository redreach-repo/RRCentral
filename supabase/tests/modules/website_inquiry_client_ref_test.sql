-- Website enquiry claims (20261377090000_website_inquiry_client_ref.sql).
-- One claim per form id per company; rows without a form id are unaffected;
-- the same form id may exist in two companies; the PR #790 guard, the server
-- clock and the anon INSERT revoke are untouched.
begin;
\ir _fixtures.sql

create or replace function pg_temp.err(stmt text) returns text language plpgsql as $$
begin
  execute stmt;
  return '';
exception when others then
  return sqlerrm;
end $$;

-- 1. Columns and index
select pg_temp.expect(
  (select column_default from information_schema.columns
    where table_schema = 'public' and table_name = 'website_inquiries' and column_name = 'client_ref') like '''''%',
  'client_ref defaults to an empty string');
select pg_temp.expect(
  exists (select 1 from pg_indexes where schemaname = 'public' and tablename = 'website_inquiries'
          and indexname = 'website_inquiries_tenant_client_ref_key' and indexdef ilike '%unique%'),
  'a unique index on (tenant_id, client_ref)');

-- 2. One claim per form id per company
insert into public.website_inquiries (id, name, email, status, client_ref, claimed_at, tenant_id) values
  ('c9500000-0000-4000-8000-0000000000a1', 'Claim A', 'a@example.com', 'pending', 'form-id-0000000000000001', now(), 'a0000000-0000-4000-8000-000000000001');
select pg_temp.expect(
  pg_temp.err($q$insert into public.website_inquiries (name, email, status, client_ref, tenant_id)
     values ('Claim A again', 'a@example.com', 'pending', 'form-id-0000000000000001', 'a0000000-0000-4000-8000-000000000001')$q$)
  like '%website_inquiries_tenant_client_ref_key%',
  'a second claim for the same form id in the same company is refused');
select pg_temp.expect(
  pg_temp.err($q$insert into public.website_inquiries (name, email, status, client_ref, tenant_id)
     values ('Other company', 'b@example.com', 'pending', 'form-id-0000000000000001', 'b0000000-0000-4000-8000-000000000001')$q$) = '',
  'another company may use the same form id');
select pg_temp.expect(
  pg_temp.err($q$insert into public.website_inquiries (name, email, status, tenant_id) values
     ('No id 1', 'c@example.com', 'converted', 'a0000000-0000-4000-8000-000000000001'),
     ('No id 2', 'c@example.com', 'converted', 'a0000000-0000-4000-8000-000000000001')$q$) = '',
  'rows without a form id (landing page, clicks, imports) are not limited');
select pg_temp.expect(
  pg_temp.err($q$insert into public.website_inquiries (name, email, client_ref, tenant_id)
     values ('Too long', 'd@example.com', repeat('x', 81), 'a0000000-0000-4000-8000-000000000001')$q$)
  like '%website_inquiries_client_ref_len%',
  'a form id over 80 characters is refused');

-- 3. Takeover is a conditional update: only one run gets the row back
update public.website_inquiries set claimed_at = now() - interval '10 minutes' where id = 'c9500000-0000-4000-8000-0000000000a1';
create or replace function pg_temp.take_over(target uuid) returns int language plpgsql as $$
declare n int;
begin
  update public.website_inquiries set claimed_at = now()
   where id = target and status = 'pending'
     and (claimed_at is null or claimed_at < now() - interval '2 minutes');
  get diagnostics n = row_count;
  return n;
end $$;
select pg_temp.expect(pg_temp.take_over('c9500000-0000-4000-8000-0000000000a1') = 1, 'a stale claim can be taken over');
select pg_temp.expect(pg_temp.take_over('c9500000-0000-4000-8000-0000000000a1') = 0, 'a fresh claim cannot be taken over again');

-- 4. Nothing else moved
select pg_temp.expect(not has_table_privilege('anon', 'public.website_inquiries', 'INSERT'),
  'anon still has no INSERT on website_inquiries');
select pg_temp.expect(
  (select t.tgenabled from pg_trigger t where t.tgrelid = 'public.website_inquiries'::regclass
     and t.tgname = 'rr_aa_website_inquiry_anon_guard') = 'O',
  'the PR #790 anon guard is still enabled');
select pg_temp.expect(
  array(select t.tgname::text from pg_trigger t
         where t.tgrelid = 'public.website_inquiries'::regclass and not t.tgisinternal
           and (t.tgtype & 2) = 2 and (t.tgtype & 4) = 4 order by t.tgname)
  = array['rr_aa_website_inquiry_anon_guard', 'rr_ab_website_inquiry_created_at', 'rr_client_link_stamp'],
  'BEFORE INSERT triggers unchanged');

rollback;
