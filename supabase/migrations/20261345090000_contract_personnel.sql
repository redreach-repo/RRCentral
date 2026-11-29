-- Nominated personnel on service contracts (Alfred 2026-11-29, brief part 2).
--
-- * contract_personnel           one row per person nominated under a
--                                contract: full legal name exactly as on the
--                                passport, nationality, assignment start and
--                                end (blank = ongoing).
-- * contract_personnel_terms     the dated terms of that nomination: role /
--                                title, full-time or part-time (hours per
--                                week), monthly rate and currency, and the date
--                                (and reference) of the written nomination.
--                                Never changed once saved: a new rate or title
--                                is a new row with its own "from" date, and the
--                                row before it is closed the day before. So any
--                                past invoice can always be matched to the
--                                terms that applied then.
-- * contract_personnel_passports passport number, kept apart: only managers
--                                and admins can read or write it, it is never
--                                printed on invoices, and the AI connector
--                                never sees it.
--
-- Access (same as service contracts for the first two tables):
--   admin / manager / sales  read, add; sales only for their clients' contracts
--   viewer                   read only
--   staff                    no access
--   terms rows               never updated; managers and admins may remove the
--                            latest row of a person (a mistake) and the one
--                            before it opens again
--   passports                managers and admins only
-- Plus tenant isolation; the tenant comes from the contract. Every change to
-- people and terms is in the audit log; passport numbers are kept out of it so
-- they live in one place only. AI connector: reads people and terms (invoices department),
-- never writes, never reads passports.
--
-- Changes to existing data: none. Safe to re-run.
-- Run after 20261344090000_service_contract_details.sql.
--
-- To reverse:
--   drop table if exists public.contract_personnel_passports;
--   drop table if exists public.contract_personnel_terms;
--   drop table if exists public.contract_personnel;
--   drop function if exists public.rr_contract_personnel_stamp();
--   drop function if exists public.rr_contract_personnel_terms_stamp();
--   drop function if exists public.rr_contract_personnel_terms_reopen();
--   drop function if exists public.rr_contract_personnel_passport_stamp();

set client_min_messages = warning;

do $$
begin
  if to_regclass('public.service_contracts') is null
     or not exists (
       select 1 from information_schema.columns
       where table_schema = 'public' and table_name = 'service_contracts' and column_name = 'contract_number'
     ) then
    raise exception 'Run service contracts (20261343090000 and 20261344090000) first.';
  end if;
end $$;

------------------------------------------------------------
-- 1. Tables
------------------------------------------------------------
create table if not exists public.contract_personnel (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade
    default 'a0000000-0000-4000-8000-000000000001'::uuid,
  contract_id uuid not null references public.service_contracts (id) on delete restrict,
  -- Exactly as on the passport.
  full_legal_name text not null check (length(trim(full_legal_name)) > 0),
  nationality text not null default '',
  assignment_start date not null,
  assignment_end date,
  notes text not null default '',
  created_by text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint contract_personnel_dates check (assignment_end is null or assignment_end >= assignment_start)
);

create index if not exists contract_personnel_contract_idx on public.contract_personnel (contract_id);
create index if not exists contract_personnel_tenant_idx on public.contract_personnel (tenant_id);

comment on table public.contract_personnel is
  'People nominated under a service contract. Terms (role, rate) are dated rows in contract_personnel_terms.';

create table if not exists public.contract_personnel_terms (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade
    default 'a0000000-0000-4000-8000-000000000001'::uuid,
  personnel_id uuid not null references public.contract_personnel (id) on delete restrict,
  effective_from date not null,
  -- Set by the database when a later row starts (the day before it); null = current.
  effective_to date,
  role_title text not null check (length(trim(role_title)) > 0),
  engagement_basis text not null default 'full_time' check (engagement_basis in ('full_time', 'part_time')),
  hours_per_week numeric(5, 2) check (hours_per_week is null or (hours_per_week > 0 and hours_per_week <= 168)),
  monthly_rate numeric(14, 2) not null check (monthly_rate >= 0),
  currency text not null default 'AED' check (currency ~ '^[A-Z]{3}$'),
  nomination_date date,
  nomination_ref text not null default '',
  created_by text not null default '',
  created_at timestamptz not null default now(),
  unique (personnel_id, effective_from),
  constraint contract_personnel_terms_dates check (effective_to is null or effective_to >= effective_from),
  constraint contract_personnel_terms_part_time check (engagement_basis = 'full_time' or hours_per_week is not null)
);

