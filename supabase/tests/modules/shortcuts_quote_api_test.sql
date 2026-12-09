-- Apple Shortcuts quote API (20261355090000_shortcuts_quote_api.sql):
--   * customer lookup by normalised phone / email, through row level security
--   * merged clients are not offered as matches
--   * test mode flag: only admins set it; rr_shortcuts_test_mode() reads the caller's key
--   * sandbox records: only an AI session writes them, only for its own key,
--     cost fields are dropped, no app login (person or AI) reads the table directly
begin;
\ir _fixtures.sql

create or replace function pg_temp.login_mcp(who text, key uuid) returns void language plpgsql as $$
begin
  perform pg_temp.login(who);
  perform set_config('request.jwt.claims',
    json_build_object('sub', current_setting('request.jwt.claim.sub', true), 'role', 'authenticated', 'hm_mcp_key', key)::text, true);
end $$;
create or replace function pg_temp.logout() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
end $$;
grant execute on all functions in schema pg_temp to anon, authenticated;

------------------------------------------------------------
-- Keys and data
------------------------------------------------------------
select pg_temp.login('admin');
insert into public.mcp_keys (id, name, key_prefix, key_hash, role, acts_as_user_id, created_by)
select 'e6900000-0000-4000-8000-000000000001', 'Shortcuts live', 'hmk_live', repeat('e', 64), 'sales', u.id, 'mt-admin@redreach.ae'
from public.app_users u where u.email = 'mt-sales@redreach.ae';
insert into public.mcp_keys (id, name, key_prefix, key_hash, role, acts_as_user_id, created_by)
select 'e6900000-0000-4000-8000-000000000002', 'Shortcuts other', 'hmk_othr', repeat('f', 64), 'sales', u.id, 'mt-admin@redreach.ae'
from public.app_users u where u.email = 'mt-sales@redreach.ae';

insert into public.clients (id, company_name, primary_contact, email, mobile, contacts)
values
  ('e6100000-0000-4000-8000-000000000001', 'Shortcut Acme LLC', 'Ali', 'Ali@ShortcutAcme.ae', '+971 50 765 4321',
   '[{"name": "Buyer", "email": "buyer@shortcutacme.ae", "phone": "04 222 3333"}]'::jsonb),
  ('e6100000-0000-4000-8000-000000000002', 'Shortcut Merged Co', 'Old', 'old@merged.ae', '0507654321', '[]'::jsonb)
on conflict do nothing;
reset role;
-- The second client was merged into the first.
update public.clients set merged_into = 'e6100000-0000-4000-8000-000000000001'
where id = 'e6100000-0000-4000-8000-000000000002';
select pg_temp.logout();

------------------------------------------------------------
-- Phone and email keys
------------------------------------------------------------
select pg_temp.expect(public.rr_shortcuts_phone_key('+971 50 765 4321') = '507654321', 'phone key: international form');
select pg_temp.expect(public.rr_shortcuts_phone_key('050-765-4321') = '507654321', 'phone key: local form matches');
select pg_temp.expect(public.rr_shortcuts_phone_key('00971507654321') = '507654321', 'phone key: 00 prefix matches');
select pg_temp.expect(public.rr_shortcuts_phone_key('123') = '', 'phone key: too short is empty');
select pg_temp.expect(public.rr_shortcuts_email_key(' Ali@X.AE ') = 'ali@x.ae', 'email key lower-cases');

------------------------------------------------------------
-- Lookup
------------------------------------------------------------
select pg_temp.login('admin');
select pg_temp.expect(
  (select count(*) from jsonb_array_elements(public.rr_shortcuts_find_customer('', '0507654321')) m
   where m ->> 'customer_id' = 'e6100000-0000-4000-8000-000000000001') = 1,
  'admin finds the client by local phone');
select pg_temp.expect(
  (select count(*) from jsonb_array_elements(public.rr_shortcuts_find_customer('', '0507654321')) m
   where m ->> 'customer_id' = 'e6100000-0000-4000-8000-000000000002') = 0,
  'a merged client is never offered');
select pg_temp.expect(
  (public.rr_shortcuts_find_customer('ALI@shortcutacme.ae', '') -> 0 ->> 'matched_on') = 'email',
  'email match ignores case');
select pg_temp.expect(
  (select count(*) from jsonb_array_elements(public.rr_shortcuts_find_customer('buyer@shortcutacme.ae', '')) m
   where m ->> 'customer_id' = 'e6100000-0000-4000-8000-000000000001') = 1,
  'contact email inside the client matches');
select pg_temp.expect(jsonb_array_length(public.rr_shortcuts_find_customer('', '')) = 0, 'empty lookup returns nothing');
reset role;
select pg_temp.logout();

-- Every role: lookup never shows more than row level security lets that role read.
do $$
declare
  who text;
begin
  foreach who in array array['manager', 'sales', 'staff', 'viewer']
  loop
    perform pg_temp.login(who);
    perform pg_temp.expect(
      (select count(*) from jsonb_array_elements(public.rr_shortcuts_find_customer('', '0507654321')) m where m ->> 'source' = 'client')
      <= (select count(*) from public.clients where id = 'e6100000-0000-4000-8000-000000000001'),
      who || ' lookup stays within what RLS shows');
    perform pg_temp.expect(pg_temp.fails($q$ select public.rr_shortcuts_sandbox_save('customer', '{}'::jsonb) $q$),
      who || ' (a person) cannot write test records');
    perform pg_temp.expect(pg_temp.fails($q$ select count(*) from public.shortcuts_sandbox_records $q$), who || ' cannot read test records');
    -- Tries to switch test mode on; checked after the loop that nothing changed.
    perform pg_temp.fails($q$
      update public.mcp_keys set test_mode = true where id = 'e6900000-0000-4000-8000-000000000001' $q$);
    perform pg_temp.expect(public.rr_shortcuts_test_mode() = false, who || ' (a person) is never in test mode');
    execute 'reset role';
    perform pg_temp.logout();
  end loop;
