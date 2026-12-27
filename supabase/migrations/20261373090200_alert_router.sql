-- HighMast Phase 1B, part 3: channel-agnostic alerts.
--
-- Each team member chooses, per alert, how it reaches them: in the app,
-- WhatsApp, Telegram or email. Three alerts for now:
--   quote_approved   a client accepts or signs a quote (status moves to Accepted)
--   client_message   a client writes: a WhatsApp message comes in, or a client
--                    replies on a support ticket
--   invoice_overdue  an invoice passes its due date unpaid (checked by the
--                    alert-router function on every run)
--
-- Who can get them: admins and managers get all three. Sales get
-- quote_approved for quotes they made. Staff and viewers get none.
-- With no saved choice a member gets in-app alerts only.
--
-- No duplicates: every alert has an event key (for example
-- quote:<id>:accepted) and alert_deliveries is unique on
-- (user, event type, event key, channel), so the same alert can never be
-- queued twice for the same channel. The alert-router function claims
-- pending rows (status sending), sends once, then marks sent or failed. A
-- row stuck in sending is marked failed, never sent again (at most once).
--
-- Needs: 20261373090000. Safe to re-run. No existing data changes.
--
-- To reverse:
--   drop table if exists public.alert_deliveries, public.alert_preferences;
--   drop function if exists public.rr_alert_emit(uuid, text, text, text, text, text, uuid), ...

set client_min_messages = warning;

create table if not exists public.alert_preferences (
  user_id uuid primary key references public.app_users (id) on delete cascade,
  tenant_id uuid not null references public.tenants (id) on delete cascade
    default 'a0000000-0000-4000-8000-000000000001'::uuid,
  quote_approved text[] not null default array['in_app'],
  client_message text[] not null default array['in_app'],
  invoice_overdue text[] not null default array['in_app'],
  whatsapp_phone text not null default '' check (whatsapp_phone = '' or whatsapp_phone ~ '^\+?[0-9]{8,15}$'),
  updated_at timestamptz not null default now(),
  constraint alert_preferences_channels check (
    quote_approved <@ array['in_app', 'whatsapp', 'telegram', 'email']
    and client_message <@ array['in_app', 'whatsapp', 'telegram', 'email']
    and invoice_overdue <@ array['in_app', 'whatsapp', 'telegram', 'email'])
);

create table if not exists public.alert_deliveries (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  user_id uuid not null references public.app_users (id) on delete cascade,
  event_type text not null check (event_type in ('quote_approved', 'client_message', 'invoice_overdue')),
  event_key text not null check (length(event_key) between 3 and 200),
  channel text not null check (channel in ('in_app', 'whatsapp', 'telegram', 'email')),
  title text not null check (length(title) <= 200),
  body text not null default '' check (length(body) <= 1000),
  link text not null default '' check (link = '' or link ~ '^/[A-Za-z0-9/_?=&#.-]*$'),
  status text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'failed', 'skipped')),
  attempts int not null default 0,
  error text not null default '' check (length(error) <= 300),
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  sent_at timestamptz,
  read_at timestamptz,
  unique (user_id, event_type, event_key, channel)
);
create index if not exists alert_deliveries_pending_idx on public.alert_deliveries (status, created_at) where status in ('pending', 'sending');
create index if not exists alert_deliveries_inbox_idx on public.alert_deliveries (user_id, created_at desc) where channel = 'in_app';

create or replace function public.rr_alert_pref_stamp()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  select u.tenant_id into new.tenant_id from public.app_users u where u.id = new.user_id;
  new.updated_at := now();
  -- Sales cannot take overdue invoice alerts (they hold company money).
  if (select u.role from public.app_users u where u.id = new.user_id) not in ('admin', 'manager') then
    new.invoice_overdue := '{}';
    new.client_message := '{}';
  end if;
  return new;
end;
$$;
drop trigger if exists rr_alert_pref_stamp on public.alert_preferences;
create trigger rr_alert_pref_stamp before insert or update on public.alert_preferences
  for each row execute function public.rr_alert_pref_stamp();

alter table public.alert_preferences enable row level security;
alter table public.alert_deliveries enable row level security;
revoke all on public.alert_preferences, public.alert_deliveries from anon, authenticated;
grant select, insert, update on public.alert_preferences to authenticated;
grant select on public.alert_deliveries to authenticated;

do $$
declare
  t text;