create index if not exists contract_personnel_terms_person_idx
  on public.contract_personnel_terms (personnel_id, effective_from desc);

comment on table public.contract_personnel_terms is
  'Dated terms of a nominated person (role, basis, monthly rate). Rows are never changed; a change is a new row.';

create table if not exists public.contract_personnel_passports (
  personnel_id uuid primary key references public.contract_personnel (id) on delete cascade,
  tenant_id uuid not null references public.tenants (id) on delete cascade
    default 'a0000000-0000-4000-8000-000000000001'::uuid,
  passport_no text not null default '',
  updated_by text not null default '',
  updated_at timestamptz not null default now()
);

comment on table public.contract_personnel_passports is
  'Passport numbers of nominated personnel. Managers and admins only; never printed on invoices.';

------------------------------------------------------------
-- 2. Stamps and checks
------------------------------------------------------------
-- Person: tenant from the contract; tidy text; who and when.
create or replace function public.rr_contract_personnel_stamp()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  k record;
begin
  select s.id, s.tenant_id into k from public.service_contracts s where s.id = new.contract_id;
  if k.id is null then
    raise exception 'Pick the contract this person is nominated under.';
  end if;
  if tg_op = 'UPDATE' and new.contract_id <> old.contract_id then
    raise exception 'A nominated person cannot move to another contract; add them to that contract instead.';
  end if;
  new.tenant_id := k.tenant_id;
  new.full_legal_name := regexp_replace(trim(new.full_legal_name), '\s+', ' ', 'g');
  new.nationality := trim(new.nationality);
  if tg_op = 'INSERT' then
    new.created_by := coalesce(public.rr_current_email(), '');
    new.created_at := now();
  else
    new.created_by := old.created_by;
    new.created_at := old.created_at;
  end if;
  new.updated_at := now();
  return new;
end $$;

revoke all on function public.rr_contract_personnel_stamp() from public;

drop trigger if exists rr_contract_personnel_stamp on public.contract_personnel;
create trigger rr_contract_personnel_stamp before insert or update on public.contract_personnel
  for each row execute function public.rr_contract_personnel_stamp();

-- Terms: tenant from the person; a new row closes the one before it; never
-- before the assignment starts or after it ends; never earlier than the
-- current row (history is added to, not rewritten).
create or replace function public.rr_contract_personnel_terms_stamp()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  p record;
  latest record;
begin
  if tg_op = 'UPDATE' then
    -- Only the database closes a row (effective_to), from the insert below.
    if current_setting('rr.personnel_terms_close', true) = 'on'
       and (new.effective_from, new.role_title, new.engagement_basis, new.hours_per_week, new.monthly_rate,
            new.currency, new.nomination_date, new.nomination_ref, new.personnel_id, new.created_by)
           is not distinct from
           (old.effective_from, old.role_title, old.engagement_basis, old.hours_per_week, old.monthly_rate,
            old.currency, old.nomination_date, old.nomination_ref, old.personnel_id, old.created_by) then
      return new;
    end if;
    raise exception 'Saved terms are never changed. Add new terms with the date they start.';
  end if;

  select x.id, x.tenant_id, x.assignment_start, x.assignment_end into p
  from public.contract_personnel x where x.id = new.personnel_id for update;
  if p.id is null then
    raise exception 'That nominated person was not found.';
  end if;
  new.tenant_id := p.tenant_id;
  new.role_title := trim(new.role_title);
  new.nomination_ref := trim(new.nomination_ref);
  new.currency := upper(trim(new.currency));
  if new.effective_from < p.assignment_start then
    raise exception 'Terms cannot start before the assignment starts (%).', p.assignment_start;
  end if;
  if p.assignment_end is not null and new.effective_from > p.assignment_end then
    raise exception 'Terms cannot start after the assignment ends (%).', p.assignment_end;
  end if;

  select t.id, t.effective_from into latest
  from public.contract_personnel_terms t
  where t.personnel_id = new.personnel_id
  order by t.effective_from desc limit 1;
  if latest.id is not null then
    if new.effective_from <= latest.effective_from then
      raise exception 'New terms must start after the current ones (from %).', latest.effective_from;
    end if;
    perform set_config('rr.personnel_terms_close', 'on', true);
    update public.contract_personnel_terms
       set effective_to = new.effective_from - 1
     where id = latest.id;
    perform set_config('rr.personnel_terms_close', 'off', true);
  end if;
  new.effective_to := null;
  new.created_by := coalesce(public.rr_current_email(), '');
  new.created_at := now();
  return new;
