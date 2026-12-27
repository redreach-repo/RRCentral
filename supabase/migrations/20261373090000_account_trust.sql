-- HighMast Phase 1B, part 1: enterprise account trust.
--
-- What this adds
--   1. tenant_security_settings.two_step_roles: which roles must finish two
--      step sign in (TOTP). Default admin, manager (Finance) and sales, the
--      same as before. An admin can add staff or viewers, or (not advised)
--      take a role off. The app gate and rr_aal2_ok() both read it.
--   2. Signed-in devices: rr_my_sessions() lists your own sign ins (browser,
--      IP, last active), rr_revoke_my_session() signs one out. Admins revoke
--      a team member's sign ins through offboarding (below). Supabase drops
--      the refresh token with the session row; the short-lived access token
--      in that browser stops working within the hour, and RLS already blocks
--      an offboarded member at once.
--   3. rr_security_event(): the app records two step set up / removal and
--      "signed out other devices" in the audit log (operation SECURITY).
--   4. rr_offboard_member(): instant offboarding. In one transaction it
--      optionally hands their clients over (the existing leaver steps,
--      rr_offboard_user), revokes their AI keys, turns the member off (every RLS policy stops matching them at once), takes
--      away WhatsApp send rights on every company number, turns off their
--      personal WhatsApp numbers, unlinks their Telegram account, deletes
--      their signed-in sessions, and writes one OFFBOARD audit row.
--      rr_restore_member() turns a member back on (sends stay off until an
--      admin gives them again).
--   5. audit_log.operation allows SECURITY, OFFBOARD, ESIGN and PORTAL, and
--      audit triggers on WhatsApp/Telegram permission tables and expense
--      claims, so the Audit and Compliance page shows permission changes.
--
-- Needs: 20261358090000 (security settings), 20261372090000 (append-only
-- audit_log), 20261368090000 (Telegram), 20261370090000 (WhatsApp members).
-- Safe to re-run. No existing data changes.
--
-- To reverse:
--   drop function if exists public.rr_offboard_member(uuid, text, uuid), public.rr_restore_member(uuid),
--     public.rr_my_sessions(), public.rr_revoke_my_session(uuid), public.rr_security_event(text, jsonb),
--     public.rr_auth_revoke_sessions(uuid, uuid), public.rr_two_step_roles(uuid), public.rr_two_step_roles_update(text[]);
--   alter table public.tenant_security_settings drop column if exists two_step_roles;

set client_min_messages = warning;

do $$
begin
  if to_regclass('public.tenant_security_settings') is null then
    raise exception 'Run 20261358090000_a2_security_settings_maker_checker.sql first.';
  end if;
  if to_regprocedure('public.rr_audit_log_verify(uuid)') is null then
    raise exception 'Run 20261372090000_audit_log_append_only.sql first.';
  end if;
end $$;

------------------------------------------------------------
-- 1. Which roles need two step
------------------------------------------------------------
alter table public.tenant_security_settings
  add column if not exists two_step_roles text[] not null default array['admin', 'manager', 'sales'];

alter table public.tenant_security_settings drop constraint if exists tss_two_step_roles_known;
alter table public.tenant_security_settings add constraint tss_two_step_roles_known
  check (two_step_roles <@ array['admin', 'manager', 'sales', 'staff', 'viewer']);

-- The members who must finish two step in this company.
create or replace function public.rr_two_step_roles(p_tenant uuid default null)
returns text[]
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select t.two_step_roles from public.tenant_security_settings t
      where t.tenant_id = coalesce(p_tenant, public.rr_my_tenant_id())),
    array['admin', 'manager', 'sales'])
$$;
revoke all on function public.rr_two_step_roles(uuid) from public, anon;
grant execute on function public.rr_two_step_roles(uuid) to authenticated;

create or replace function public.rr_aal2_ok()
returns boolean
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  req boolean;
begin
  if auth.uid() is null then
    return true;                                   -- service role, SQL editor
  end if;
  if public.rr_session_claim('hm_mcp_key') is not null then
    return true;                                   -- AI connector key session
  end if;
  if not (coalesce(public.rr_current_role(), '') = any (public.rr_two_step_roles())) then
    return true;                                   -- roles without two step
  end if;
  select t.require_aal2 into req from public.tenant_security_settings t where t.tenant_id = public.rr_my_tenant_id();
  if not coalesce(req, true) then
    return true;
  end if;
  return public.rr_session_aal() = 'aal2';
end;
$$;
grant execute on function public.rr_aal2_ok() to authenticated;

-- Admins change the list here (two step done). rr_security_settings() and
-- rr_security_settings_update() keep their old shape, so re-running older
-- files never clashes with this one.
create or replace function public.rr_two_step_roles_update(p_roles text[])
returns text[]
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  tenant uuid := public.rr_my_tenant_id();
  roles text[];
  before text[];
