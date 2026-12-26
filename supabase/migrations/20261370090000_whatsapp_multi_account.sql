-- HighMast: several WhatsApp Business numbers per tenant, company or personal,
-- connected by Meta Embedded Signup (v4) or by hand, with WhatsApp Business app
-- Coexistence (chats keep working on the phone and sync both ways).
--
--   tenant_whatsapp_configs   now ONE ROW PER CONNECTED NUMBER (was one per tenant).
--                             scope 'company' (a shared company number) or 'user'
--                             (a person's own number, owner_user_id). Sealed
--                             columns (access_token, app_secret,
--                             webhook_verify_token, registration_pin) still have
--                             no grant at all. phone_number_id stays globally
--                             unique, so a number can never sit in two workspaces.
--   whatsapp_account_members  which people may read and reply on a company number.
--                             A company number with no members is open to all
--                             staff of the tenant (the behaviour before this change).
--   whatsapp_messages         + account_id (which business number), source
--                             (cloud_api, business_app, history, wa_me), BSUID,
--                             edit and delete marks, is_history.
--   whatsapp_app_contacts     the phone app's address book (Coexistence sync).
--   whatsapp_signup_sessions  short lived Embedded Signup state (one time nonce).
--                             Edge Functions only, no grant to signed-in people.
--
-- Who reads a number and its chats (rr_wa_can_read_account):
--   company number: admins; staff when it has no members; members otherwise.
--   personal number: its owner; admins only when the owner chose 'admins_read'.
--   viewers: nothing. The AI connector (MCP keys): nothing.
--
-- Owner removal: owner_user_id references app_users ON DELETE CASCADE, so a
-- personal number goes with its owner (only personal rows have an owner, so
-- company numbers are never touched). Its messages keep their rows with
-- account_id set to null and are then readable by admins only. People are
-- normally deactivated rather than deleted, and a deactivated person reads nothing.
--
-- Safe to re-run: every step checks before it changes anything, and the
-- backfill only runs in the run that adds the new columns.
--
-- To reverse (loses the multi number data):
--   drop table if exists public.whatsapp_signup_sessions, public.whatsapp_app_contacts, public.whatsapp_account_members;
--   drop function if exists public.rr_wa_can_read_account(uuid), public.rr_wa_can_use_account(uuid), public.rr_wa_apply_contacts(uuid, jsonb);
--   then drop the added columns and restore the unique (tenant_id) constraint.

set client_min_messages = warning;

-- ---------------------------------------------------------------- 1. accounts
do $$
declare
  first_run boolean := not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'tenant_whatsapp_configs' and column_name = 'status'
  );
  c record;
begin
  alter table public.tenant_whatsapp_configs
    add column if not exists scope text not null default 'company',
    add column if not exists owner_user_id uuid references public.app_users (id) on delete cascade,
    add column if not exists connection_method text not null default 'manual',
    add column if not exists onboarding_type text not null default 'cloud_api',
    add column if not exists is_on_biz_app boolean not null default false,
    add column if not exists platform_type text not null default '',
    add column if not exists meta_business_id text not null default '',
    add column if not exists verified_name text not null default '',
    add column if not exists label text not null default '',
    add column if not exists admin_visibility text not null default 'owner_only',
    add column if not exists contacts_sync_requested_at timestamptz,
    add column if not exists contacts_sync_request_id text not null default '',
    add column if not exists history_sync_requested_at timestamptz,
    add column if not exists history_sync_request_id text not null default '',
    add column if not exists history_sync_progress int not null default 0,
    add column if not exists history_shared boolean,
    add column if not exists sync_deadline_at timestamptz,
    add column if not exists status text not null default 'connected',
    add column if not exists disconnected_at timestamptz,
    add column if not exists disconnection_reason text not null default '',
    add column if not exists token_expires_at timestamptz,
    add column if not exists registration_pin text;

  -- Backfill, only in the run that added the columns: every old row is the
  -- tenant's manual company number (the defaults above), connected when active.
  if first_run then
    update public.tenant_whatsapp_configs
       set status = case when is_active then 'connected' else 'disconnected' end,
           disconnected_at = case when is_active then null else updated_at end
     where scope = 'company';
  end if;

  -- One row per number: drop the old UNIQUE (tenant_id), whatever its name.
  for c in
    select con.conname
      from pg_constraint con
      join pg_attribute att on att.attrelid = con.conrelid and att.attnum = any (con.conkey)
     where con.conrelid = 'public.tenant_whatsapp_configs'::regclass
       and con.contype = 'u'
       and array_length(con.conkey, 1) = 1
       and att.attname = 'tenant_id'
  loop
    execute format('alter table public.tenant_whatsapp_configs drop constraint %I', c.conname);
  end loop;

  -- Embedded Signup rows use the platform app secret and verify token (Edge
  -- secrets), so these are empty for them. A disconnected number keeps its row
  -- (and its conversations) but its sealed token is deleted.
  alter table public.tenant_whatsapp_configs alter column access_token drop not null;
  alter table public.tenant_whatsapp_configs alter column app_secret drop not null;
  alter table public.tenant_whatsapp_configs alter column webhook_verify_token drop not null;
