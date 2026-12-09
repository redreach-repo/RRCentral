-- Apple Shortcuts quote API (Alfred, 2026-12-09).
--   * customer lookup by email or phone (normalised) before any create
--   * test mode: a key marked test_mode (or a request sent with X-Shortcuts-Test)
--     writes only to shortcuts_sandbox_records, never to clients / quotations
-- Safe to re-run. RLS on the new table. No direct grants: only the functions below.

------------------------------------------------------------
-- 1. Test mode flag on AI connector keys (admin sets it in Admin > AI connector)
------------------------------------------------------------
alter table public.mcp_keys add column if not exists test_mode boolean not null default false;

-- Admins switch it on or off later (the "Admins revoke AI keys" policy is admin only;
-- AI sessions are blocked from mcp_keys by the MCP policies).
grant update (test_mode) on public.mcp_keys to authenticated;

comment on column public.mcp_keys.test_mode is
  'Apple Shortcuts sandbox key: every write goes to shortcuts_sandbox_records, never to live records.';

-- Is the calling AI session's key a test key? False for people and unknown keys.
create or replace function public.rr_shortcuts_test_mode()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  kid uuid := public.rr_mcp_key_id();
  t boolean;
begin
  if kid is null then
    return false;
  end if;
  select k.test_mode into t from public.mcp_keys k where k.id = kid and k.revoked_at is null;
  return coalesce(t, false);
end $$;

revoke all on function public.rr_shortcuts_test_mode() from public;
grant execute on function public.rr_shortcuts_test_mode() to authenticated;

------------------------------------------------------------
-- 2. Phone and email keys (same rule as the app's phoneKey: last 9 digits)
------------------------------------------------------------
create or replace function public.rr_shortcuts_phone_key(p text)
returns text
language sql
immutable
as $$
  select case
    when length(regexp_replace(coalesce(p, ''), '\D', '', 'g')) >= 7
      then right(regexp_replace(coalesce(p, ''), '\D', '', 'g'), 9)
    else ''
  end
$$;

create or replace function public.rr_shortcuts_email_key(p text)
returns text
language sql
immutable
as $$
  select case when position('@' in coalesce(p, '')) > 1 then lower(trim(p)) else '' end
$$;

------------------------------------------------------------
-- 3. Customer lookup (live records). SECURITY INVOKER: row level security
--    and the AI department rules decide what the key can see.
--    Matches clients (email, mobile, office, contacts[]) and account contacts.
--    Merged or deleted clients are skipped (read through to_jsonb so the
--    function works before or after the client-merge SQL).
------------------------------------------------------------
create or replace function public.rr_shortcuts_find_customer(p_email text, p_phone text)
returns jsonb
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
  ek text := public.rr_shortcuts_email_key(p_email);
  pk text := public.rr_shortcuts_phone_key(p_phone);
  out jsonb := '[]'::jsonb;
begin
  if ek = '' and pk = '' then
    return out;
  end if;

  select coalesce(jsonb_agg(m order by m ->> 'company'), '[]'::jsonb) into out
  from (
    select jsonb_build_object(
      'source', 'client',
      'customer_id', c.id,
      'account_id', c.account_id,
      'company', c.company_name,
      'name', c.primary_contact,
      'email', c.email,
      'phone', coalesce(nullif(c.mobile, ''), c.office),
      'matched_on', case
        when ek <> '' and (public.rr_shortcuts_email_key(c.email) = ek
          or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(c.contacts) = 'array' then c.contacts else '[]'::jsonb end) x
                     where public.rr_shortcuts_email_key(x ->> 'email') = ek)) then 'email'
        else 'phone' end
    ) as m
    from public.clients c
    where coalesce(to_jsonb(c) ->> 'merged_into', '') = ''
      and coalesce(to_jsonb(c) ->> 'deleted_at', '') = ''
      and (
        (ek <> '' and public.rr_shortcuts_email_key(c.email) = ek)
        or (pk <> '' and (public.rr_shortcuts_phone_key(c.mobile) = pk or public.rr_shortcuts_phone_key(c.office) = pk))
        or exists (
          select 1 from jsonb_array_elements(case when jsonb_typeof(c.contacts) = 'array' then c.contacts else '[]'::jsonb end) x
          where (ek <> '' and public.rr_shortcuts_email_key(x ->> 'email') = ek)
             or (pk <> '' and (public.rr_shortcuts_phone_key(x ->> 'phone') = pk
                               or public.rr_shortcuts_phone_key(x ->> 'mobile') = pk
                               or public.rr_shortcuts_phone_key(x ->> 'whatsapp') = pk))
        )
      )
    union all
    select jsonb_build_object(
      'source', 'account_contact',
      'customer_id', (select c2.id from public.clients c2 where c2.account_id = a.id
                        and coalesce(to_jsonb(c2) ->> 'merged_into', '') = '' limit 1),
      'account_id', a.id,
      'company', a.name,
      'name', ac.name,
      'email', ac.email,
      'phone', coalesce(nullif(ac.phone, ''), ac.whatsapp),
      'matched_on', case when ek <> '' and public.rr_shortcuts_email_key(ac.email) = ek then 'email' else 'phone' end
    )
    from public.account_contacts ac
    join public.accounts a on a.id = ac.account_id
    where coalesce(to_jsonb(ac) ->> 'deleted_at', '') = ''
      and coalesce(to_jsonb(a) ->> 'deleted_at', '') = ''
      and coalesce(a.type, '') not in ('ctrm_prospect', 'worship_church')
      and (
        (ek <> '' and public.rr_shortcuts_email_key(ac.email) = ek)
        or (pk <> '' and (public.rr_shortcuts_phone_key(ac.phone) = pk or public.rr_shortcuts_phone_key(ac.whatsapp) = pk))
      )
    limit 20
  ) s;
  return out;
