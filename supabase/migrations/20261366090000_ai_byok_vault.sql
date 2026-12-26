-- HighMast Phase 4B: bring-your-own AI key vault and usage log.
--
--   tenant_ai_providers     one row per configured AI provider per tenant. The
--                           key is sealed with AES-256-GCM inside the Edge
--                           Function ai-provider-manage (secret HM_SECRET_BOX_KEY)
--                           before it reaches the database. The sealed value is
--                           never readable by the app: authenticated users get
--                           column grants on the metadata only, admins only.
--   tenant_ai_usage_logs    every Copilot, Telegram or WhatsApp AI call: tokens,
--                           estimated cost, latency. Admins read the tenant's
--                           log; everyone reads their own rows.
--   rr_ai_month_tokens()    tokens used this month by my tenant (for the cap bar).
--
-- Writes happen only in Edge Functions with the service role, after the
-- function has checked the caller is an admin of the tenant (Owner = admin here).
-- Safe to re-run. No existing data changes.
--
-- To reverse:
--   drop function if exists public.rr_ai_month_tokens();
--   drop table if exists public.tenant_ai_usage_logs;
--   drop table if exists public.tenant_ai_providers;

set client_min_messages = warning;

create table if not exists public.tenant_ai_providers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  provider text not null check (provider in ('openai', 'anthropic', 'google', 'xai', 'openrouter', 'openai_compatible')),
  label text not null default '',
  base_url text not null default '',
  default_fast_model text not null default '',
  default_reasoning_model text not null default '',
  audio_model text not null default '',
  encrypted_api_key text not null check (encrypted_api_key like 'hmgcm:v1:%'),
  key_last4 text not null default '' check (length(key_last4) <= 4),
  monthly_token_limit bigint check (monthly_token_limit is null or monthly_token_limit >= 0),
  is_active boolean not null default true,
  is_default boolean not null default false,
  last_tested_at timestamptz,
  last_test_status text not null default 'untested' check (last_test_status in ('untested', 'ok', 'failed')),
  last_test_message text not null default '',
  created_by uuid references public.app_users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists tenant_ai_providers_tenant_idx on public.tenant_ai_providers (tenant_id, is_active);
create unique index if not exists tenant_ai_providers_one_default on public.tenant_ai_providers (tenant_id) where is_default;

alter table public.tenant_ai_providers enable row level security;
revoke all on public.tenant_ai_providers from anon, authenticated;
-- Metadata only. encrypted_api_key is deliberately not granted.
grant select (id, tenant_id, provider, label, base_url, default_fast_model, default_reasoning_model, audio_model,
  key_last4, monthly_token_limit, is_active, is_default, last_tested_at, last_test_status, last_test_message,
  created_by, created_at, updated_at) on public.tenant_ai_providers to authenticated;
drop policy if exists "Tenant isolation" on public.tenant_ai_providers;
create policy "Tenant isolation" on public.tenant_ai_providers as restrictive for all to authenticated
  using (public.rr_same_tenant(tenant_id)) with check (public.rr_same_tenant(tenant_id));
drop policy if exists "Admins read" on public.tenant_ai_providers;
create policy "Admins read" on public.tenant_ai_providers for select to authenticated
  using (public.rr_is_admin());

create table if not exists public.tenant_ai_usage_logs (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  user_id uuid references public.app_users (id) on delete set null,
  provider text not null default '',
  model text not null default '',
  feature text not null default '',
  channel text not null default 'app' check (channel in ('app', 'telegram', 'whatsapp', 'mcp', 'system')),
  prompt_tokens integer not null default 0 check (prompt_tokens >= 0),
  completion_tokens integer not null default 0 check (completion_tokens >= 0),
  estimated_cost_usd numeric(12, 6) not null default 0,
  latency_ms integer not null default 0,
  ok boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists tenant_ai_usage_logs_month_idx on public.tenant_ai_usage_logs (tenant_id, created_at desc);

alter table public.tenant_ai_usage_logs enable row level security;
revoke all on public.tenant_ai_usage_logs from anon, authenticated;
grant select on public.tenant_ai_usage_logs to authenticated;
drop policy if exists "Tenant isolation" on public.tenant_ai_usage_logs;
create policy "Tenant isolation" on public.tenant_ai_usage_logs as restrictive for all to authenticated
  using (public.rr_same_tenant(tenant_id)) with check (public.rr_same_tenant(tenant_id));
drop policy if exists "Own or admins read" on public.tenant_ai_usage_logs;
create policy "Own or admins read" on public.tenant_ai_usage_logs for select to authenticated
  using (user_id = public.rr_current_user_id() or public.rr_is_admin());

create or replace function public.rr_ai_month_tokens()
returns bigint
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(sum(prompt_tokens + completion_tokens), 0)::bigint
    from public.tenant_ai_usage_logs
   where tenant_id = public.rr_my_tenant_id()
     and created_at >= date_trunc('month', now())
$$;
revoke all on function public.rr_ai_month_tokens() from public, anon;
grant execute on function public.rr_ai_month_tokens() to authenticated;

do $$
begin
  if to_regprocedure('public.rr_mcp_key_id()') is not null then
    drop policy if exists "AI never reads" on public.tenant_ai_providers;
    create policy "AI never reads" on public.tenant_ai_providers as restrictive for all to authenticated
      using (public.rr_mcp_key_id() is null);
  end if;
end $$;

notify pgrst, 'reload schema';

-- Older blanket migrations add "Staff full access" / "Viewers read" on re-run: drop them again.
do $$
declare t text;
begin
  foreach t in array array['tenant_ai_providers', 'tenant_ai_usage_logs'] loop
    execute format('drop policy if exists "Staff full access" on public.%I', t);
    execute format('drop policy if exists "Viewers read" on public.%I', t);
    execute format('drop policy if exists "Authenticated users full access" on public.%I', t);
  end loop;
end $$;