end $$;

create index if not exists tenant_whatsapp_configs_tenant on public.tenant_whatsapp_configs (tenant_id);
create unique index if not exists tenant_whatsapp_configs_phone on public.tenant_whatsapp_configs (phone_number_id);
create index if not exists tenant_whatsapp_configs_waba on public.tenant_whatsapp_configs (waba_id) where waba_id <> '';
create index if not exists tenant_whatsapp_configs_owner on public.tenant_whatsapp_configs (owner_user_id) where owner_user_id is not null;

-- Checks (named, replaced on every run so the rule is always the latest).
do $$
declare
  c record;
begin
  -- The old inline CHECKs on the three sealed columns become "null or sealed".
  for c in
    select con.conname
      from pg_constraint con
     where con.conrelid = 'public.tenant_whatsapp_configs'::regclass
       and con.contype = 'c'
       and con.conname in (
         'tenant_whatsapp_configs_access_token_check',
         'tenant_whatsapp_configs_app_secret_check',
         'tenant_whatsapp_configs_webhook_verify_token_check'
       )
  loop
    execute format('alter table public.tenant_whatsapp_configs drop constraint %I', c.conname);
  end loop;

  alter table public.tenant_whatsapp_configs drop constraint if exists twc_access_token_sealed;
  alter table public.tenant_whatsapp_configs add constraint twc_access_token_sealed
    check (access_token is null or access_token like 'hmgcm:v1:%');
  alter table public.tenant_whatsapp_configs drop constraint if exists twc_app_secret_sealed;
  alter table public.tenant_whatsapp_configs add constraint twc_app_secret_sealed
    check (app_secret is null or app_secret like 'hmgcm:v1:%');
  alter table public.tenant_whatsapp_configs drop constraint if exists twc_verify_token_sealed;
  alter table public.tenant_whatsapp_configs add constraint twc_verify_token_sealed
    check (webhook_verify_token is null or webhook_verify_token like 'hmgcm:v1:%');
  alter table public.tenant_whatsapp_configs drop constraint if exists twc_registration_pin_sealed;
  alter table public.tenant_whatsapp_configs add constraint twc_registration_pin_sealed
    check (registration_pin is null or registration_pin like 'hmgcm:v1:%');

  alter table public.tenant_whatsapp_configs drop constraint if exists twc_scope;
  alter table public.tenant_whatsapp_configs add constraint twc_scope check (scope in ('company', 'user'));
  alter table public.tenant_whatsapp_configs drop constraint if exists twc_scope_owner;
  alter table public.tenant_whatsapp_configs add constraint twc_scope_owner
    check ((scope = 'user' and owner_user_id is not null) or (scope = 'company' and owner_user_id is null));
  alter table public.tenant_whatsapp_configs drop constraint if exists twc_connection_method;
  alter table public.tenant_whatsapp_configs add constraint twc_connection_method
    check (connection_method in ('manual', 'embedded_signup'));
  alter table public.tenant_whatsapp_configs drop constraint if exists twc_onboarding_type;
  alter table public.tenant_whatsapp_configs add constraint twc_onboarding_type
    check (onboarding_type in ('cloud_api', 'coexistence'));
  alter table public.tenant_whatsapp_configs drop constraint if exists twc_admin_visibility;
  alter table public.tenant_whatsapp_configs add constraint twc_admin_visibility
    check (admin_visibility in ('owner_only', 'admins_read'));
  alter table public.tenant_whatsapp_configs drop constraint if exists twc_status;
  alter table public.tenant_whatsapp_configs add constraint twc_status
    check (status in ('connected', 'needs_attention', 'disconnected', 'offboarded'));
  alter table public.tenant_whatsapp_configs drop constraint if exists twc_history_progress;
  alter table public.tenant_whatsapp_configs add constraint twc_history_progress
    check (history_sync_progress between 0 and 100);
  -- An active number always has a token. A manual number that is active also
  -- has its own app secret and verify token (it signs its own ?tenant= webhook).
  alter table public.tenant_whatsapp_configs drop constraint if exists twc_active_has_token;
  alter table public.tenant_whatsapp_configs add constraint twc_active_has_token
    check (not is_active or access_token is not null);
  alter table public.tenant_whatsapp_configs drop constraint if exists twc_manual_has_secrets;
  alter table public.tenant_whatsapp_configs add constraint twc_manual_has_secrets
    check (connection_method <> 'manual' or not is_active or (app_secret is not null and webhook_verify_token is not null));
  alter table public.tenant_whatsapp_configs drop constraint if exists twc_label_len;
  alter table public.tenant_whatsapp_configs add constraint twc_label_len check (length(label) <= 80);
