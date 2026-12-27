-- Catalog guard (Phase 1A security audit, 2026-12-27): every public table keeps
-- row level security and the tenant lock, and nothing new opens to anon.
-- A new table, policy, grant or function that breaks this fails CI. If a new
-- public (signed-out) path is really needed, add it to the allow list below
-- in the same PR, with the reason.
begin;
\ir _fixtures.sql
set client_min_messages = notice;

select pg_temp.expect(
  not exists (
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity),
  'every public table has row level security on');

select pg_temp.expect(
  not exists (
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p')
      and not exists (
        select 1 from pg_policies p
        where p.schemaname = 'public' and p.tablename = c.relname
          and p.permissive = 'RESTRICTIVE' and p.cmd = 'ALL'
          and coalesce(p.qual, '') ~* 'tenant')),
  'every public table has the restrictive Tenant isolation policy');

-- Signed-out (anon) policies: only the two public paths.
--   business_type_packs: workspace setup lists business types (the tenant lock
--     still returns no rows to a signed-out caller).
--   website_inquiries: the website contact form (insert only, bounded, rate limited).
select pg_temp.expect(
  coalesce((select array_agg(tablename || ':' || cmd order by tablename, cmd)
     from pg_policies where schemaname = 'public' and roles && array['anon', 'public']::name[]), '{}')
  = array['business_type_packs:SELECT', 'website_inquiries:INSERT'],
  'only business type packs (read) and website inquiries (insert) have signed-out policies');

select pg_temp.expect(
  coalesce((select array_agg(table_name || ':' || privilege_type order by table_name, privilege_type)
     from information_schema.role_table_grants
    where grantee = 'anon' and table_schema = 'public'), '{}')
  = array['business_type_packs:SELECT', 'website_inquiries:INSERT'],
  'anon has table grants only for those two public paths');

select pg_temp.expect(
  not exists (
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('v', 'm')
      and not coalesce(c.reloptions @> array['security_invoker=true'], false)),
  'every public view runs as the caller (security_invoker), so RLS applies');

-- SECURITY DEFINER functions anon may call that are not triggers. Each one is
-- harmless signed out (answers about the caller) or needs a secret:
-- rr_mcp_resolve_key takes the SHA-256 of a 256-bit AI connector key.
select pg_temp.expect(
  coalesce((select array_agg(p.proname::text order by p.proname)
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef
      and pg_get_function_result(p.oid) <> 'trigger'
      and has_function_privilege('anon', p.oid, 'EXECUTE')), '{}')
  <@ array['rr_aal2_ok', 'rr_ai_can_approve', 'rr_fit_sheet_ready', 'rr_fle_can_read',
           'rr_has_checker_approval', 'rr_maker_checker_active', 'rr_mcp_resolve_key',
           'rr_sensitive_field_allowed']::text[],
  'no new SECURITY DEFINER function is callable signed out');

select pg_temp.expect(
  not has_function_privilege('anon', 'public.rr_fle_key(int)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.rr_fle_key(int)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.rr_fle_decrypt(text)', 'EXECUTE'),
  'the field encryption key and raw decrypt stay server only');

select pg_temp.expect(
  not exists (select 1 from storage.buckets where public),
  'no storage bucket is public');

rollback;