end $$;

revoke all on function public.rr_shortcuts_find_customer(text, text) from public;
grant execute on function public.rr_shortcuts_find_customer(text, text) to authenticated;

------------------------------------------------------------
-- 4. Sandbox records for test mode. Only an AI session reaches them, and only
--    its own key's rows, through the functions below.
------------------------------------------------------------
create table if not exists public.shortcuts_sandbox_records (
  id uuid primary key default gen_random_uuid(),
  key_id uuid not null references public.mcp_keys (id) on delete cascade,
  kind text not null check (kind in ('customer', 'quotation')),
  data jsonb not null default '{}'::jsonb,
  email_key text not null default '',
  phone_key text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists shortcuts_sandbox_records_key_idx
  on public.shortcuts_sandbox_records (key_id, kind, created_at desc);

alter table public.shortcuts_sandbox_records enable row level security;
-- No table rights for app logins at all: only the functions below reach it.
-- (Older migrations, when re-run, add blanket policies such as "Staff full access"
-- to every table; without table rights those policies give nothing, and they are
-- dropped here too.) Admins see test records in the Supabase table editor.
revoke all on table public.shortcuts_sandbox_records from public, anon, authenticated;

do $$
declare
  p record;
begin
  for p in
    select policyname from pg_policies
    where schemaname = 'public' and tablename = 'shortcuts_sandbox_records' and permissive = 'PERMISSIVE'
  loop
    execute format('drop policy if exists %I on public.shortcuts_sandbox_records', p.policyname);
  end loop;
end $$;

comment on table public.shortcuts_sandbox_records is
  'Apple Shortcuts test mode: customers and quotations made with a test key. Never live records.';

-- Save a sandbox customer or quotation for the calling key.
create or replace function public.rr_shortcuts_sandbox_save(p_kind text, p_data jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  kid uuid := public.rr_mcp_key_id();
  r public.shortcuts_sandbox_records%rowtype;
  d jsonb := coalesce(p_data, '{}'::jsonb);
begin
  if kid is null then
    raise exception 'Only AI connector sessions can write Shortcuts test records' using errcode = '42501';
  end if;
  if p_kind not in ('customer', 'quotation') then
    raise exception 'kind must be customer or quotation' using errcode = '22023';
  end if;
  if length(d::text) > 20000 then
    raise exception 'Test record is too large' using errcode = '22023';
  end if;
  -- Cost price is never stored, even in test mode.
  d := d - 'cost_price' - 'unit_cost' - 'cost';
  insert into public.shortcuts_sandbox_records (key_id, kind, data, email_key, phone_key)
  values (kid, p_kind, d,
          public.rr_shortcuts_email_key(d ->> 'email'),
          public.rr_shortcuts_phone_key(d ->> 'phone'))
  returning * into r;
  return jsonb_build_object('id', r.id, 'kind', r.kind, 'data', r.data, 'created_at', r.created_at);
end $$;

revoke all on function public.rr_shortcuts_sandbox_save(text, jsonb) from public;
grant execute on function public.rr_shortcuts_sandbox_save(text, jsonb) to authenticated;

-- One sandbox record of the calling key (null when not found).
create or replace function public.rr_shortcuts_sandbox_get(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  kid uuid := public.rr_mcp_key_id();
  r public.shortcuts_sandbox_records%rowtype;
begin
  if kid is null then
    raise exception 'Only AI connector sessions can read Shortcuts test records' using errcode = '42501';
  end if;
  select * into r from public.shortcuts_sandbox_records where id = p_id and key_id = kid;
  if not found then
    return null;
  end if;
  return jsonb_build_object('id', r.id, 'kind', r.kind, 'data', r.data, 'created_at', r.created_at);
end $$;

revoke all on function public.rr_shortcuts_sandbox_get(uuid) from public;
grant execute on function public.rr_shortcuts_sandbox_get(uuid) to authenticated;

-- Sandbox customers of the calling key matching an email or phone.
create or replace function public.rr_shortcuts_sandbox_find_customer(p_email text, p_phone text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  kid uuid := public.rr_mcp_key_id();
  ek text := public.rr_shortcuts_email_key(p_email);
  pk text := public.rr_shortcuts_phone_key(p_phone);
  out jsonb;
begin
  if kid is null then
    raise exception 'Only AI connector sessions can read Shortcuts test records' using errcode = '42501';
  end if;
  if ek = '' and pk = '' then
    return '[]'::jsonb;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'source', 'test',
      'customer_id', r.id,
      'account_id', null,
      'company', r.data ->> 'company',
      'name', r.data ->> 'name',
      'email', r.data ->> 'email',
      'phone', r.data ->> 'phone',
      'matched_on', case when ek <> '' and r.email_key = ek then 'email' else 'phone' end,
      'test', true
    ) order by r.created_at desc), '[]'::jsonb) into out
  from public.shortcuts_sandbox_records r
  where r.key_id = kid
    and r.kind = 'customer'
    and ((ek <> '' and r.email_key = ek) or (pk <> '' and r.phone_key = pk));
  return out;
end $$;

revoke all on function public.rr_shortcuts_sandbox_find_customer(text, text) from public;
grant execute on function public.rr_shortcuts_sandbox_find_customer(text, text) to authenticated;