end $$;

-- ---------------------------------------------------------------- 2. members of a company number
create table if not exists public.whatsapp_account_members (
  account_id uuid not null references public.tenant_whatsapp_configs (id) on delete cascade,
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  user_id uuid not null references public.app_users (id) on delete cascade,
  can_send boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (account_id, user_id)
);
create index if not exists whatsapp_account_members_user on public.whatsapp_account_members (user_id);

-- tenant_id always follows the number's tenant (never what a caller sends).
create or replace function public.rr_wa_member_tenant()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  select a.tenant_id into new.tenant_id from public.tenant_whatsapp_configs a where a.id = new.account_id;
  if new.tenant_id is null then
    raise exception 'Unknown WhatsApp number';
  end if;
  if not exists (select 1 from public.app_users u where u.id = new.user_id and u.tenant_id = new.tenant_id) then
    raise exception 'That person is not in this workspace';
  end if;
  return new;
end;
$$;
revoke all on function public.rr_wa_member_tenant() from public, anon, authenticated;
drop trigger if exists rr_wa_member_tenant on public.whatsapp_account_members;
create trigger rr_wa_member_tenant before insert or update on public.whatsapp_account_members
  for each row execute function public.rr_wa_member_tenant();

-- ---------------------------------------------------------------- 3. who may read / send on a number
-- security definer: reads the account and member rows without the caller's RLS
-- (no recursion), and always checks the caller's own tenant and role.
create or replace function public.rr_wa_can_read_account(p_account uuid)
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select coalesce((
    select case
      when public.rr_current_role() is null or public.rr_current_role() = 'viewer' then false
      when a.scope = 'user' then
        a.owner_user_id = public.rr_current_user_id()
        or (a.admin_visibility = 'admins_read' and public.rr_is_admin())
      when public.rr_is_admin() then true
      when exists (select 1 from public.whatsapp_account_members m where m.account_id = a.id) then
        exists (select 1 from public.whatsapp_account_members m where m.account_id = a.id and m.user_id = public.rr_current_user_id())
      else public.rr_is_staff()
    end
    from public.tenant_whatsapp_configs a
    where a.id = p_account
      and a.tenant_id = public.rr_my_tenant_id()
  ), false)
$$;