end $$;

revoke all on function public.rr_contract_personnel_terms_stamp() from public;

drop trigger if exists rr_contract_personnel_terms_stamp on public.contract_personnel_terms;
create trigger rr_contract_personnel_terms_stamp before insert or update on public.contract_personnel_terms
  for each row execute function public.rr_contract_personnel_terms_stamp();

-- Removing a row: only the latest one; the row before it opens again.
create or replace function public.rr_contract_personnel_terms_reopen()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  prev uuid;
begin
  if exists (
    select 1 from public.contract_personnel_terms t
    where t.personnel_id = old.personnel_id and t.effective_from > old.effective_from
  ) then
    raise exception 'Only the latest terms can be removed; later terms exist.';
  end if;
  select t.id into prev from public.contract_personnel_terms t
  where t.personnel_id = old.personnel_id and t.effective_from < old.effective_from
  order by t.effective_from desc limit 1;
  if prev is not null then
    perform set_config('rr.personnel_terms_close', 'on', true);
    update public.contract_personnel_terms set effective_to = null where id = prev;
    perform set_config('rr.personnel_terms_close', 'off', true);
  end if;
  return old;
end $$;

revoke all on function public.rr_contract_personnel_terms_reopen() from public;

drop trigger if exists rr_contract_personnel_terms_reopen on public.contract_personnel_terms;
create trigger rr_contract_personnel_terms_reopen before delete on public.contract_personnel_terms
  for each row execute function public.rr_contract_personnel_terms_reopen();

-- Passport: tenant from the person; who and when.
create or replace function public.rr_contract_personnel_passport_stamp()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  select x.tenant_id into new.tenant_id from public.contract_personnel x where x.id = new.personnel_id;
  if new.tenant_id is null then
    raise exception 'That nominated person was not found.';
  end if;
  new.passport_no := upper(regexp_replace(trim(new.passport_no), '\s+', '', 'g'));
  new.updated_by := coalesce(public.rr_current_email(), '');
  new.updated_at := now();
  return new;
end $$;

revoke all on function public.rr_contract_personnel_passport_stamp() from public;

drop trigger if exists rr_contract_personnel_passport_stamp on public.contract_personnel_passports;
create trigger rr_contract_personnel_passport_stamp before insert or update on public.contract_personnel_passports
  for each row execute function public.rr_contract_personnel_passport_stamp();

------------------------------------------------------------
-- 3. Row level security
------------------------------------------------------------
do $$
declare
  t text;
  p record;
