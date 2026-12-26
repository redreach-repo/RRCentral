-- HighMast Phase 4C: two-way WhatsApp Business Cloud API per tenant.
--
--   tenant_whatsapp_configs  one Meta number per tenant. access_token, app_secret
--                            and webhook_verify_token are sealed with AES-256-GCM
--                            in the Edge Function integration-manage (secret
--                            HM_SECRET_BOX_KEY) before they reach the database.
--                            Admins (Owner/Admin) read the metadata only; the
--                            sealed columns have no grant at all.
--   whatsapp_messages        every inbound and outbound message, linked to the
--                            client. Cloud API rows are written only by the
--                            whatsapp-webhook / whatsapp-cloud-send functions.
--                            Staff may add one kind of row themselves: a wa.me
--                            touchpoint ("opened WhatsApp to the client").
--   rr_whatsapp_timeline()   trigger: each message also lands on the client's
--                            timeline (account_activities).
--
-- The AI never sends: whatsapp-cloud-send needs a signed-in person pressing Send.
-- Safe to re-run. No existing data changes.
--
-- To reverse:
--   drop trigger if exists rr_whatsapp_timeline on public.whatsapp_messages;
--   drop function if exists public.rr_whatsapp_timeline();
--   drop table if exists public.whatsapp_messages;
--   drop table if exists public.tenant_whatsapp_configs;

set client_min_messages = warning;

create table if not exists public.tenant_whatsapp_configs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null unique references public.tenants (id) on delete cascade,
  phone_number_id text not null check (phone_number_id ~ '^[0-9]{5,30}$'),
  waba_id text not null default '' check (waba_id = '' or waba_id ~ '^[0-9]{5,30}$'),
  display_phone text not null default '',
  access_token text not null check (access_token like 'hmgcm:v1:%'),
  app_secret text not null check (app_secret like 'hmgcm:v1:%'),
  webhook_verify_token text not null check (webhook_verify_token like 'hmgcm:v1:%'),
  token_last4 text not null default '' check (length(token_last4) <= 4),
  is_active boolean not null default true,
  last_tested_at timestamptz,
  last_test_status text not null default 'untested' check (last_test_status in ('untested', 'ok', 'failed')),
  last_test_message text not null default '',
  last_webhook_at timestamptz,
  created_by uuid references public.app_users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists tenant_whatsapp_configs_phone on public.tenant_whatsapp_configs (phone_number_id);

alter table public.tenant_whatsapp_configs enable row level security;
revoke all on public.tenant_whatsapp_configs from anon, authenticated;
grant select (id, tenant_id, phone_number_id, waba_id, display_phone, token_last4, is_active, last_tested_at,
  last_test_status, last_test_message, last_webhook_at, created_by, created_at, updated_at)
  on public.tenant_whatsapp_configs to authenticated;
drop policy if exists "Tenant isolation" on public.tenant_whatsapp_configs;
create policy "Tenant isolation" on public.tenant_whatsapp_configs as restrictive for all to authenticated
  using (public.rr_same_tenant(tenant_id)) with check (public.rr_same_tenant(tenant_id));
drop policy if exists "Admins read" on public.tenant_whatsapp_configs;
create policy "Admins read" on public.tenant_whatsapp_configs for select to authenticated
  using (public.rr_is_admin());

create table if not exists public.whatsapp_messages (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.rr_my_tenant_id() references public.tenants (id) on delete cascade,
  client_id uuid references public.clients (id) on delete set null,
  contact_phone text not null check (contact_phone ~ '^[0-9]{6,15}$'),
  contact_name text not null default '',
  direction text not null check (direction in ('inbound', 'outbound')),
  channel text not null default 'cloud_api' check (channel in ('cloud_api', 'wa_me')),
  wa_message_id text,
  template_name text not null default '',
  body_text text not null default '' check (length(body_text) <= 4096),
  media_url text not null default '',
  media_type text not null default '',
  status text not null default 'queued' check (status in ('queued', 'sent', 'delivered', 'read', 'failed')),
  error_text text not null default '',
  doc_type text not null default '' check (doc_type in ('', 'quotation', 'invoice', 'agreement', 'delivery_note')),
  doc_ref text not null default '',
  user_id uuid references public.app_users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists whatsapp_messages_wamid on public.whatsapp_messages (tenant_id, wa_message_id) where wa_message_id is not null;
create index if not exists whatsapp_messages_client_idx on public.whatsapp_messages (tenant_id, client_id, created_at desc);
create index if not exists whatsapp_messages_phone_idx on public.whatsapp_messages (tenant_id, contact_phone, created_at desc);

alter table public.whatsapp_messages enable row level security;
revoke all on public.whatsapp_messages from anon, authenticated;
grant select, insert on public.whatsapp_messages to authenticated;
drop policy if exists "Tenant isolation" on public.whatsapp_messages;
create policy "Tenant isolation" on public.whatsapp_messages as restrictive for all to authenticated
  using (public.rr_same_tenant(tenant_id)) with check (public.rr_same_tenant(tenant_id));
drop policy if exists "Staff read" on public.whatsapp_messages;
create policy "Staff read" on public.whatsapp_messages for select to authenticated
  using (public.rr_is_staff());
-- The only row a person writes: "I opened WhatsApp to this client" (wa.me).
drop policy if exists "Staff log wa.me touchpoints" on public.whatsapp_messages;
create policy "Staff log wa.me touchpoints" on public.whatsapp_messages for insert to authenticated
  with check (
    public.rr_is_staff()
    and channel = 'wa_me'
    and direction = 'outbound'
    and status = 'sent'
    and wa_message_id is null
    and user_id = public.rr_current_user_id()
  );

-- Every message also lands on the client's timeline.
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
  if new.client_id is null then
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

-- AI connector keys (MCP) never read WhatsApp secrets or conversations.
do $$
begin
  if to_regprocedure('public.rr_mcp_key_id()') is not null then
    drop policy if exists "AI never reads" on public.tenant_whatsapp_configs;
    create policy "AI never reads" on public.tenant_whatsapp_configs as restrictive for all to authenticated
      using (public.rr_mcp_key_id() is null);
    drop policy if exists "AI never reads" on public.whatsapp_messages;
    create policy "AI never reads" on public.whatsapp_messages as restrictive for all to authenticated
      using (public.rr_mcp_key_id() is null);
  end if;
end $$;

notify pgrst, 'reload schema';

-- Older blanket migrations add "Staff full access" / "Viewers read" on re-run: drop them again.
do $$
declare t text;
begin
  foreach t in array array['tenant_whatsapp_configs', 'whatsapp_messages'] loop
    execute format('drop policy if exists "Staff full access" on public.%I', t);
    execute format('drop policy if exists "Viewers read" on public.%I', t);
    execute format('drop policy if exists "Authenticated users full access" on public.%I', t);
  end loop;
end $$;