create or replace function public.rr_wa_can_use_account(p_account uuid)
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select coalesce((
    select case
      when public.rr_current_role() is null or public.rr_current_role() = 'viewer' then false
      when a.scope = 'user' then a.owner_user_id = public.rr_current_user_id()
      when public.rr_is_admin() then true
      when exists (select 1 from public.whatsapp_account_members m where m.account_id = a.id) then
        exists (select 1 from public.whatsapp_account_members m where m.account_id = a.id and m.user_id = public.rr_current_user_id() and m.can_send)
      else public.rr_is_staff()
    end
    from public.tenant_whatsapp_configs a
    where a.id = p_account
      and a.tenant_id = public.rr_my_tenant_id()
  ), false)
$$;
revoke all on function public.rr_wa_can_read_account(uuid) from public, anon;
revoke all on function public.rr_wa_can_use_account(uuid) from public, anon;
grant execute on function public.rr_wa_can_read_account(uuid) to authenticated;
grant execute on function public.rr_wa_can_use_account(uuid) to authenticated;

-- Account rows: metadata only, and only the numbers the caller may read.
alter table public.tenant_whatsapp_configs enable row level security;
revoke all on public.tenant_whatsapp_configs from anon, authenticated;
grant select (id, tenant_id, phone_number_id, waba_id, display_phone, token_last4, is_active, last_tested_at,
  last_test_status, last_test_message, last_webhook_at, created_by, created_at, updated_at,
  scope, owner_user_id, connection_method, onboarding_type, is_on_biz_app, platform_type, meta_business_id,
  verified_name, label, admin_visibility, contacts_sync_requested_at, history_sync_requested_at,
  history_sync_progress, history_shared, sync_deadline_at, status, disconnected_at, disconnection_reason,
  token_expires_at)
  on public.tenant_whatsapp_configs to authenticated;
drop policy if exists "Admins read" on public.tenant_whatsapp_configs;
drop policy if exists "Read usable numbers" on public.tenant_whatsapp_configs;
create policy "Read usable numbers" on public.tenant_whatsapp_configs for select to authenticated
  using (public.rr_wa_can_read_account(id));

alter table public.whatsapp_account_members enable row level security;
revoke all on public.whatsapp_account_members from anon, authenticated;
grant select on public.whatsapp_account_members to authenticated;
drop policy if exists "Tenant isolation" on public.whatsapp_account_members;
create policy "Tenant isolation" on public.whatsapp_account_members as restrictive for all to authenticated
  using (public.rr_same_tenant(tenant_id)) with check (public.rr_same_tenant(tenant_id));
drop policy if exists "Admins and the member read" on public.whatsapp_account_members;
create policy "Admins and the member read" on public.whatsapp_account_members for select to authenticated
  using (public.rr_is_admin() or user_id = public.rr_current_user_id());

-- ---------------------------------------------------------------- 4. messages
alter table public.whatsapp_messages
  add column if not exists account_id uuid references public.tenant_whatsapp_configs (id) on delete set null,
  add column if not exists source text not null default 'cloud_api',
  add column if not exists contact_user_id text not null default '',
  add column if not exists edited_at timestamptz,
  add column if not exists revoked_at timestamptz,
  add column if not exists original_body_text text not null default '',
  add column if not exists is_history boolean not null default false;

do $$
begin
  alter table public.whatsapp_messages drop constraint if exists whatsapp_messages_contact_phone_check;
  alter table public.whatsapp_messages drop constraint if exists wam_contact;
  -- Meta may leave the phone out for people who use a WhatsApp username; the
  -- business scoped user ID (BSUID) is then the contact.
  alter table public.whatsapp_messages add constraint wam_contact
    check (contact_phone ~ '^[0-9]{6,15}$' or (contact_phone = '' and contact_user_id <> ''));
  alter table public.whatsapp_messages drop constraint if exists wam_source;
  alter table public.whatsapp_messages add constraint wam_source
    check (source in ('cloud_api', 'business_app', 'history', 'wa_me'));
  alter table public.whatsapp_messages drop constraint if exists wam_contact_user_len;
  alter table public.whatsapp_messages add constraint wam_contact_user_len check (length(contact_user_id) <= 128);
  alter table public.whatsapp_messages drop constraint if exists wam_original_len;
  alter table public.whatsapp_messages add constraint wam_original_len check (length(original_body_text) <= 4096);
