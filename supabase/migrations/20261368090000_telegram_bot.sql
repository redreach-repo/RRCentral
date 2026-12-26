-- HighMast Phase 4D: Telegram command bot per tenant.
--
--   tenant_telegram_bots   the tenant's own bot. bot_token and webhook_secret_token
--                          are sealed with AES-256-GCM in integration-manage
--                          (secret HM_SECRET_BOX_KEY); admins read metadata only.
--   telegram_user_links    which Telegram account belongs to which team member.
--                          Made only by pairing (below). Commands run as that
--                          member, so their own role and RLS apply.
--   telegram_pair_codes    short-lived 6-digit codes (10 minutes, hashed), made by
--                          rr_telegram_pair_code() from My Space, redeemed with
--                          /start <code> by the telegram-webhook function.
--   telegram_action_log    audit log: every bot action and every approve/reject,
--                          with the member and the time.
--   hm_tasks               small personal follow-up tasks (made from a Telegram
--                          meeting note or in the app), shown on Approvals and tasks.
--
-- Safe to re-run. No existing data changes.
--
-- To reverse:
--   drop function if exists public.rr_telegram_pair_code();
--   drop table if exists public.hm_tasks, public.telegram_action_log, public.telegram_pair_codes,
--     public.telegram_user_links, public.tenant_telegram_bots;

set client_min_messages = warning;