begin
  if not public.rr_is_admin() then
    raise exception 'Only admins can change security settings' using errcode = '42501';
  end if;
  if public.rr_session_aal() <> 'aal2' and auth.uid() is not null then
    raise exception 'Finish two step sign in before changing security settings' using errcode = '42501';
  end if;
  select coalesce(array_agg(distinct r order by r), '{}') into roles from unnest(coalesce(p_roles, '{}')) r;
  if not (roles <@ array['admin', 'manager', 'sales', 'staff', 'viewer']) then
    raise exception 'Unknown role in two step roles' using errcode = '22023';
  end if;
  insert into public.tenant_security_settings (tenant_id) values (tenant) on conflict (tenant_id) do nothing;
  select t.two_step_roles into before from public.tenant_security_settings t where t.tenant_id = tenant;
  if roles is distinct from before then
    update public.tenant_security_settings t
      set two_step_roles = roles, updated_by = public.rr_current_user_id(), updated_at = now()
      where t.tenant_id = tenant;
  end if;
  return roles;
end;
$$;
revoke all on function public.rr_two_step_roles_update(text[]) from public, anon;
grant execute on function public.rr_two_step_roles_update(text[]) to authenticated;

------------------------------------------------------------
-- 2. Audit log: new operations and more audited tables
------------------------------------------------------------
alter table public.audit_log drop constraint if exists audit_log_operation_check;
alter table public.audit_log add constraint audit_log_operation_check
  check (operation in ('INSERT', 'UPDATE', 'DELETE', 'MCP_CALL', 'MCP_WRITE', 'SECURITY', 'OFFBOARD', 'ESIGN', 'PORTAL'));

create index if not exists idx_audit_log_tenant_created on public.audit_log (tenant_id, created_at desc);
create index if not exists idx_audit_log_operation on public.audit_log (operation, created_at desc);

create or replace function public.rr_audit_redact(tbl text, data jsonb)
returns jsonb
language sql
immutable
as $$
  select case
    when data is null then null
    when tbl = 'app_settings'
      and (data->>'key' ilike '%secret%' or data->>'key' ilike '%token%'
           or data->>'key' ilike '%password%' or data->>'key' ilike '%apikey%' or data->>'key' ilike '%api_key%')
      then jsonb_set(data, '{value}', '"[redacted]"')
    when tbl = 'hr_employees'
      then data - array['basic_salary_aed', 'iban', 'allowances_aed', 'bank_routing_code', 'labour_card_no']
    when tbl = 'payroll_lines'
      then data - array['basic_aed', 'allowances_aed', 'deductions_aed', 'net_aed', 'gratuity_accrual_aed']
    when tbl = 'wanders_passengers'
      then data - array['passport_number']
    when tbl = 'legal_signatures'
      then data - array['signature_png_base64', 'signed_pdf_base64']
    when tbl = 'legal_sign_links'
      then data - array['token_hash']
    when tbl = 'tenant_whatsapp_configs'
      then data - array['access_token', 'app_secret', 'webhook_verify_token']
    when tbl = 'tenant_telegram_bots'
      then data - array['bot_token', 'webhook_secret_token']
    when tbl = 'client_portal_signatures'
      then data - array['signature_png_base64']
    else data
  end
$$;

do $$
declare
  t text;
begin
  foreach t in array array[
    'tenant_security_settings', 'whatsapp_account_members', 'tenant_whatsapp_configs',
    'telegram_user_links', 'tenant_telegram_bots', 'expense_claims'
  ] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists rr_audit on public.%I', t);
      execute format(
        'create trigger rr_audit after insert or update or delete on public.%I
           for each row execute function public.rr_audit_trigger()',
        t
      );
    end if;
  end loop;
end $$;

-- A security event the app reports (two step set up or removed, other
-- devices signed out). Only these kinds; the actor is always the caller.
create or replace function public.rr_security_event(p_kind text, p_detail jsonb default '{}'::jsonb)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if not public.rr_is_member() then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  if p_kind not in ('two_step_enrolled', 'two_step_removed', 'signed_out_other_devices', 'signed_out_everywhere') then
    raise exception 'Unknown security event' using errcode = '22023';
  end if;
  insert into public.audit_log (tenant_id, table_name, operation, row_id, actor_email, changed_fields, new_data)
  values (public.rr_my_tenant_id(), 'auth.sessions', 'SECURITY', coalesce(public.rr_current_user_id()::text, ''),
          coalesce(public.rr_current_email(), 'system'), array[p_kind],
          jsonb_build_object('event', p_kind, 'session_aal', public.rr_session_aal())
            || (coalesce(p_detail, '{}'::jsonb) - array['tenant_id', 'event']));