end $$;

-- Backfill: a tenant's Cloud API messages belong to its one old number. wa.me
-- rows keep account_id null. Both statements change nothing on a second run.
update public.whatsapp_messages m
   set account_id = a.id
  from public.tenant_whatsapp_configs a
 where m.account_id is null
   and m.channel = 'cloud_api'
   and a.tenant_id = m.tenant_id
   and a.scope = 'company'
   and a.connection_method = 'manual'
   and (select count(*) from public.tenant_whatsapp_configs x where x.tenant_id = m.tenant_id) = 1;
update public.whatsapp_messages set source = 'wa_me' where channel = 'wa_me' and source <> 'wa_me';

create index if not exists whatsapp_messages_account_idx on public.whatsapp_messages (tenant_id, account_id, contact_phone, created_at desc);
create index if not exists whatsapp_messages_contact_user_idx on public.whatsapp_messages (tenant_id, account_id, contact_user_id) where contact_user_id <> '';
-- A full (not partial) unique index, so the webhook can upsert with
-- "on conflict (tenant_id, wa_message_id) do nothing". Null ids never clash.
create unique index if not exists whatsapp_messages_tenant_wamid_uq on public.whatsapp_messages (tenant_id, wa_message_id);

-- wa.me rows are always source 'wa_me' (older app builds do not send it).
create or replace function public.rr_wa_message_source()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.channel = 'wa_me' then
    new.source := 'wa_me';
  elsif new.source = 'wa_me' then
    new.source := 'cloud_api';
  end if;
  return new;
end;
$$;
revoke all on function public.rr_wa_message_source() from public, anon, authenticated;
drop trigger if exists rr_wa_message_source on public.whatsapp_messages;
create trigger rr_wa_message_source before insert or update of channel, source on public.whatsapp_messages
  for each row execute function public.rr_wa_message_source();

alter table public.whatsapp_messages enable row level security;
revoke all on public.whatsapp_messages from anon, authenticated;
grant select, insert on public.whatsapp_messages to authenticated;
drop policy if exists "Staff read" on public.whatsapp_messages;
drop policy if exists "Read messages of usable numbers" on public.whatsapp_messages;
create policy "Read messages of usable numbers" on public.whatsapp_messages for select to authenticated
  using (
    case
      when account_id is not null then public.rr_wa_can_read_account(account_id)
      -- wa.me touchpoints (no business number): all staff, as before.
      when channel = 'wa_me' then public.rr_is_staff()
      -- Cloud API rows whose number was removed: admins only.
      else public.rr_is_admin()
    end
  );
-- The only row a person writes: "I opened WhatsApp to this client" (wa.me).
drop policy if exists "Staff log wa.me touchpoints" on public.whatsapp_messages;
create policy "Staff log wa.me touchpoints" on public.whatsapp_messages for insert to authenticated
  with check (
    public.rr_is_staff()
    and channel = 'wa_me'
    and direction = 'outbound'
    and status = 'sent'
    and wa_message_id is null
    and account_id is null
    and is_history = false
    and user_id = public.rr_current_user_id()
  );

-- History imports (thousands of old messages) never flood the client timeline.
create or replace function public.rr_whatsapp_timeline()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_account uuid;
  v_email text := '';
  v_what text;
  v_doc text := '';
begin
  if new.client_id is null or coalesce(new.is_history, false) then
    return new;
  end if;
  select c.account_id into v_account from public.clients c
   where c.id = new.client_id and c.tenant_id = new.tenant_id;
  if v_account is null then
    return new;
  end if;
  if new.user_id is not null then
    select coalesce(u.email, '') into v_email from public.app_users u where u.id = new.user_id;
  end if;
  v_what := case
    when new.direction = 'inbound' then 'WhatsApp from client'
    when new.channel = 'wa_me' then 'WhatsApp opened to client'
    when new.source = 'business_app' then 'WhatsApp sent to client from the phone'
    else 'WhatsApp sent to client'
  end;
  if new.doc_ref <> '' then
    v_doc := ' (' || replace(new.doc_type, '_', ' ') || ' ' || new.doc_ref || ')';
  end if;
  insert into public.account_activities (account_id, user_id, user_email, kind, body, tenant_id)
  values (
    v_account, new.user_id, coalesce(v_email, ''), 'note',
    v_what || v_doc || case when new.body_text <> '' then ': ' || left(regexp_replace(new.body_text, '\s+', ' ', 'g'), 160) else '' end,
    new.tenant_id
  );
  return new;