begin
  foreach t in array array['contract_personnel', 'contract_personnel_terms', 'contract_personnel_passports'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    for p in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
      execute format('drop policy if exists %I on public.%I', p.policyname, t);
    end loop;
    execute format(
      'create policy "Tenant isolation" on public.%I as restrictive for all to authenticated
         using (public.rr_same_tenant(tenant_id)) with check (public.rr_same_tenant(tenant_id))', t);
  end loop;
end $$;

-- People: like service contracts.
create policy "Staff read" on public.contract_personnel
  for select to authenticated using (public.rr_is_staff());
create policy "Viewers read" on public.contract_personnel
  for select to authenticated using (public.rr_current_role() = 'viewer');
create policy "Staff insert" on public.contract_personnel
  for insert to authenticated with check (public.rr_is_staff());
create policy "Staff update" on public.contract_personnel
  for update to authenticated using (public.rr_is_staff()) with check (public.rr_is_staff());
create policy "Managers delete" on public.contract_personnel
  for delete to authenticated using (public.rr_is_manager_or_admin());
-- Only people on contracts this person can see (Sales lock and tenant come through the contract).
create policy "Contract visible" on public.contract_personnel as restrictive for all to authenticated
  using (exists (select 1 from public.service_contracts s where s.id = contract_id))
  with check (exists (select 1 from public.service_contracts s where s.id = contract_id));

-- Terms: read and add; never updated through the API; managers remove the latest.
create policy "Staff read" on public.contract_personnel_terms
  for select to authenticated using (public.rr_is_staff());
create policy "Viewers read" on public.contract_personnel_terms
  for select to authenticated using (public.rr_current_role() = 'viewer');
create policy "Staff insert" on public.contract_personnel_terms
  for insert to authenticated with check (public.rr_is_staff());
create policy "Managers delete" on public.contract_personnel_terms
  for delete to authenticated using (public.rr_is_manager_or_admin());
create policy "Person visible" on public.contract_personnel_terms as restrictive for all to authenticated
  using (exists (select 1 from public.contract_personnel x where x.id = personnel_id))
  with check (exists (select 1 from public.contract_personnel x where x.id = personnel_id));

-- Passports: managers and admins only.
create policy "Managers only" on public.contract_personnel_passports
  for all to authenticated
  using (public.rr_is_manager_or_admin()) with check (public.rr_is_manager_or_admin());
-- Restrictive too, so a blanket policy added later by re-running an older
-- migration (e.g. "Viewers read" on every table) can never open passports up.
create policy "Managers only (always)" on public.contract_personnel_passports
  as restrictive for all to authenticated
  using (public.rr_is_manager_or_admin()) with check (public.rr_is_manager_or_admin());

-- AI connector: reads people and terms like invoices, never writes, never passports.
do $$
declare
  t text;
begin
  if to_regprocedure('public.rr_mcp_key_id()') is null then
    return;
  end if;
  foreach t in array array['contract_personnel', 'contract_personnel_terms'] loop
    execute format(
      'create policy "AI never writes personnel" on public.%I as restrictive for all to authenticated
         using (true) with check (public.rr_mcp_key_id() is null)', t);
    execute format(
      'create policy "MCP never deletes" on public.%I as restrictive for delete to authenticated
         using (public.rr_mcp_key_id() is null)', t);
    if to_regprocedure('public.rr_mcp_dept_allows(text, boolean)') is not null then
      execute format(
        'create policy "MCP department reach" on public.%I as restrictive for select to authenticated
           using ((select public.rr_mcp_dept_allows(''invoices'', false)))', t);
    end if;
  end loop;
  create policy "AI never sees passports" on public.contract_personnel_passports as restrictive for all to authenticated
    using (public.rr_mcp_key_id() is null) with check (public.rr_mcp_key_id() is null);
  create policy "MCP never deletes" on public.contract_personnel_passports as restrictive for delete to authenticated
    using (public.rr_mcp_key_id() is null);
end $$;

-- Audit trail.
do $$
declare
  t text;
begin
  if to_regprocedure('public.rr_audit_trigger()') is null then
    raise notice 'rr_audit_trigger missing, skipping audit on contract personnel';
    return;
  end if;
  -- Passport numbers stay out of the audit log.
  drop trigger if exists rr_audit on public.contract_personnel_passports;
  foreach t in array array['contract_personnel', 'contract_personnel_terms'] loop
    execute format('drop trigger if exists rr_audit on public.%I', t);
    execute format(
      'create trigger rr_audit after insert or update or delete on public.%I
         for each row execute function public.rr_audit_trigger()', t);
  end loop;
end $$;

notify pgrst, 'reload schema';
