-- HighMast Phase 1B, part 2: One-Link Client Portal and the Construction &
-- Project Room.
--
-- Project Room (inside Projects)
--   * delivery_projects.client_id and .quotation_id: the client (company wide
--     list) and the main quote a project delivers.
--   * project_billing_schedules.quotation_id and .invoice_id: each payment
--     milestone links straight to its quote and the invoice raised for it.
--   * project_room_files: drawings, BOQ documents, dated site progress photos
--     and other files, kept in the private project-room bucket at
--     <tenant>/<project>/<file>. Each file is internal until someone ticks
--     "Share with client".
--   * project_updates: dated progress notes, shared with the client the same way.
--   Links are checked to stay inside the project's own company.
--
-- One-Link Client Portal
--   * client_portal_links: one row per link, scoped to ONE client and,
--     optionally, ONE of that client's projects, with what it shows (quotes,
--     invoices, milestones, updates), whether the client may approve and sign
--     quotes, and a hard expiry (at most 180 days). The link itself is an
--     HMAC-SHA256 signed token made by the client-link function with the
--     CLIENT_LINK_SECRET secret; the database never holds the token. Revoking
--     sets revoked_at, after which the function answers 410.
--   * client_portal_signatures: the client's approval and typed signature on a
--     quote, with signer name, IP, browser and time, and a SHA-256 of the quote
--     as signed. Written only by the client-link function (service role). The
--     same facts go to the audit log as an ESIGN row.
--
-- Who: admins, managers and Sales (Sales only for clients and projects they
-- can see under the Sales lockdown). Staff and viewers cannot share.
--
-- Needs: 20261332090000 (Sales lockdown helpers), 20261373090000.
-- Safe to re-run. No existing data changes.
--
-- To reverse:
--   drop table if exists public.client_portal_signatures, public.client_portal_links,
--     public.project_updates, public.project_room_files;
--   alter table public.delivery_projects drop column if exists client_id, drop column if exists quotation_id;
--   alter table public.project_billing_schedules drop column if exists quotation_id, drop column if exists invoice_id;

set client_min_messages = warning;

do $$
begin
  if to_regprocedure('public.rr_sales_project_ids()') is null then
    raise exception 'Run 20261332090000_sales_own_clients.sql first.';
  end if;
  if to_regprocedure('public.rr_offboard_member(uuid, text, uuid)') is null then
    raise exception 'Run 20261373090000_account_trust.sql first.';
  end if;
end $$;

------------------------------------------------------------
-- 1. Who may work on a project or share a client
------------------------------------------------------------
create or replace function public.rr_can_use_project(p_project uuid)
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select exists (
    select 1 from public.delivery_projects p
    where p.id = p_project
      and p.tenant_id = public.rr_my_tenant_id()
      and public.rr_is_staff()
      and (not public.rr_sales_locked() or p.id = any (public.rr_sales_project_ids()))
  )
$$;
revoke all on function public.rr_can_use_project(uuid) from public, anon;
grant execute on function public.rr_can_use_project(uuid) to authenticated;

create or replace function public.rr_can_share_client(p_client uuid)
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select exists (
    select 1 from public.clients c
    where c.id = p_client
      and c.tenant_id = public.rr_my_tenant_id()
      and public.rr_is_staff()
      and (not public.rr_sales_locked() or c.id = any (public.rr_sales_client_ids()))
  )
$$;
revoke all on function public.rr_can_share_client(uuid) from public, anon;
grant execute on function public.rr_can_share_client(uuid) to authenticated;

------------------------------------------------------------
-- 2. Projects: client, quote, milestone links
------------------------------------------------------------
alter table public.delivery_projects add column if not exists client_id uuid references public.clients (id) on delete set null;
alter table public.delivery_projects add column if not exists quotation_id uuid references public.quotations (id) on delete set null;
alter table public.delivery_projects add column if not exists site_location text not null default '';
create index if not exists delivery_projects_client_idx on public.delivery_projects (client_id) where client_id is not null;