end $$;
select pg_temp.expect(
  (select test_mode from public.mcp_keys where id = 'e6900000-0000-4000-8000-000000000001') = false,
  'no non-admin role changed the key');

set local role anon;
select pg_temp.expect(pg_temp.fails($q$ select public.rr_shortcuts_find_customer('a@b.ae', '') $q$), 'anon cannot look up customers');
select pg_temp.expect(pg_temp.fails($q$ select public.rr_shortcuts_sandbox_save('customer', '{}'::jsonb) $q$), 'anon cannot write test records');
select pg_temp.expect(pg_temp.fails($q$ select count(*) from public.shortcuts_sandbox_records $q$), 'anon cannot read test records');
reset role;

------------------------------------------------------------
-- Test mode flag
------------------------------------------------------------
select pg_temp.login_mcp('sales', 'e6900000-0000-4000-8000-000000000001');
select pg_temp.expect(public.rr_shortcuts_test_mode() = false, 'a live key is not in test mode');
reset role;
select pg_temp.logout();

select pg_temp.login('admin');
update public.mcp_keys set test_mode = true where id = 'e6900000-0000-4000-8000-000000000001';
select pg_temp.expect((select test_mode from public.mcp_keys where id = 'e6900000-0000-4000-8000-000000000001'), 'admin marks a key as test');
reset role;
select pg_temp.logout();

select pg_temp.login_mcp('sales', 'e6900000-0000-4000-8000-000000000001');
select pg_temp.expect(public.rr_shortcuts_test_mode() = true, 'the test key session is in test mode');
select pg_temp.fails($q$ update public.mcp_keys set test_mode = false where id = 'e6900000-0000-4000-8000-000000000001' $q$);
reset role;
select pg_temp.expect((select test_mode from public.mcp_keys where id = 'e6900000-0000-4000-8000-000000000001'),
  'an AI session cannot switch its own key out of test mode');
select pg_temp.login_mcp('sales', 'e6900000-0000-4000-8000-000000000001');
reset role;
select pg_temp.logout();
select pg_temp.login_mcp('sales', 'e6900000-0000-4000-8000-000000000002');
select pg_temp.expect(public.rr_shortcuts_test_mode() = false, 'another key is not');
reset role;
select pg_temp.logout();

------------------------------------------------------------
-- Sandbox records
------------------------------------------------------------
select pg_temp.login_mcp('sales', 'e6900000-0000-4000-8000-000000000001');
create temp table sb as
select public.rr_shortcuts_sandbox_save('customer',
  '{"company": "Sandbox Co", "name": "Test", "email": "Test@Sandbox.ae", "phone": "055 111 2222", "cost_price": 9, "unit_cost": 3}'::jsonb) as r;
grant select on sb to authenticated;
select pg_temp.expect((select (r -> 'data') ? 'cost_price' from sb) = false, 'cost_price is never stored');
select pg_temp.expect((select (r -> 'data') ? 'unit_cost' from sb) = false, 'unit_cost is never stored');
select pg_temp.expect(public.rr_shortcuts_sandbox_get((select (r ->> 'id')::uuid from sb)) ->> 'kind' = 'customer', 'the key reads its own test record');
select pg_temp.expect(
  jsonb_array_length(public.rr_shortcuts_sandbox_find_customer('', '+971551112222')) = 1,
  'test customer found by phone');
select pg_temp.expect(
  jsonb_array_length(public.rr_shortcuts_sandbox_find_customer('test@sandbox.ae', '')) = 1,
  'test customer found by email');
select pg_temp.expect(pg_temp.fails($q$ select count(*) from public.shortcuts_sandbox_records $q$), 'an AI session cannot read the table directly');
select pg_temp.expect(pg_temp.fails($q$
  insert into public.shortcuts_sandbox_records (key_id, kind) values ('e6900000-0000-4000-8000-000000000001', 'customer') $q$),
  'no direct inserts');
select pg_temp.expect(pg_temp.fails($q$ select public.rr_shortcuts_sandbox_save('invoice', '{}'::jsonb) $q$), 'only customers and quotations');
select pg_temp.expect(
  (select count(*) from public.clients where company_name = 'Sandbox Co') = 0,
  'a test customer never becomes a client');
reset role;
select pg_temp.logout();

select pg_temp.login_mcp('sales', 'e6900000-0000-4000-8000-000000000002');
select pg_temp.expect(public.rr_shortcuts_sandbox_get((select (r ->> 'id')::uuid from sb)) is null, 'another key cannot read it');
select pg_temp.expect(jsonb_array_length(public.rr_shortcuts_sandbox_find_customer('test@sandbox.ae', '')) = 0, 'another key cannot find it');
reset role;
select pg_temp.logout();

select pg_temp.login('admin');
select pg_temp.expect(pg_temp.fails($q$ delete from public.shortcuts_sandbox_records $q$), 'test records cannot be deleted through the API');
select pg_temp.expect(pg_temp.fails($q$ select public.rr_shortcuts_sandbox_get(gen_random_uuid()) $q$), 'a person cannot use the sandbox reader');
reset role;
select pg_temp.logout();
select pg_temp.expect((select count(*) from public.shortcuts_sandbox_records where kind = 'customer') >= 1, 'the test record is there (table editor view)');
select pg_temp.expect(not exists (
  select 1 from pg_policies where tablename = 'shortcuts_sandbox_records' and permissive = 'PERMISSIVE'),
  'no blanket policies on the sandbox table');

rollback;