create table if not exists public.tenant_telegram_bots (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null unique references public.tenants (id) on delete cascade,
  bot_username text not null default '',
  bot_id bigint,
  bot_token text not null check (bot_token like 'hmgcm:v1:%'),
  webhook_secret_token text not null check (webhook_secret_token like 'hmgcm:v1:%'),
  token_last4 text not null default '' check (length(token_last4) <= 4),
  is_active boolean not null default true,
  webhook_registered_at timestamptz,
  last_tested_at timestamptz,
  last_test_status text not null default 'untested' check (last_test_status in ('untested', 'ok', 'failed')),
  last_test_message text not null default '',
  created_by uuid references public.app_users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.tenant_telegram_bots enable row level security;
revoke all on public.tenant_telegram_bots from anon, authenticated;
grant select (id, tenant_id, bot_username, bot_id, token_last4, is_active, webhook_registered_at, last_tested_at,
  last_test_status, last_test_message, created_by, created_at, updated_at) on public.tenant_telegram_bots to authenticated;
drop policy if exists "Tenant isolation" on public.tenant_telegram_bots;
create policy "Tenant isolation" on public.tenant_telegram_bots as restrictive for all to authenticated
  using (public.rr_same_tenant(tenant_id)) with check (public.rr_same_tenant(tenant_id));
drop policy if exists "Admins read" on public.tenant_telegram_bots;
create policy "Admins read" on public.tenant_telegram_bots for select to authenticated
  using (public.rr_is_admin());

create table if not exists public.telegram_user_links (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  user_id uuid not null references public.app_users (id) on delete cascade,
  auth_user_id uuid not null,
  telegram_user_id bigint not null,
  telegram_chat_id bigint not null,
  telegram_username text not null default '',
  linked_at timestamptz not null default now(),
  unique (tenant_id, telegram_user_id),
  unique (tenant_id, user_id)
);

alter table public.telegram_user_links enable row level security;
revoke all on public.telegram_user_links from anon, authenticated;
grant select, delete on public.telegram_user_links to authenticated;
drop policy if exists "Tenant isolation" on public.telegram_user_links;
create policy "Tenant isolation" on public.telegram_user_links as restrictive for all to authenticated
  using (public.rr_same_tenant(tenant_id)) with check (public.rr_same_tenant(tenant_id));
drop policy if exists "Own or admins read" on public.telegram_user_links;
create policy "Own or admins read" on public.telegram_user_links for select to authenticated
  using (user_id = public.rr_current_user_id() or public.rr_is_admin());
drop policy if exists "Own or admins unlink" on public.telegram_user_links;
create policy "Own or admins unlink" on public.telegram_user_links for delete to authenticated
  using (user_id = public.rr_current_user_id() or public.rr_is_admin());

create table if not exists public.telegram_pair_codes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  user_id uuid not null references public.app_users (id) on delete cascade,
  auth_user_id uuid not null,
  code_hash text not null check (code_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists telegram_pair_codes_lookup on public.telegram_pair_codes (tenant_id, code_hash);

alter table public.telegram_pair_codes enable row level security;
revoke all on public.telegram_pair_codes from anon, authenticated;
drop policy if exists "Tenant isolation" on public.telegram_pair_codes;
create policy "Tenant isolation" on public.telegram_pair_codes as restrictive for all to authenticated
  using (public.rr_same_tenant(tenant_id)) with check (public.rr_same_tenant(tenant_id));

create table if not exists public.telegram_action_log (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  user_id uuid references public.app_users (id) on delete set null,
  telegram_user_id bigint,
  action text not null check (action in ('pair', 'pair_failed', 'unlinked_refused', 'quote_draft', 'quote_pdf', 'quote_cancel',
    'claim_draft', 'claim_submit', 'note', 'task', 'briefing', 'approve', 'reject', 'question', 'error')),
  target_kind text not null default '',
  target_id text not null default '',
  detail text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists telegram_action_log_tenant_idx on public.telegram_action_log (tenant_id, created_at desc);
create index if not exists telegram_action_log_failures on public.telegram_action_log (tenant_id, telegram_user_id, created_at desc) where action = 'pair_failed';

alter table public.telegram_action_log enable row level security;
revoke all on public.telegram_action_log from anon, authenticated;
grant select on public.telegram_action_log to authenticated;
drop policy if exists "Tenant isolation" on public.telegram_action_log;
create policy "Tenant isolation" on public.telegram_action_log as restrictive for all to authenticated
  using (public.rr_same_tenant(tenant_id)) with check (public.rr_same_tenant(tenant_id));
drop policy if exists "Own or admins read" on public.telegram_action_log;
create policy "Own or admins read" on public.telegram_action_log for select to authenticated
  using (user_id = public.rr_current_user_id() or public.rr_is_admin());

create table if not exists public.hm_tasks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.rr_my_tenant_id() references public.tenants (id) on delete cascade,
  user_id uuid not null default public.rr_current_user_id() references public.app_users (id) on delete cascade,
  title text not null check (btrim(title) <> '' and length(title) <= 300),
  due_on date,
  account_id uuid references public.accounts (id) on delete set null,
  source text not null default 'app' check (source in ('app', 'telegram', 'whatsapp', 'copilot')),
  done_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists hm_tasks_owner_idx on public.hm_tasks (tenant_id, user_id, done_at, due_on);

alter table public.hm_tasks enable row level security;
revoke all on public.hm_tasks from anon, authenticated;
grant select, insert, update, delete on public.hm_tasks to authenticated;
drop policy if exists "Tenant isolation" on public.hm_tasks;
create policy "Tenant isolation" on public.hm_tasks as restrictive for all to authenticated
  using (public.rr_same_tenant(tenant_id)) with check (public.rr_same_tenant(tenant_id));
drop policy if exists "Own tasks" on public.hm_tasks;
create policy "Own tasks" on public.hm_tasks for all to authenticated
  using (user_id = public.rr_current_user_id())
  with check (user_id = public.rr_current_user_id());

-- A pairing code for me: 6 digits, 10 minutes, one at a time, stored hashed.
create or replace function public.rr_telegram_pair_code()
returns table (code text, expires_at timestamptz, bot_username text)
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_user uuid := public.rr_current_user_id();
  v_tenant uuid := public.rr_my_tenant_id();
  v_auth uuid := auth.uid();
  v_code text;
  v_exp timestamptz := now() + interval '10 minutes';
begin
  if v_user is null or v_tenant is null or v_auth is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  if exists (select 1 from public.telegram_pair_codes c
              where c.user_id = v_user and c.created_at > now() - interval '1 minute' and c.used_at is null) then
    raise exception 'A code was made less than a minute ago. Use that one, or wait a minute.' using errcode = '22023';
  end if;
  delete from public.telegram_pair_codes c where c.user_id = v_user or c.expires_at < now() - interval '1 day';
  -- 6 digits from a random UUID (cryptographically random in PostgreSQL 13+).
  v_code := lpad((('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))::bit(32)::bigint % 1000000)::text, 6, '0');
  insert into public.telegram_pair_codes (tenant_id, user_id, auth_user_id, code_hash, expires_at)
  values (v_tenant, v_user, v_auth, encode(sha256(convert_to(v_tenant::text || ':' || v_code, 'UTF8')), 'hex'), v_exp);
  return query
    select v_code, v_exp, coalesce((select b.bot_username from public.tenant_telegram_bots b where b.tenant_id = v_tenant and b.is_active), '');
end;
$$;
revoke all on function public.rr_telegram_pair_code() from public, anon;
grant execute on function public.rr_telegram_pair_code() to authenticated;

do $$
begin
  if to_regprocedure('public.rr_mcp_key_id()') is not null then
    drop policy if exists "AI never reads" on public.tenant_telegram_bots;
    create policy "AI never reads" on public.tenant_telegram_bots as restrictive for all to authenticated
      using (public.rr_mcp_key_id() is null);
    drop policy if exists "AI never reads" on public.telegram_user_links;
    create policy "AI never reads" on public.telegram_user_links as restrictive for all to authenticated
      using (public.rr_mcp_key_id() is null);
    drop policy if exists "AI never reads" on public.telegram_pair_codes;
    create policy "AI never reads" on public.telegram_pair_codes as restrictive for all to authenticated
      using (public.rr_mcp_key_id() is null);
  end if;
end $$;

notify pgrst, 'reload schema';

do $$
declare t text;
begin
  foreach t in array array['tenant_telegram_bots', 'telegram_user_links', 'telegram_pair_codes', 'telegram_action_log', 'hm_tasks'] loop
    execute format('drop policy if exists "Staff full access" on public.%I', t);
    execute format('drop policy if exists "Viewers read" on public.%I', t);
    execute format('drop policy if exists "Authenticated users full access" on public.%I', t);
  end loop;
end $$;