alter table public.project_billing_schedules add column if not exists quotation_id uuid references public.quotations (id) on delete set null;
alter table public.project_billing_schedules add column if not exists invoice_id uuid references public.invoices (id) on delete set null;
create index if not exists project_billing_schedules_invoice_idx on public.project_billing_schedules (invoice_id) where invoice_id is not null;

-- Every link stays inside the project's own company.
create or replace function public.rr_project_links_check()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  t uuid;
begin
  if tg_table_name = 'delivery_projects' then
    t := new.tenant_id;
  else
    select p.tenant_id into t from public.delivery_projects p where p.id = new.project_id;
    if t is null then
      raise exception 'Unknown project';
    end if;
    new.tenant_id := t;
  end if;
  -- Nested ifs: plpgsql may read both sides of an AND, and each table has its own columns.
  if tg_table_name = 'delivery_projects' then
    if new.client_id is not null
       and not exists (select 1 from public.clients c where c.id = new.client_id and c.tenant_id = t) then
      raise exception 'That client is not in this workspace' using errcode = '23514';
    end if;
  end if;
  if new.quotation_id is not null
     and not exists (select 1 from public.quotations q where q.id = new.quotation_id and q.tenant_id = t) then
    raise exception 'That quote is not in this workspace' using errcode = '23514';
  end if;
  if tg_table_name = 'project_billing_schedules' then
    if new.invoice_id is not null
       and not exists (select 1 from public.invoices i where i.id = new.invoice_id and i.tenant_id = t) then
      raise exception 'That invoice is not in this workspace' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists rr_project_links_check on public.delivery_projects;
create trigger rr_project_links_check before insert or update of client_id, quotation_id, tenant_id on public.delivery_projects
  for each row execute function public.rr_project_links_check();
drop trigger if exists rr_project_links_check on public.project_billing_schedules;
create trigger rr_project_links_check before insert or update of quotation_id, invoice_id, project_id, tenant_id on public.project_billing_schedules
  for each row execute function public.rr_project_links_check();