end;
$$;
revoke all on function public.rr_whatsapp_timeline() from public, anon, authenticated;
drop trigger if exists rr_whatsapp_timeline on public.whatsapp_messages;
create trigger rr_whatsapp_timeline after insert on public.whatsapp_messages
  for each row execute function public.rr_whatsapp_timeline();

-- ---------------------------------------------------------------- 5. phone app address book (Coexistence)
create table if not exists public.whatsapp_app_contacts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  account_id uuid not null references public.tenant_whatsapp_configs (id) on delete cascade,
  phone_number text not null default '' check (phone_number = '' or phone_number ~ '^[0-9]{6,15}$'),
  user_id text not null default '' check (length(user_id) <= 128),
  full_name text not null default '' check (length(full_name) <= 200),
  first_name text not null default '' check (length(first_name) <= 200),
  username text not null default '' check (length(username) <= 200),
  removed boolean not null default false,
  updated_at timestamptz not null default now(),
  check (phone_number <> '' or user_id <> '')
);
create unique index if not exists whatsapp_app_contacts_phone on public.whatsapp_app_contacts (account_id, phone_number) where phone_number <> '';
create unique index if not exists whatsapp_app_contacts_bsuid on public.whatsapp_app_contacts (account_id, user_id) where user_id <> '';
create index if not exists whatsapp_app_contacts_tenant on public.whatsapp_app_contacts (tenant_id, phone_number);

alter table public.whatsapp_app_contacts enable row level security;
revoke all on public.whatsapp_app_contacts from anon, authenticated;
grant select on public.whatsapp_app_contacts to authenticated;
drop policy if exists "Tenant isolation" on public.whatsapp_app_contacts;
create policy "Tenant isolation" on public.whatsapp_app_contacts as restrictive for all to authenticated
  using (public.rr_same_tenant(tenant_id)) with check (public.rr_same_tenant(tenant_id));
drop policy if exists "Read contacts of usable numbers" on public.whatsapp_app_contacts;
create policy "Read contacts of usable numbers" on public.whatsapp_app_contacts for select to authenticated
  using (public.rr_wa_can_read_account(account_id));

-- Webhook helper (service role only): add, update or mark removed a batch of
-- contacts for one number in one call. The tenant always comes from the number.
create or replace function public.rr_wa_apply_contacts(p_account uuid, p_contacts jsonb)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant uuid;
  c jsonb;
  v_phone text;
  v_user text;
  v_id uuid;
  n integer := 0;
begin
  select tenant_id into v_tenant from public.tenant_whatsapp_configs where id = p_account;
  if v_tenant is null or jsonb_typeof(p_contacts) <> 'array' then
    return 0;
  end if;
  for c in select * from jsonb_array_elements(p_contacts) loop
    v_phone := regexp_replace(coalesce(c ->> 'phone_number', ''), '\D', '', 'g');
    if v_phone !~ '^[0-9]{6,15}$' then v_phone := ''; end if;
    v_user := left(coalesce(c ->> 'user_id', ''), 128);
    continue when v_phone = '' and v_user = '';
    v_id := null;
    if v_phone <> '' then
      select id into v_id from public.whatsapp_app_contacts where account_id = p_account and phone_number = v_phone;
    end if;
    if v_id is null and v_user <> '' then
      select id into v_id from public.whatsapp_app_contacts where account_id = p_account and user_id = v_user;
    end if;
    if v_id is null then
      insert into public.whatsapp_app_contacts (tenant_id, account_id, phone_number, user_id, full_name, first_name, username, removed)
      values (v_tenant, p_account, v_phone, v_user,
        left(coalesce(c ->> 'full_name', ''), 200), left(coalesce(c ->> 'first_name', ''), 200),
        left(coalesce(c ->> 'username', ''), 200), coalesce((c ->> 'removed')::boolean, false))
      on conflict do nothing;
    else
      update public.whatsapp_app_contacts set
        phone_number = case when v_phone <> '' then v_phone else phone_number end,
        user_id = case when v_user <> '' then v_user else user_id end,
        full_name = case when coalesce(c ->> 'full_name', '') <> '' then left(c ->> 'full_name', 200) else full_name end,
        first_name = case when coalesce(c ->> 'first_name', '') <> '' then left(c ->> 'first_name', 200) else first_name end,
        username = case when coalesce(c ->> 'username', '') <> '' then left(c ->> 'username', 200) else username end,
        removed = coalesce((c ->> 'removed')::boolean, false),
        updated_at = now()
      where id = v_id;
    end if;
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function public.rr_wa_apply_contacts(uuid, jsonb) from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.rr_wa_apply_contacts(uuid, jsonb) to service_role;
  end if;
