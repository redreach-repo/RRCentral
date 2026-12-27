-- Gated company signup (Alfred, 2026-12-27):
-- Register Interest -> Red Reach super-admin approval -> auto-provisioned workspace.
--
--   tenant_signup_requests  what a company sent from /register-interest. Written
--                           only by the tenant-signup Edge Function (service
--                           role, honeypot + rate limit). Read and decided only
--                           by platform super-admins (rr_is_platform_admin()).
--   tenant_invites          single-use, 7 day workspace setup links. Only the
--                           SHA-256 of the token is stored; the token itself is
--                           returned once to the approving super-admin.
--
-- Platform functions (all check rr_is_platform_admin()):
--   rr_platform_approve_signup   new tenant + company + clean settings + invite
--   rr_platform_set_signup_status  info_requested / declined, with a note
--   rr_platform_reissue_invite   new link, old unused links stop working
--   rr_platform_companies        tenant name, preset, user count, created, status
--                                (no operational data)
--   rr_platform_set_tenant_status  active / suspended (never the platform tenant)
-- Server only (service role, called by tenant-signup):
--   rr_tenant_invite_peek / rr_tenant_invite_consume / rr_tenant_invite_release
--
-- Safe to re-run. Needs 20261375090000_multi_tenant_hardening.sql first.

------------------------------------------------------------
-- Tables
------------------------------------------------------------
create table if not exists public.tenant_signup_requests (
  id uuid primary key default gen_random_uuid(),
  -- Owned by the platform tenant, so the tenant lock keeps them with Red Reach.
  tenant_id uuid not null references public.tenants (id) on delete cascade
    default public.rr_platform_tenant_id(),
  company_name text not null check (length(btrim(company_name)) between 2 and 160),
  industry text not null default 'other' check (length(industry) <= 40),
  team_size text not null default '1-5' check (team_size in ('1-5', '6-20', '21-50', '50+')),
  country text not null default 'United Arab Emirates' check (length(country) <= 80),
  currency text not null default 'AED' check (currency ~ '^[A-Z]{3}$'),
  contact_name text not null check (length(btrim(contact_name)) between 2 and 120),
  work_email text not null check (work_email ~* '^[^\s@]+@[^\s@]+\.[^\s@]+$' and length(work_email) <= 200),
  phone text not null default '' check (length(phone) <= 40),
  current_tools text not null default '' check (length(current_tools) <= 2000),
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'declined', 'info_requested')),
  review_note text not null default '' check (length(review_note) <= 2000),
  reviewed_by text not null default '',
  reviewed_at timestamptz,
  provisioned_tenant_id uuid references public.tenants (id) on delete set null,
  source_ip_hash text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists tenant_signup_requests_status_idx
  on public.tenant_signup_requests (status, created_at desc);
create index if not exists tenant_signup_requests_email_idx
  on public.tenant_signup_requests (lower(work_email));