begin
  foreach t in array array['alert_preferences', 'alert_deliveries'] loop
    execute format('drop policy if exists "Tenant isolation" on public.%I', t);
    execute format('create policy "Tenant isolation" on public.%I as restrictive for all to authenticated
      using (public.rr_same_tenant(tenant_id)) with check (public.rr_same_tenant(tenant_id))', t);
    execute format('drop policy if exists "Staff full access" on public.%I', t);
    execute format('drop policy if exists "Viewers read" on public.%I', t);
  end loop;
end $$;
drop policy if exists "Own alert choices" on public.alert_preferences;
create policy "Own alert choices" on public.alert_preferences for all to authenticated
  using (user_id = public.rr_current_user_id()) with check (user_id = public.rr_current_user_id());
drop policy if exists "Own alerts" on public.alert_deliveries;
create policy "Own alerts" on public.alert_deliveries for select to authenticated
  using (user_id = public.rr_current_user_id());
drop policy if exists "Admins see delivery status" on public.alert_deliveries;
create policy "Admins see delivery status" on public.alert_deliveries for select to authenticated
  using (public.rr_is_admin());

drop trigger if exists rr_audit on public.alert_preferences;
create trigger rr_audit after insert or update or delete on public.alert_preferences
  for each row execute function public.rr_audit_trigger();

-- Queue one alert for everyone who should get it. Idempotent: the same
-- (event type, key) for the same person and channel is only ever queued once.
-- p_only_user: Sales who made the quote also get quote_approved.
create or replace function public.rr_alert_emit(
  p_tenant uuid, p_event text, p_key text, p_title text, p_body text, p_link text, p_also_user uuid default null
)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  n int := 0;
  added int;
  m record;
  ch text;
  chans text[];
begin
  if p_event not in ('quote_approved', 'client_message', 'invoice_overdue') or p_tenant is null then
    return 0;
  end if;
  for m in
    select u.id, u.role, ap.quote_approved, ap.client_message, ap.invoice_overdue
    from public.app_users u
    left join public.alert_preferences ap on ap.user_id = u.id
    where u.tenant_id = p_tenant and u.active
      and (u.role in ('admin', 'manager')
           or (p_event = 'quote_approved' and u.role = 'sales' and u.id = p_also_user))
  loop
    chans := case p_event
      when 'quote_approved' then coalesce(m.quote_approved, array['in_app'])
      when 'client_message' then coalesce(m.client_message, array['in_app'])
      else coalesce(m.invoice_overdue, array['in_app']) end;
    foreach ch in array chans loop
      insert into public.alert_deliveries (tenant_id, user_id, event_type, event_key, channel, title, body, link, status, sent_at)
      values (p_tenant, m.id, p_event, left(p_key, 200), ch, left(coalesce(p_title, ''), 200), left(coalesce(p_body, ''), 1000),
              case when coalesce(p_link, '') ~ '^/[A-Za-z0-9/_?=&#.-]*$' then p_link else '' end,
              case when ch = 'in_app' then 'sent' else 'pending' end,
              case when ch = 'in_app' then now() end)
      on conflict (user_id, event_type, event_key, channel) do nothing;
      get diagnostics added = row_count;
      n := n + added;
    end loop;
  end loop;
  return n;
end;
$$;
revoke all on function public.rr_alert_emit(uuid, text, text, text, text, text, uuid) from public, anon, authenticated;
grant execute on function public.rr_alert_emit(uuid, text, text, text, text, text, uuid) to service_role;

-- Quote approved (Accepted), however it happened: portal, accept link, by hand.
create or replace function public.rr_alert_on_quote()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  maker uuid;
begin
  if new.status = 'Accepted' and old.status is distinct from 'Accepted' then
    select u.id into maker from public.app_users u where lower(u.email) = lower(coalesce(new.created_by, '')) limit 1;
    perform public.rr_alert_emit(new.tenant_id, 'quote_approved', 'quote:' || new.id || ':accepted',
      'Quote ' || coalesce(nullif(new.reference_number, ''), 'without a number') || ' approved',
      coalesce(nullif(new.client, ''), 'A client') || ' accepted the quote.', '/quotations', maker);
  end if;
  return new;
end;
$$;
drop trigger if exists rr_alert_on_quote on public.quotations;
create trigger rr_alert_on_quote after update of status on public.quotations
  for each row execute function public.rr_alert_on_quote();

-- A client writes: inbound WhatsApp message or a client reply on a ticket.
create or replace function public.rr_alert_on_client_message()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  who text;
  t uuid;
begin
  if tg_table_name = 'whatsapp_messages' then
    if new.direction <> 'inbound' then
      return new;
    end if;
    who := coalesce(nullif(new.contact_name, ''), new.contact_phone, 'A client');
    perform public.rr_alert_emit(new.tenant_id, 'client_message', 'whatsapp:' || new.id,
      'WhatsApp from ' || who, left(coalesce(new.body_text, ''), 200), '/whatsapp', null);
  elsif tg_table_name = 'ticket_messages' then
    if new.author_kind <> 'contact' or new.is_internal_note then
      return new;
    end if;
    select tk.tenant_id into t from public.tickets tk where tk.id = new.ticket_id;
    perform public.rr_alert_emit(coalesce(t, new.tenant_id), 'client_message', 'ticket_message:' || new.id,
      'Client reply on a support ticket', left(coalesce(new.body, ''), 200), '/support', null);
  end if;
  return new;
end;
$$;
do $$
begin
  if to_regclass('public.whatsapp_messages') is not null then
    drop trigger if exists rr_alert_on_client_message on public.whatsapp_messages;
    create trigger rr_alert_on_client_message after insert on public.whatsapp_messages
      for each row execute function public.rr_alert_on_client_message();
  end if;
  if to_regclass('public.ticket_messages') is not null then
    drop trigger if exists rr_alert_on_client_message on public.ticket_messages;
    create trigger rr_alert_on_client_message after insert on public.ticket_messages
      for each row execute function public.rr_alert_on_client_message();
  end if;
end $$;

-- Overdue invoices: issued, unpaid, due date passed (in the last year). The
-- key holds the invoice id only, so each invoice alerts once however often
-- this runs. Due date = invoice date + payment terms days ("Net 30",
-- "30 days"), the same rule as app/src/lib/contractBilling.ts invoiceDueDate.
create or replace function public.rr_invoice_term_days(p_terms text)
returns int
language sql
immutable
as $$
  select coalesce(
    (regexp_match(coalesce(p_terms, ''), 'net\s*([0-9]{1,3})', 'i'))[1]::int,
    (regexp_match(coalesce(p_terms, ''), '([0-9]{1,3})\s*days?', 'i'))[1]::int,
    0)
$$;

create or replace function public.rr_alert_scan_overdue(p_today date default current_date)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  n int := 0;
  r record;
begin
  for r in
    select i.id, i.tenant_id, i.reference_number, i.client, i.date + public.rr_invoice_term_days(i.payment_terms) as due
    from public.invoices i
    where i.date is not null
      and lower(trim(coalesce(i.status, ''))) not in ('draft', 'cancelled')
      and lower(coalesce(i.payment_status, '')) <> 'paid'
      and i.date + public.rr_invoice_term_days(i.payment_terms) < p_today
      and i.date + public.rr_invoice_term_days(i.payment_terms) >= p_today - 365
    order by i.date
    limit 500
  loop
    n := n + public.rr_alert_emit(r.tenant_id, 'invoice_overdue', 'invoice:' || r.id || ':overdue',
      'Invoice ' || coalesce(nullif(r.reference_number, ''), 'without a number') || ' is overdue',
      coalesce(nullif(r.client, ''), 'A client') || ' has not paid. It was due ' || to_char(r.due, 'DD Mon YYYY') || '.',
      '/receivables', null);
  end loop;
  return n;
end;
$$;
revoke all on function public.rr_alert_scan_overdue(date) from public, anon, authenticated;
grant execute on function public.rr_alert_scan_overdue(date) to service_role;

-- Worker: claim pending rows once. Stuck rows (sending for over 10 minutes)
-- fail and are never sent again.
create or replace function public.rr_alert_claim(p_limit int default 50)
returns setof public.alert_deliveries
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.alert_deliveries d set status = 'failed', error = 'Stopped while sending; not retried so it cannot arrive twice'
    where d.status = 'sending' and d.claimed_at < now() - interval '10 minutes';
  return query
    update public.alert_deliveries d set status = 'sending', claimed_at = now(), attempts = d.attempts + 1
    where d.id in (
      select x.id from public.alert_deliveries x
      where x.status = 'pending' and x.channel <> 'in_app'
      order by x.created_at
      limit greatest(1, least(coalesce(p_limit, 50), 200))
      for update skip locked)
    returning d.*;
end;
$$;
revoke all on function public.rr_alert_claim(int) from public, anon, authenticated;
grant execute on function public.rr_alert_claim(int) to service_role;

create or replace function public.rr_alert_finish(p_id uuid, p_ok boolean, p_error text default '', p_skip boolean default false)
returns void
language sql
security definer
set search_path = public
as $$
  update public.alert_deliveries d
    set status = case when p_ok then 'sent' when p_skip then 'skipped' else 'failed' end,
        sent_at = case when p_ok then now() end,
        error = left(coalesce(p_error, ''), 300)
  where d.id = p_id and d.status = 'sending'
$$;
revoke all on function public.rr_alert_finish(uuid, boolean, text, boolean) from public, anon, authenticated;
grant execute on function public.rr_alert_finish(uuid, boolean, text, boolean) to service_role;

-- In-app: mark my alerts read.
create or replace function public.rr_alert_mark_read(p_ids uuid[] default null)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  n int;
begin
  update public.alert_deliveries d set read_at = now()
    where d.user_id = public.rr_current_user_id() and d.channel = 'in_app' and d.read_at is null
      and (p_ids is null or d.id = any (p_ids));
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.rr_alert_mark_read(uuid[]) from public, anon;
grant execute on function public.rr_alert_mark_read(uuid[]) to authenticated;

comment on table public.alert_deliveries is
  'Phase 1B alerts: one row per person, alert and channel (unique, so no duplicates). in_app rows are the in-app inbox.';

notify pgrst, 'reload schema';