end;
$$;
revoke all on function public.rr_security_event(text, jsonb) from public, anon;
grant execute on function public.rr_security_event(text, jsonb) to authenticated;

------------------------------------------------------------
-- 3. Signed-in devices
------------------------------------------------------------
create or replace function public.rr_my_sessions()
returns table (id uuid, created_at timestamptz, last_active_at timestamptz, user_agent text, ip text, aal text, is_current boolean)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  me uuid := auth.uid();
  cur text := public.rr_session_claim('session_id');
begin
  if me is null or not public.rr_is_member() then
    return;
  end if;
  if to_regclass('auth.sessions') is null then
    return;
  end if;
  return query
    select s.id, s.created_at, coalesce(s.refreshed_at::timestamptz, s.updated_at, s.created_at),
           left(coalesce(s.user_agent, ''), 300), coalesce(host(s.ip), ''), coalesce(s.aal::text, ''),
           s.id::text = coalesce(cur, '')
    from auth.sessions s
    where s.user_id = me and (s.not_after is null or s.not_after > now())
    order by coalesce(s.refreshed_at::timestamptz, s.updated_at, s.created_at) desc
    limit 50;
exception when insufficient_privilege then
  return;
end;
$$;
revoke all on function public.rr_my_sessions() from public, anon;
grant execute on function public.rr_my_sessions() to authenticated;

-- Internal: delete the sign ins of one auth user (optionally keeping one).
create or replace function public.rr_auth_revoke_sessions(p_auth_user uuid, p_keep uuid default null)
returns int
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  n int := 0;
begin
  if p_auth_user is null or to_regclass('auth.sessions') is null then
    return 0;
  end if;
  delete from auth.sessions s where s.user_id = p_auth_user and (p_keep is null or s.id <> p_keep);
  get diagnostics n = row_count;
  return n;
exception when insufficient_privilege then
  raise warning 'rr_auth_revoke_sessions: no rights on auth.sessions';
  return -1;
end;
$$;
revoke all on function public.rr_auth_revoke_sessions(uuid, uuid) from public, anon, authenticated;
grant execute on function public.rr_auth_revoke_sessions(uuid, uuid) to service_role;

create or replace function public.rr_revoke_my_session(p_session uuid)
returns int
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me uuid := auth.uid();
  n int := 0;
begin
  if me is null or not public.rr_is_member() then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  if to_regclass('auth.sessions') is null then
    return 0;
  end if;
  delete from auth.sessions s where s.id = p_session and s.user_id = me;
  get diagnostics n = row_count;
  if n > 0 then
    insert into public.audit_log (tenant_id, table_name, operation, row_id, actor_email, changed_fields, new_data)
    values (public.rr_my_tenant_id(), 'auth.sessions', 'SECURITY', p_session::text, coalesce(public.rr_current_email(), 'system'),
            array['session_revoked'], jsonb_build_object('event', 'session_revoked', 'session_id', p_session));
  end if;
  return n;
end;
$$;
revoke all on function public.rr_revoke_my_session(uuid) from public, anon;
grant execute on function public.rr_revoke_my_session(uuid) to authenticated;

------------------------------------------------------------
-- 4. Instant offboarding
------------------------------------------------------------
alter table public.app_users add column if not exists offboarded_at timestamptz;
alter table public.app_users add column if not exists offboarded_by uuid references public.app_users (id) on delete set null;
alter table public.app_users add column if not exists offboard_reason text not null default '';