end $$;

-- ---------------------------------------------------------------- 6. Embedded Signup sessions
create table if not exists public.whatsapp_signup_sessions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  user_id uuid not null references public.app_users (id) on delete cascade,
  scope text not null check (scope in ('company', 'user')),
  nonce_hash text not null check (nonce_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null default (now() + interval '10 minutes'),
  used_at timestamptz,
  created_at timestamptz not null default now()
);
-- A WhatsApp Business Account with several numbers: the person picks one in a
-- second step, so the business token waits here, sealed, for at most 10 minutes.
alter table public.whatsapp_signup_sessions
  add column if not exists pending_access_token text,
  add column if not exists pending_waba_id text not null default '',
  add column if not exists pending_business_id text not null default '',
  add column if not exists pending_finish_event text not null default '';
do $$
begin
  alter table public.whatsapp_signup_sessions drop constraint if exists wss_pending_sealed;
  alter table public.whatsapp_signup_sessions add constraint wss_pending_sealed
    check (pending_access_token is null or pending_access_token like 'hmgcm:v1:%');
end $$;
create unique index if not exists whatsapp_signup_sessions_nonce on public.whatsapp_signup_sessions (nonce_hash);
create index if not exists whatsapp_signup_sessions_user on public.whatsapp_signup_sessions (tenant_id, user_id, created_at desc);
alter table public.whatsapp_signup_sessions enable row level security;
revoke all on public.whatsapp_signup_sessions from anon, authenticated;
drop policy if exists "Tenant isolation" on public.whatsapp_signup_sessions;
create policy "Tenant isolation" on public.whatsapp_signup_sessions as restrictive for all to authenticated
  using (public.rr_same_tenant(tenant_id)) with check (public.rr_same_tenant(tenant_id));

-- ---------------------------------------------------------------- 7. AI never reads, no blanket policies
do $$
declare t text;
begin
  if to_regprocedure('public.rr_mcp_key_id()') is not null then
    foreach t in array array['tenant_whatsapp_configs', 'whatsapp_messages', 'whatsapp_account_members', 'whatsapp_app_contacts', 'whatsapp_signup_sessions'] loop
      execute format('drop policy if exists "AI never reads" on public.%I', t);
      execute format('create policy "AI never reads" on public.%I as restrictive for all to authenticated using (public.rr_mcp_key_id() is null)', t);
    end loop;
  end if;
end $$;

notify pgrst, 'reload schema';

-- Older blanket migrations add "Staff full access" / "Viewers read" on re-run: drop them again.
do $$
declare t text;
begin
  foreach t in array array['tenant_whatsapp_configs', 'whatsapp_messages', 'whatsapp_account_members', 'whatsapp_app_contacts', 'whatsapp_signup_sessions'] loop
    execute format('drop policy if exists "Staff full access" on public.%I', t);
    execute format('drop policy if exists "Viewers read" on public.%I', t);
    execute format('drop policy if exists "Authenticated users full access" on public.%I', t);
  end loop;
end $$;