------------------------------------------------------------
-- 3. Project Room: files and updates
------------------------------------------------------------
create table if not exists public.project_room_files (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade
    default 'a0000000-0000-4000-8000-000000000001'::uuid,
  project_id uuid not null references public.delivery_projects (id) on delete cascade,
  kind text not null check (kind in ('drawing', 'boq', 'photo', 'document')),
  title text not null default '' check (length(title) <= 200),
  revision text not null default '' check (length(revision) <= 40),
  caption text not null default '' check (length(caption) <= 1000),
  taken_on date,
  storage_path text not null check (length(storage_path) <= 400),
  file_name text not null default '' check (length(file_name) <= 200),
  mime_type text not null default '' check (length(mime_type) <= 100),
  size_bytes bigint not null default 0 check (size_bytes >= 0 and size_bytes <= 26214400),
  shared_with_client boolean not null default false,
  uploaded_by uuid references public.app_users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint project_room_files_path check (storage_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[^/]+$'),
  constraint project_room_files_photo_date check (kind <> 'photo' or taken_on is not null)
);
create index if not exists project_room_files_project_idx on public.project_room_files (project_id, kind, taken_on desc) where deleted_at is null;

create table if not exists public.project_updates (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade
    default 'a0000000-0000-4000-8000-000000000001'::uuid,
  project_id uuid not null references public.delivery_projects (id) on delete cascade,
  update_date date not null default current_date,
  title text not null check (length(title) between 1 and 200),
  body text not null default '' check (length(body) <= 5000),
  progress_pct numeric(5, 2) check (progress_pct is null or (progress_pct >= 0 and progress_pct <= 100)),
  shared_with_client boolean not null default false,
  created_by uuid references public.app_users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists project_updates_project_idx on public.project_updates (project_id, update_date desc) where deleted_at is null;

-- tenant_id always follows the project; the storage path must be under it.
create or replace function public.rr_project_room_stamp()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  t uuid;
begin
  select p.tenant_id into t from public.delivery_projects p where p.id = new.project_id;
  if t is null then
    raise exception 'Unknown project';
  end if;
  new.tenant_id := t;
  new.updated_at := now();
  if tg_table_name = 'project_room_files' then
    if split_part(new.storage_path, '/', 1) || '/' || split_part(new.storage_path, '/', 2) <> t::text || '/' || new.project_id::text then
      raise exception 'The file must be stored under this project' using errcode = '23514';
    end if;
  end if;
  if tg_op = 'INSERT' then
    if tg_table_name = 'project_room_files' then
      new.uploaded_by := coalesce(new.uploaded_by, public.rr_current_user_id());
    else
      new.created_by := coalesce(new.created_by, public.rr_current_user_id());
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists rr_project_room_stamp on public.project_room_files;
create trigger rr_project_room_stamp before insert or update on public.project_room_files
  for each row execute function public.rr_project_room_stamp();
drop trigger if exists rr_project_room_stamp on public.project_updates;
create trigger rr_project_room_stamp before insert or update on public.project_updates
  for each row execute function public.rr_project_room_stamp();

alter table public.project_room_files enable row level security;
alter table public.project_updates enable row level security;
revoke all on public.project_room_files, public.project_updates from anon, authenticated;
grant select, insert, update on public.project_room_files, public.project_updates to authenticated;

do $$
declare
  t text;
begin
  foreach t in array array['project_room_files', 'project_updates'] loop
    execute format('drop policy if exists "Tenant isolation" on public.%I', t);
    execute format('create policy "Tenant isolation" on public.%I as restrictive for all to authenticated
      using (public.rr_same_tenant(tenant_id)) with check (public.rr_same_tenant(tenant_id))', t);
    execute format('drop policy if exists "Project team reads" on public.%I', t);
    execute format('create policy "Project team reads" on public.%I for select to authenticated
      using (public.rr_can_use_project(project_id))', t);
    execute format('drop policy if exists "Project team adds" on public.%I', t);
    execute format('create policy "Project team adds" on public.%I for insert to authenticated
      with check (public.rr_can_use_project(project_id))', t);
    execute format('drop policy if exists "Project team edits" on public.%I', t);
    execute format('create policy "Project team edits" on public.%I for update to authenticated
      using (public.rr_can_use_project(project_id)) with check (public.rr_can_use_project(project_id))', t);
    execute format('drop policy if exists "Staff full access" on public.%I', t);
    execute format('drop policy if exists "Viewers read" on public.%I', t);
    execute format('drop trigger if exists rr_audit on public.%I', t);
    execute format('create trigger rr_audit after insert or update or delete on public.%I
      for each row execute function public.rr_audit_trigger()', t);
  end loop;
end $$;

-- Storage: project-room (private). <tenant>/<project>/<file>
do $$
begin
  if to_regclass('storage.buckets') is null or to_regclass('storage.objects') is null then
    raise notice 'No Supabase Storage here: skipping the project-room bucket.';
    return;
  end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('project-room', 'project-room', false, 26214400,
          array['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic',
                'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel',
                'text/csv', 'image/vnd.dwg', 'application/acad', 'application/dxf', 'application/octet-stream'])
  on conflict (id) do update set public = false, file_size_limit = 26214400,
    allowed_mime_types = excluded.allowed_mime_types;

  drop policy if exists "Project room: team reads" on storage.objects;
  create policy "Project room: team reads" on storage.objects for select to authenticated
    using (
      bucket_id = 'project-room'
      and split_part(name, '/', 1) = public.rr_my_tenant_id()::text
      and split_part(name, '/', 2) ~ '^[0-9a-f-]{36}$'
      and public.rr_can_use_project(split_part(name, '/', 2)::uuid)
    );
  drop policy if exists "Project room: team adds" on storage.objects;
  create policy "Project room: team adds" on storage.objects for insert to authenticated
    with check (
      bucket_id = 'project-room'
      and split_part(name, '/', 1) = public.rr_my_tenant_id()::text
      and split_part(name, '/', 2) ~ '^[0-9a-f-]{36}$'
      and public.rr_can_use_project(split_part(name, '/', 2)::uuid)
    );
end $$;

------------------------------------------------------------
-- 4. One-Link Client Portal
------------------------------------------------------------
create table if not exists public.client_portal_links (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade
    default 'a0000000-0000-4000-8000-000000000001'::uuid,
  client_id uuid not null references public.clients (id) on delete cascade,
  project_id uuid references public.delivery_projects (id) on delete cascade,
  label text not null default '' check (length(label) <= 120),
  show_quotes boolean not null default true,
  show_invoices boolean not null default true,
  show_milestones boolean not null default true,
  show_updates boolean not null default true,
  allow_approve boolean not null default true,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  revoked_by uuid references public.app_users (id) on delete set null,
  created_by uuid references public.app_users (id) on delete set null,
  created_at timestamptz not null default now(),
  last_opened_at timestamptz,
  open_count int not null default 0,
  constraint client_portal_links_expiry check (expires_at > created_at and expires_at <= created_at + interval '181 days')
);
create index if not exists client_portal_links_client_idx on public.client_portal_links (tenant_id, client_id, created_at desc);
create index if not exists client_portal_links_project_idx on public.client_portal_links (project_id) where project_id is not null;

create table if not exists public.client_portal_signatures (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  link_id uuid not null references public.client_portal_links (id) on delete restrict,
  quotation_id uuid not null references public.quotations (id) on delete restrict,
  quote_reference text not null default '',
  quote_amount numeric(14, 2) not null default 0,
  quote_currency text not null default 'AED',
  quote_sha256 text not null check (quote_sha256 ~ '^[0-9a-f]{64}$'),
  signer_name text not null check (length(signer_name) between 2 and 200),
  signer_title text not null default '' check (length(signer_title) <= 120),
  signer_email text not null default '' check (length(signer_email) <= 254),
  typed_signature text not null check (length(typed_signature) between 2 and 200),
  signed_ip text not null default '' check (length(signed_ip) <= 64),
  user_agent text not null default '' check (length(user_agent) <= 400),
  signed_at timestamptz not null default now(),
  unique (quotation_id)
);
create index if not exists client_portal_signatures_link_idx on public.client_portal_signatures (link_id);

-- tenant_id follows the client; a project must belong to the same client.
create or replace function public.rr_portal_link_stamp()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  t uuid;
  pc uuid;
  pt uuid;
begin
  select c.tenant_id into t from public.clients c where c.id = new.client_id;
  if t is null then
    raise exception 'Unknown client';
  end if;
  new.tenant_id := t;
  if new.project_id is not null then
    select p.tenant_id, p.client_id into pt, pc from public.delivery_projects p where p.id = new.project_id;
    if pt is distinct from t or pc is distinct from new.client_id then
      raise exception 'That project is not this client''s. Set the client on the project first.' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists rr_portal_link_stamp on public.client_portal_links;
create trigger rr_portal_link_stamp before insert or update of client_id, project_id, tenant_id on public.client_portal_links
  for each row execute function public.rr_portal_link_stamp();

alter table public.client_portal_links enable row level security;
alter table public.client_portal_signatures enable row level security;
revoke all on public.client_portal_links, public.client_portal_signatures from anon, authenticated;
grant select on public.client_portal_links, public.client_portal_signatures to authenticated;

do $$
declare
  t text;
begin
  foreach t in array array['client_portal_links', 'client_portal_signatures'] loop
    execute format('drop policy if exists "Tenant isolation" on public.%I', t);
    execute format('create policy "Tenant isolation" on public.%I as restrictive for all to authenticated
      using (public.rr_same_tenant(tenant_id)) with check (public.rr_same_tenant(tenant_id))', t);
    execute format('drop policy if exists "Staff full access" on public.%I', t);
    execute format('drop policy if exists "Viewers read" on public.%I', t);
  end loop;
end $$;
drop policy if exists "Sharers read links" on public.client_portal_links;
create policy "Sharers read links" on public.client_portal_links for select to authenticated
  using (public.rr_can_share_client(client_id) and (project_id is null or public.rr_can_use_project(project_id)));
drop policy if exists "Sharers read signatures" on public.client_portal_signatures;
create policy "Sharers read signatures" on public.client_portal_signatures for select to authenticated
  using (exists (select 1 from public.client_portal_links l where l.id = link_id
                 and public.rr_can_share_client(l.client_id)));

drop trigger if exists rr_audit on public.client_portal_signatures;
create trigger rr_audit after insert or update or delete on public.client_portal_signatures
  for each row execute function public.rr_audit_trigger();

-- Make a link (the client-link function signs it). Days 1 to 180.
create or replace function public.rr_client_link_create(
  p_client uuid,
  p_project uuid default null,
  p_days int default 30,
  p_label text default '',
  p_show_quotes boolean default true,
  p_show_invoices boolean default true,
  p_show_milestones boolean default true,
  p_show_updates boolean default true,
  p_allow_approve boolean default true
)
returns public.client_portal_links
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  l public.client_portal_links;
begin
  if not public.rr_can_share_client(p_client) then
    raise exception 'You cannot share this client' using errcode = '42501';
  end if;
  if p_project is not null and not public.rr_can_use_project(p_project) then
    raise exception 'You cannot share this project' using errcode = '42501';
  end if;
  if coalesce(p_days, 0) < 1 or p_days > 180 then
    raise exception 'A link lasts 1 to 180 days' using errcode = '22023';
  end if;
  if not (coalesce(p_show_quotes, false) or coalesce(p_show_invoices, false)
          or coalesce(p_show_milestones, false) or coalesce(p_show_updates, false)) then
    raise exception 'Choose at least one thing to show' using errcode = '22023';
  end if;
  insert into public.client_portal_links (client_id, project_id, label, show_quotes, show_invoices, show_milestones,
                                          show_updates, allow_approve, expires_at, created_by)
  values (p_client, p_project, left(trim(coalesce(p_label, '')), 120), coalesce(p_show_quotes, true), coalesce(p_show_invoices, true),
          coalesce(p_show_milestones, true), coalesce(p_show_updates, true), coalesce(p_allow_approve, true) and coalesce(p_show_quotes, true),
          now() + make_interval(days => p_days), public.rr_current_user_id())
  returning * into l;
  insert into public.audit_log (tenant_id, table_name, operation, row_id, actor_email, changed_fields, new_data)
  values (l.tenant_id, 'client_portal_links', 'PORTAL', l.id::text, coalesce(public.rr_current_email(), 'system'),
          array['link_created'], jsonb_build_object('event', 'link_created', 'client_id', l.client_id, 'project_id', l.project_id,
            'expires_at', l.expires_at, 'allow_approve', l.allow_approve));
  return l;
end;
$$;
revoke all on function public.rr_client_link_create(uuid, uuid, int, text, boolean, boolean, boolean, boolean, boolean) from public, anon;
grant execute on function public.rr_client_link_create(uuid, uuid, int, text, boolean, boolean, boolean, boolean, boolean) to authenticated;

create or replace function public.rr_client_link_revoke(p_link uuid)
returns public.client_portal_links
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  l public.client_portal_links;
begin
  select * into l from public.client_portal_links x where x.id = p_link and x.tenant_id = public.rr_my_tenant_id();
  if l.id is null or not public.rr_can_share_client(l.client_id) then
    raise exception 'No such link' using errcode = 'P0002';
  end if;
  if l.revoked_at is null then
    update public.client_portal_links set revoked_at = now(), revoked_by = public.rr_current_user_id()
      where id = l.id returning * into l;
    insert into public.audit_log (tenant_id, table_name, operation, row_id, actor_email, changed_fields, new_data)
    values (l.tenant_id, 'client_portal_links', 'PORTAL', l.id::text, coalesce(public.rr_current_email(), 'system'),
            array['link_revoked'], jsonb_build_object('event', 'link_revoked', 'client_id', l.client_id, 'project_id', l.project_id));
  end if;
  return l;
end;
$$;
revoke all on function public.rr_client_link_revoke(uuid) from public, anon;
grant execute on function public.rr_client_link_revoke(uuid) to authenticated;

comment on table public.client_portal_links is
  'Phase 1B: one-link client portal. Signed token made by the client-link function (CLIENT_LINK_SECRET); one client, optionally one project.';
comment on table public.client_portal_signatures is
  'Phase 1B: client quote approvals with typed signature, signer name, IP and time. Service role writes only.';

notify pgrst, 'reload schema';