create table if not exists public.tenant_invites (
  id uuid primary key default gen_random_uuid(),
  -- The NEW workspace this link sets up.
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  request_id uuid references public.tenant_signup_requests (id) on delete set null,
  email text not null check (email ~* '^[^\s@]+@[^\s@]+\.[^\s@]+$'),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null default now() + interval '7 days',
  used_at timestamptz,
  revoked_at timestamptz,
  created_by text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists tenant_invites_tenant_idx on public.tenant_invites (tenant_id, created_at desc);

------------------------------------------------------------
-- Row level security
------------------------------------------------------------
alter table public.tenant_signup_requests enable row level security;
alter table public.tenant_invites enable row level security;

drop policy if exists "Tenant isolation" on public.tenant_signup_requests;
create policy "Tenant isolation" on public.tenant_signup_requests
  as restrictive for all to authenticated
  using (public.rr_same_tenant(tenant_id))
  with check (public.rr_same_tenant(tenant_id));

drop policy if exists "Platform admins read signup requests" on public.tenant_signup_requests;
create policy "Platform admins read signup requests" on public.tenant_signup_requests
  for select to authenticated
  using (public.rr_is_platform_admin());
-- No insert/update/delete policies: writes go through the functions below.

drop policy if exists "Tenant isolation" on public.tenant_invites;
create policy "Tenant isolation" on public.tenant_invites
  as restrictive for all to authenticated
  using (public.rr_same_tenant(tenant_id))
  with check (public.rr_same_tenant(tenant_id));
-- No permissive policy at all: invites are only touched by the functions below.

-- Older migrations stamp every table with staff policies on a re-run; keep these platform only.
drop policy if exists "Staff full access" on public.tenant_signup_requests;
drop policy if exists "Viewers read" on public.tenant_signup_requests;
drop policy if exists "Staff full access" on public.tenant_invites;
drop policy if exists "Viewers read" on public.tenant_invites;

revoke all on public.tenant_signup_requests from anon;
revoke all on public.tenant_invites from anon;
revoke insert, update, delete on public.tenant_signup_requests from authenticated;
revoke all on public.tenant_invites from authenticated;
grant select on public.tenant_signup_requests to authenticated;
grant all on public.tenant_signup_requests, public.tenant_invites to service_role;

------------------------------------------------------------
-- Helpers
------------------------------------------------------------
create or replace function public.rr_invite_token_hash(p_token text)
returns text
language sql
immutable
as $$
  select encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex')
$$;

-- A new random token: 64 hex characters from two random UUIDs (244 random bits).
create or replace function public.rr_new_invite_token()
returns text
language sql
volatile
as $$
  select replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')
$$;
revoke all on function public.rr_new_invite_token() from public, anon, authenticated;

create or replace function public.rr_slugify(p text)
returns text
language sql
immutable
as $$
  select coalesce(nullif(trim(both '-' from regexp_replace(lower(coalesce(p, '')), '[^a-z0-9]+', '-', 'g')), ''), 'company')
$$;

------------------------------------------------------------
-- Approve and provision
------------------------------------------------------------
create or replace function public.rr_platform_approve_signup(
  p_request uuid,
  p_industry_preset text default null,
  p_module_flags text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, auth
as $$
declare
  req public.tenant_signup_requests;
  v_tenant uuid := gen_random_uuid();
  v_company uuid := gen_random_uuid();
  v_slug text;
  v_token text := public.rr_new_invite_token();
  v_invite uuid;
  v_expires timestamptz := now() + interval '7 days';
  v_preset text;
  v_flags text := coalesce(p_module_flags, '');
  v_me text := coalesce(public.rr_current_email(), '');
begin
  if not public.rr_is_platform_admin() then
    raise exception 'Only Red Reach platform admins can approve companies' using errcode = '42501';
  end if;

  select * into req from public.tenant_signup_requests where id = p_request for update;
  if not found then
    raise exception 'Request not found' using errcode = 'P0002';
  end if;
  if req.status = 'approved' then
    raise exception 'This request is already approved' using errcode = '23505';
  end if;
  if req.status = 'declined' then
    raise exception 'This request was declined. Ask the company to send a new one' using errcode = '22023';
  end if;
  if exists (select 1 from public.app_users where lower(email) = lower(req.work_email)) then
    raise exception 'That email already belongs to a HighMast workspace' using errcode = '23505';
  end if;

  v_preset := coalesce(nullif(btrim(p_industry_preset), ''), req.industry);
  if v_preset !~ '^[a-z_]{2,40}$' then
    v_preset := 'other';
  end if;
  if v_flags <> '' then
    begin
      if jsonb_typeof(v_flags::jsonb) <> 'object' then
        v_flags := '';
      end if;
    exception when others then
      v_flags := '';
    end;
  end if;

  v_slug := left(public.rr_slugify(req.company_name), 40);
  if exists (select 1 from public.tenants where slug = v_slug) then
    v_slug := left(v_slug, 31) || '-' || substr(replace(v_tenant::text, '-', ''), 1, 8);
  end if;

  insert into public.tenants (id, name, slug, status, is_demo, is_platform_admin, industry_preset, signup_request_id)
  values (v_tenant, btrim(req.company_name), v_slug, 'active', false, false, v_preset, req.id);

  insert into public.companies (id, tenant_id, name, legal_name, jurisdiction, trn, currency, is_default)
  values (v_company, v_tenant, btrim(req.company_name), btrim(req.company_name),
          case when req.country ilike 'united arab emirates%' or req.country ilike 'uae' then 'uae_mainland' else 'other' end,
          '', req.currency, true);

  -- Neutral brand kit: the company adds its own logo and colours during setup.
  insert into public.brand_kits (tenant_id, company_id, business_unit_id, primary_color, accent_color, legal_footer)
  values (v_tenant, null, null, '#1F3A5F', '#3E7CB1', btrim(req.company_name));

  -- Clean settings: the company's own name and currency, nothing from Red Reach.
  insert into public.app_settings (tenant_id, key, value) values
    (v_tenant, 'companyName', btrim(req.company_name)),
    (v_tenant, 'brand', upper(btrim(req.company_name))),
    (v_tenant, 'accountName', btrim(req.company_name)),
    (v_tenant, 'currency', req.currency),
    (v_tenant, 'country', req.country),
    (v_tenant, 'email', lower(req.work_email)),
    (v_tenant, 'emailSenderName', btrim(req.company_name)),
    (v_tenant, 'emailReplyTo', lower(req.work_email)),
    (v_tenant, 'phone', req.phone),
    (v_tenant, 'trn', ''),
    (v_tenant, 'address', ''),
    (v_tenant, 'website', ''),
    (v_tenant, 'tagline', ''),
    (v_tenant, 'logoUrl', ''),
    (v_tenant, 'industryPreset', v_preset),
    (v_tenant, 'moduleFlags', v_flags),
    (v_tenant, 'onboardingStatus', 'invited')
  on conflict (tenant_id, key) do nothing;

  insert into public.tenant_invites (tenant_id, request_id, email, token_hash, expires_at, created_by)
  values (v_tenant, req.id, lower(req.work_email), public.rr_invite_token_hash(v_token), v_expires, v_me)
  returning id into v_invite;

  update public.tenant_signup_requests
  set status = 'approved', provisioned_tenant_id = v_tenant, reviewed_by = v_me,
      reviewed_at = now(), updated_at = now()
  where id = req.id;

  return jsonb_build_object(
    'tenant_id', v_tenant,
    'company_id', v_company,
    'invite_id', v_invite,
    'token', v_token,
    'expires_at', v_expires,
    'email', lower(req.work_email),
    'company_name', btrim(req.company_name),
    'contact_name', req.contact_name
  );
end;
$$;
revoke all on function public.rr_platform_approve_signup(uuid, text, text) from public, anon;
grant execute on function public.rr_platform_approve_signup(uuid, text, text) to authenticated;

create or replace function public.rr_platform_set_signup_status(p_request uuid, p_status text, p_note text default '')
returns void
language plpgsql
volatile
security definer
set search_path = public, auth
as $$
begin
  if not public.rr_is_platform_admin() then
    raise exception 'Only Red Reach platform admins can review companies' using errcode = '42501';
  end if;
  if p_status not in ('info_requested', 'declined', 'pending') then
    raise exception 'Pick info_requested, declined or pending' using errcode = '22023';
  end if;
  update public.tenant_signup_requests
  set status = p_status, review_note = left(coalesce(p_note, ''), 2000),
      reviewed_by = coalesce(public.rr_current_email(), ''), reviewed_at = now(), updated_at = now()
  where id = p_request and status <> 'approved';
  if not found then
    raise exception 'Request not found or already approved' using errcode = 'P0002';
  end if;
end;
$$;
revoke all on function public.rr_platform_set_signup_status(uuid, text, text) from public, anon;
grant execute on function public.rr_platform_set_signup_status(uuid, text, text) to authenticated;

create or replace function public.rr_platform_reissue_invite(p_tenant uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, auth
as $$
declare
  v_email text;
  v_req uuid;
  v_token text := public.rr_new_invite_token();
  v_expires timestamptz := now() + interval '7 days';
  v_name text;
begin
  if not public.rr_is_platform_admin() then
    raise exception 'Only Red Reach platform admins can send setup links' using errcode = '42501';
  end if;
  select email, request_id into v_email, v_req from public.tenant_invites
  where tenant_id = p_tenant order by created_at desc limit 1;
  if v_email is null then
    raise exception 'This workspace has no setup invite' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.tenant_invites where tenant_id = p_tenant and used_at is not null) then
    raise exception 'This workspace is already set up' using errcode = '22023';
  end if;
  update public.tenant_invites set revoked_at = now()
  where tenant_id = p_tenant and used_at is null and revoked_at is null;
  insert into public.tenant_invites (tenant_id, request_id, email, token_hash, expires_at, created_by)
  values (p_tenant, v_req, v_email, public.rr_invite_token_hash(v_token), v_expires, coalesce(public.rr_current_email(), ''));
  select name into v_name from public.tenants where id = p_tenant;
  return jsonb_build_object('tenant_id', p_tenant, 'token', v_token, 'expires_at', v_expires,
                            'email', v_email, 'company_name', v_name);
end;
$$;
revoke all on function public.rr_platform_reissue_invite(uuid) from public, anon;
grant execute on function public.rr_platform_reissue_invite(uuid) to authenticated;

-- Active Companies: names and counts only, never a company's records.
create or replace function public.rr_platform_companies()
returns table (
  tenant_id uuid, name text, slug text, industry_preset text, status text,
  is_platform_admin boolean, user_count bigint, created_at timestamptz,
  setup_done boolean, invite_email text
)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
begin
  if not public.rr_is_platform_admin() then
    raise exception 'Only Red Reach platform admins can list companies' using errcode = '42501';
  end if;
  return query
  select t.id, t.name, t.slug, t.industry_preset, t.status, t.is_platform_admin,
         (select count(*) from public.app_users u where u.tenant_id = t.id and u.active),
         t.created_at,
         exists (select 1 from public.tenant_invites i where i.tenant_id = t.id and i.used_at is not null)
           or t.is_platform_admin,
         (select i.email from public.tenant_invites i where i.tenant_id = t.id order by i.created_at desc limit 1)
  from public.tenants t
  where not t.is_demo
  order by t.is_platform_admin desc, t.created_at desc;
end;
$$;
revoke all on function public.rr_platform_companies() from public, anon;
grant execute on function public.rr_platform_companies() to authenticated;

create or replace function public.rr_platform_set_tenant_status(p_tenant uuid, p_status text)
returns void
language plpgsql
volatile
security definer
set search_path = public, auth
as $$
begin
  if not public.rr_is_platform_admin() then
    raise exception 'Only Red Reach platform admins can suspend companies' using errcode = '42501';
  end if;
  if p_status not in ('active', 'suspended') then
    raise exception 'Pick active or suspended' using errcode = '22023';
  end if;
  update public.tenants set status = p_status
  where id = p_tenant and not is_platform_admin;
  if not found then
    raise exception 'Company not found (the platform workspace cannot be suspended)' using errcode = 'P0002';
  end if;
end;
$$;
revoke all on function public.rr_platform_set_tenant_status(uuid, text) from public, anon;
grant execute on function public.rr_platform_set_tenant_status(uuid, text) to authenticated;

-- New requests ping the platform team: in-app alert for every platform admin
-- and manager, plus Telegram / WhatsApp / email when they picked those for
-- "client message" alerts (Settings, Alerts). Called by tenant-signup.
create or replace function public.rr_platform_notify_signup(p_request uuid)
returns int
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  req public.tenant_signup_requests;
begin
  select * into req from public.tenant_signup_requests where id = p_request;
  if not found then
    return 0;
  end if;
  if to_regprocedure('public.rr_alert_emit(uuid,text,text,text,text,text,uuid)') is null then
    return 0;
  end if;
  return public.rr_alert_emit(
    public.rr_platform_tenant_id(), 'client_message', 'tenant_signup:' || req.id::text,
    'New company request: ' || left(req.company_name, 120),
    left(req.contact_name || ' (' || req.work_email || '), ' || req.team_size || ' people, ' || req.industry || ', ' || req.country, 900),
    '/platform/tenant-requests', null);
end;
$$;
revoke all on function public.rr_platform_notify_signup(uuid) from public, anon, authenticated;
grant execute on function public.rr_platform_notify_signup(uuid) to service_role;

------------------------------------------------------------
-- Invite links (server only, called by the tenant-signup Edge Function)
------------------------------------------------------------
-- What the setup page shows before the company makes its login.
create or replace function public.rr_tenant_invite_peek(p_token_hash text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  i public.tenant_invites;
  t public.tenants;
  r public.tenant_signup_requests;
begin
  select * into i from public.tenant_invites where token_hash = p_token_hash;
  if not found then
    return jsonb_build_object('state', 'invalid');
  end if;
  select * into t from public.tenants where id = i.tenant_id;
  if i.used_at is not null then
    return jsonb_build_object('state', 'used');
  end if;
  if i.revoked_at is not null then
    return jsonb_build_object('state', 'revoked');
  end if;
  if i.expires_at <= now() then
    return jsonb_build_object('state', 'expired');
  end if;
  if t.status not in ('active', 'trial') then
    return jsonb_build_object('state', 'suspended');
  end if;
  select * into r from public.tenant_signup_requests where id = i.request_id;
  return jsonb_build_object(
    'state', 'ok', 'tenant_id', t.id, 'company_name', t.name, 'email', i.email,
    'contact_name', coalesce(r.contact_name, ''), 'industry_preset', t.industry_preset,
    'currency', coalesce(r.currency, 'AED'), 'country', coalesce(r.country, ''),
    'expires_at', i.expires_at);
end;
$$;
revoke all on function public.rr_tenant_invite_peek(text) from public, anon, authenticated;
grant execute on function public.rr_tenant_invite_peek(text) to service_role;

-- Use the link once: makes the first admin of the new workspace. Locks the row,
-- so two clicks at the same moment cannot both succeed.
create or replace function public.rr_tenant_invite_consume(p_token_hash text, p_name text default '')
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  i public.tenant_invites;
  t public.tenants;
  v_user uuid;
begin
  select * into i from public.tenant_invites where token_hash = p_token_hash for update;
  if not found then
    raise exception 'This setup link is not valid' using errcode = '22023';
  end if;
  if i.used_at is not null then
    raise exception 'This setup link was already used' using errcode = '22023';
  end if;
  if i.revoked_at is not null then
    raise exception 'This setup link was replaced by a newer one' using errcode = '22023';
  end if;
  if i.expires_at <= now() then
    raise exception 'This setup link has expired. Ask Red Reach for a new one' using errcode = '22023';
  end if;
  select * into t from public.tenants where id = i.tenant_id;
  if t.status not in ('active', 'trial') then
    raise exception 'This workspace is not active' using errcode = '22023';
  end if;
  if exists (select 1 from public.app_users where lower(email) = lower(i.email)) then
    raise exception 'That email already belongs to a HighMast workspace' using errcode = '23505';
  end if;

  insert into public.app_users (email, name, role, active, tenant_id)
  values (lower(i.email), coalesce(nullif(btrim(p_name), ''), split_part(i.email, '@', 1)), 'admin', true, i.tenant_id)
  returning id into v_user;

  update public.tenant_invites set used_at = now() where id = i.id;
  update public.app_settings set value = 'setup' where tenant_id = i.tenant_id and key = 'onboardingStatus';

  return jsonb_build_object('tenant_id', i.tenant_id, 'email', lower(i.email), 'user_id', v_user,
                            'company_name', t.name, 'invite_id', i.id);
end;
$$;
revoke all on function public.rr_tenant_invite_consume(text, text) from public, anon, authenticated;
grant execute on function public.rr_tenant_invite_consume(text, text) to service_role;

-- Undo a consume when the login could not be made (the link works again).
create or replace function public.rr_tenant_invite_release(p_invite uuid)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  i public.tenant_invites;
begin
  select * into i from public.tenant_invites where id = p_invite for update;
  if not found or i.used_at is null then
    return;
  end if;
  delete from public.app_users where lower(email) = lower(i.email) and tenant_id = i.tenant_id;
  update public.tenant_invites set used_at = null where id = i.id;
  update public.app_settings set value = 'invited' where tenant_id = i.tenant_id and key = 'onboardingStatus';
end;
$$;
revoke all on function public.rr_tenant_invite_release(uuid) from public, anon, authenticated;
grant execute on function public.rr_tenant_invite_release(uuid) to service_role;

notify pgrst, 'reload schema';