drop function if exists public.rr_offboard_member(uuid, text);
create or replace function public.rr_offboard_member(p_user uuid, p_reason text, p_hand_to uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  tenant uuid := public.rr_my_tenant_id();
  me uuid := public.rr_current_user_id();
  target public.app_users;
  auth_id uuid;
  n_wa int := 0;
  n_wa_personal int := 0;
  n_tg int := 0;
  n_sessions int := 0;
  admins int;
  reason text := left(trim(coalesce(p_reason, '')), 300);
  result jsonb;
  handover jsonb := '{}'::jsonb;
  n_keys int := 0;
begin
  if not public.rr_is_admin() then
    raise exception 'Only admins can offboard a team member' using errcode = '42501';
  end if;
  if auth.uid() is not null and public.rr_session_aal() <> 'aal2' then
    raise exception 'Finish two step sign in before offboarding someone' using errcode = '42501';
  end if;
  if length(reason) < 3 then
    raise exception 'Give a short reason (at least 3 characters)' using errcode = '22023';
  end if;
  select * into target from public.app_users u where u.id = p_user and u.tenant_id = tenant for update;
  if target.id is null then
    raise exception 'No team member with that id in this workspace' using errcode = 'P0002';
  end if;
  if target.id = me then
    raise exception 'You cannot offboard yourself' using errcode = '22023';
  end if;
  if target.role = 'admin' then
    select count(*)::int into admins from public.app_users u
      where u.tenant_id = tenant and u.active and u.role = 'admin' and u.id <> target.id;
    if admins < 1 then
      raise exception 'This is the last admin. Make someone else an admin first.' using errcode = '22023';
    end if;
  end if;

  -- 0. Optional hand over (the Sales lockdown leaver steps: clients, leads,
  --    switches, project places, AI keys). Done first, while they are still on.
  if p_hand_to is not null then
    handover := public.rr_offboard_user(target.id, p_hand_to);
  elsif to_regclass('public.mcp_keys') is not null then
    execute 'update public.mcp_keys set revoked_at = now() where acts_as_user_id = $1 and revoked_at is null' using target.id;
    get diagnostics n_keys = row_count;
  end if;

  -- 1. Off: rr_current_role() only reads active members, so every policy stops matching now.
  update public.app_users set active = false, offboarded_at = now(), offboarded_by = me, offboard_reason = reason
    where id = target.id;

  -- 2. WhatsApp: no sending from any company number; their own numbers off.
  if to_regclass('public.whatsapp_account_members') is not null then
    update public.whatsapp_account_members m set can_send = false where m.user_id = target.id and m.can_send;
    get diagnostics n_wa = row_count;
  end if;
  if to_regclass('public.tenant_whatsapp_configs') is not null then
    update public.tenant_whatsapp_configs c set is_active = false
      where c.tenant_id = tenant and c.scope = 'personal' and c.owner_user_id = target.id and c.is_active;
    get diagnostics n_wa_personal = row_count;
  end if;

  -- 3. Telegram: unlink, so bot commands and approvals stop.
  if to_regclass('public.telegram_user_links') is not null then
    delete from public.telegram_user_links l where l.user_id = target.id;
    get diagnostics n_tg = row_count;
  end if;

  -- 4. Sessions: every signed-in device.
  select u.id into auth_id from auth.users u where lower(u.email) = lower(target.email) limit 1;
  n_sessions := public.rr_auth_revoke_sessions(auth_id);

  result := jsonb_build_object(
    'event', 'offboarded',
    'email', target.email,
    'role', target.role,
    'reason', reason,
    'whatsapp_send_removed', n_wa,
    'whatsapp_personal_numbers_off', n_wa_personal,
    'telegram_unlinked', n_tg,
    'sessions_revoked', greatest(n_sessions, 0) + coalesce((handover->>'sessions')::int, 0),
    'ai_keys_revoked', n_keys + coalesce((handover->>'ai_keys')::int, 0),
    'handover', handover,
    'auth_user_id', auth_id
  );
  insert into public.audit_log (tenant_id, table_name, operation, row_id, actor_email, changed_fields, old_data, new_data)
  values (tenant, 'app_users', 'OFFBOARD', target.id::text, coalesce(public.rr_current_email(), 'system'),
          array['active', 'whatsapp_can_send', 'telegram_link', 'sessions'],
          jsonb_build_object('active', target.active, 'role', target.role), result);
  return result;
end;
$$;
revoke all on function public.rr_offboard_member(uuid, text, uuid) from public, anon;
grant execute on function public.rr_offboard_member(uuid, text, uuid) to authenticated;

create or replace function public.rr_restore_member(p_user uuid)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  tenant uuid := public.rr_my_tenant_id();
  target public.app_users;
begin
  if not public.rr_is_admin() then
    raise exception 'Only admins can restore a team member' using errcode = '42501';
  end if;
  if auth.uid() is not null and public.rr_session_aal() <> 'aal2' then
    raise exception 'Finish two step sign in first' using errcode = '42501';
  end if;
  select * into target from public.app_users u where u.id = p_user and u.tenant_id = tenant;
  if target.id is null then
    raise exception 'No team member with that id in this workspace' using errcode = 'P0002';
  end if;
  update public.app_users set active = true, offboarded_at = null, offboarded_by = null where id = target.id;
  insert into public.audit_log (tenant_id, table_name, operation, row_id, actor_email, changed_fields, new_data)
  values (tenant, 'app_users', 'SECURITY', target.id::text, coalesce(public.rr_current_email(), 'system'),
          array['active'], jsonb_build_object('event', 'member_restored', 'email', target.email));
end;
$$;
revoke all on function public.rr_restore_member(uuid) from public, anon;
grant execute on function public.rr_restore_member(uuid) to authenticated;

notify pgrst, 'reload schema';
