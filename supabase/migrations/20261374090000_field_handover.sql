-- HighMast Field Handover: samples, delivery note signing, driver drop-off
-- links and client Magic Receipts.
--
-- What this adds
--   * handover-media: a private storage bucket for handover photos and
--     signatures. Path: <tenant>/<sample_loan|delivery_note>/<record id>/<file>.
--     The browser uploads straight to it (never through Vercel). Team members
--     read and add files only for records they can see; nobody changes or
--     deletes a file (it is the evidence of the handover). The app shows
--     files through short-lived signed URLs.
--   * sample_loans + sample_loan_items: samples handed to clients, item by
--     item, with handover and return photos and signatures. The sample's
--     status is worked out from the item quantities (see rr_sample_status).
--   * handover_tokens: single-use Driver / Courier Drop-Off Links (48 hours)
--     and Client Magic Receipt links (90 days). Only a SHA-256 of the token
--     is stored; the token itself is shown once.
--   * delivery_notes: recipient, signature, GPS, photos and receipt columns
--     (all nullable, added only when missing).
--   * Alerts: overdue samples, client actions on a Magic Receipt and a signed
--     drop-off join the existing alert router (in-app, Telegram, WhatsApp,
--     email by each person's choice).
--
-- Who: admins, managers and Sales (Sales only for their own clients when the
-- Sales lockdown is on, plus samples they logged themselves). Staff and
-- viewers do not see samples. Drivers use the drop-off link (no sign in).
--
-- Needs: 20261332090000 (Sales lockdown), 20261373090200 (alert router).
-- Safe to re-run. No existing data changes.
--
-- To reverse:
--   drop table if exists public.handover_tokens, public.sample_loan_items, public.sample_loans, public.sample_code_counters;
--   alter table public.delivery_notes drop column if exists source_quote_id, drop column if exists source_po_id,
--     drop column if exists recipient_name, drop column if exists recipient_email, drop column if exists recipient_phone,
--     drop column if exists handed_over_by, drop column if exists site_location, drop column if exists delivered_signature_path,
--     drop column if exists delivered_signed_at, drop column if exists delivered_gps, drop column if exists delivery_photo_paths,
--     drop column if exists receipt_emailed_at, drop column if exists receipt_emailed_to;

set client_min_messages = warning;

do $$
begin
  if to_regprocedure('public.rr_sales_client_ids()') is null then
    raise exception 'Run 20261332090000_sales_own_clients.sql first.';
  end if;
  if to_regprocedure('public.rr_alert_emit(uuid, text, text, text, text, text, uuid)') is null then
    raise exception 'Run 20261373090200_alert_router.sql first.';
  end if;
  if to_regclass('public.delivery_notes') is null then
    raise exception 'Run the delivery notes SQL first (delivery_notes is missing).';
  end if;
end $$;

------------------------------------------------------------
-- 1. Samples
------------------------------------------------------------
create table if not exists public.sample_code_counters (
  tenant_id uuid primary key references public.tenants (id) on delete cascade,
  last_seq int not null default 0
);
alter table public.sample_code_counters enable row level security;
revoke all on public.sample_code_counters from anon, authenticated;

create table if not exists public.sample_loans (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade
    default 'a0000000-0000-4000-8000-000000000001'::uuid,
  sample_code text not null default '' check (length(sample_code) <= 30),
  client_id uuid references public.clients (id) on delete set null,
  deal_id uuid,
  division text not null default '' check (length(division) <= 40),
  contact_name text not null default '' check (length(contact_name) <= 200),
  contact_email text check (contact_email is null or length(contact_email) <= 254),
  contact_phone text check (contact_phone is null or length(contact_phone) <= 40),
  recipient_name text not null default '' check (length(recipient_name) <= 200),
  handed_over_by text not null default '' check (length(handed_over_by) <= 200),
  site_location text not null default '' check (length(site_location) <= 300),
  estimated_value_aed numeric(14, 2) check (estimated_value_aed is null or estimated_value_aed >= 0),
  given_at timestamptz not null default now(),
  return_due_date date not null default (current_date + 7),
  returned_at timestamptz,
  status text not null default 'out'
    check (status in ('out', 'partially_returned', 'held_for_order', 'adjusted_in_order', 'returned', 'kept_billed', 'lost')),
  adjusted_document_type text check (adjusted_document_type is null or adjusted_document_type in ('quote', 'delivery_note', 'invoice')),
  adjusted_document_id text check (adjusted_document_id is null or length(adjusted_document_id) <= 80),
  notes text not null default '' check (length(notes) <= 4000),
  handover_photo_paths text[] not null default '{}',
  handover_signature_path text,
  handover_signed_at timestamptz,
  handover_gps jsonb,
  return_photo_paths text[] not null default '{}',
  return_signature_path text,
  return_signed_at timestamptz,
  return_condition text check (return_condition is null or return_condition in ('good', 'damaged', 'missing')),
  receipt_emailed_at timestamptz,
  receipt_emailed_to text check (receipt_emailed_to is null or length(receipt_emailed_to) <= 600),
  client_action_status text check (client_action_status is null or client_action_status in ('approved_for_quote', 'ready_for_pickup')),
  client_action_at timestamptz,
  created_by uuid references public.app_users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint sample_loans_photo_count check (cardinality(handover_photo_paths) <= 6 and cardinality(return_photo_paths) <= 6)
);
create unique index if not exists sample_loans_code_idx on public.sample_loans (tenant_id, sample_code) where sample_code <> '';
create index if not exists sample_loans_client_idx on public.sample_loans (tenant_id, client_id, status);
create index if not exists sample_loans_due_idx on public.sample_loans (tenant_id, return_due_date) where status in ('out', 'partially_returned');
create index if not exists sample_loans_deal_idx on public.sample_loans (deal_id) where deal_id is not null;

create table if not exists public.sample_loan_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade
    default 'a0000000-0000-4000-8000-000000000001'::uuid,
  sample_loan_id uuid not null references public.sample_loans (id) on delete cascade,
  item_name text not null check (length(item_name) between 1 and 300),
  unit_value_aed numeric(14, 2) check (unit_value_aed is null or unit_value_aed >= 0),
  qty_given int not null default 1 check (qty_given between 1 and 100000),
  qty_returned int not null default 0 check (qty_returned >= 0),
  qty_held_for_order int not null default 0 check (qty_held_for_order >= 0),
  qty_adjusted_in_order int not null default 0 check (qty_adjusted_in_order >= 0),
  qty_kept_billed int not null default 0 check (qty_kept_billed >= 0),
  qty_lost int not null default 0 check (qty_lost >= 0),
  return_condition text check (return_condition is null or return_condition in ('good', 'damaged', 'missing')),
  returned_at timestamptz,
  item_notes text check (item_notes is null or length(item_notes) <= 1000),
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  constraint sample_loan_items_qty_fits check (
    qty_returned + qty_held_for_order + qty_adjusted_in_order + qty_kept_billed + qty_lost <= qty_given)
);
create index if not exists sample_loan_items_loan_idx on public.sample_loan_items (sample_loan_id, sort_order);

-- The overall status from the item quantities. Same rules as
-- app/src/lib/handover/fieldHandover.ts deriveSampleStatus:
--   something still out:  nothing settled yet -> out, else partially_returned
--   nothing out, some held for an order       -> held_for_order (still open, no nagging)
--   all settled: all lost -> lost; any adjusted -> adjusted_in_order;
--                any kept -> kept_billed; else returned
create or replace function public.rr_sample_status(
  p_given bigint, p_returned bigint, p_held bigint, p_adjusted bigint, p_kept bigint, p_lost bigint
)
returns text
language sql
immutable
as $$
  select case
    when coalesce(p_given, 0) <= 0 then 'out'
    when p_given - (p_returned + p_held + p_adjusted + p_kept + p_lost) > 0 then
      case when (p_returned + p_held + p_adjusted + p_kept + p_lost) = 0 then 'out' else 'partially_returned' end
    when p_held > 0 then 'held_for_order'
    when p_lost = p_given then 'lost'
    when p_adjusted > 0 then 'adjusted_in_order'
    when p_kept > 0 then 'kept_billed'
    else 'returned'
  end
$$;

create or replace function public.rr_sample_rollup(p_loan uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  g bigint; r bigint; h bigint; a bigint; k bigint; l bigint; n int;
  st text;
begin
  select coalesce(sum(qty_given), 0), coalesce(sum(qty_returned), 0), coalesce(sum(qty_held_for_order), 0),
         coalesce(sum(qty_adjusted_in_order), 0), coalesce(sum(qty_kept_billed), 0), coalesce(sum(qty_lost), 0), count(*)
    into g, r, h, a, k, l, n
  from public.sample_loan_items where sample_loan_id = p_loan;
  if n = 0 then
    return;
  end if;
  st := public.rr_sample_status(g, r, h, a, k, l);
  update public.sample_loans s
     set status = st,
         returned_at = case
           when st in ('returned', 'kept_billed', 'lost', 'adjusted_in_order') then coalesce(s.returned_at, now())
           else null end,
         updated_at = now()
   where s.id = p_loan
     and (s.status is distinct from st
          or (st in ('returned', 'kept_billed', 'lost', 'adjusted_in_order')) <> (s.returned_at is not null));
end;
$$;
revoke all on function public.rr_sample_rollup(uuid) from public, anon, authenticated;

-- Loans: tenant, code, maker, handed over by.
create or replace function public.rr_sample_loan_stamp()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := public.rr_current_user_id();
  t uuid;
  seq int;
begin
  if tg_op = 'INSERT' then
    new.tenant_id := coalesce(public.rr_my_tenant_id(), new.tenant_id);
    new.created_by := coalesce(new.created_by, me);
    if coalesce(new.sample_code, '') = '' then
      insert into public.sample_code_counters as c (tenant_id, last_seq) values (new.tenant_id, 1)
      on conflict (tenant_id) do update set last_seq = c.last_seq + 1
      returning last_seq into seq;
      new.sample_code := 'SMP-' || lpad(seq::text, 4, '0');
    end if;
    if coalesce(new.handed_over_by, '') = '' and me is not null then
      select coalesce(nullif(u.name, ''), u.email) into new.handed_over_by from public.app_users u where u.id = me;
    end if;
  else
    new.tenant_id := old.tenant_id;
    new.sample_code := old.sample_code;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
  end if;
  if new.client_id is not null then
    select c.tenant_id into t from public.clients c where c.id = new.client_id;
    if t is distinct from new.tenant_id then
      raise exception 'That client is not in this workspace' using errcode = '23514';
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists rr_sample_loan_stamp on public.sample_loans;
create trigger rr_sample_loan_stamp before insert or update on public.sample_loans
  for each row execute function public.rr_sample_loan_stamp();

-- Items: tenant follows the loan; returned_at per item when settled.
create or replace function public.rr_sample_item_stamp()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  t uuid;
begin
  select s.tenant_id into t from public.sample_loans s where s.id = new.sample_loan_id;
  if t is null then
    raise exception 'Unknown sample';
  end if;
  new.tenant_id := t;
  if new.qty_returned + new.qty_held_for_order + new.qty_adjusted_in_order + new.qty_kept_billed + new.qty_lost >= new.qty_given
     and new.qty_held_for_order = 0 then
    new.returned_at := coalesce(new.returned_at, now());
  else
    new.returned_at := null;
  end if;
  return new;
end;
$$;
drop trigger if exists rr_sample_item_stamp on public.sample_loan_items;
create trigger rr_sample_item_stamp before insert or update on public.sample_loan_items
  for each row execute function public.rr_sample_item_stamp();

create or replace function public.rr_sample_item_rollup()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    perform public.rr_sample_rollup(old.sample_loan_id);
    return old;
  end if;
  perform public.rr_sample_rollup(new.sample_loan_id);
  if tg_op = 'UPDATE' and old.sample_loan_id is distinct from new.sample_loan_id then
    perform public.rr_sample_rollup(old.sample_loan_id);
  end if;
  return new;
end;
$$;
drop trigger if exists rr_sample_item_rollup on public.sample_loan_items;
create trigger rr_sample_item_rollup after insert or update or delete on public.sample_loan_items
  for each row execute function public.rr_sample_item_rollup();

-- Who may see a sample: admins and managers in the company; Sales the same
-- unless the Sales lockdown is on, then their own clients and what they logged.
create or replace function public.rr_can_use_sample(p_client uuid, p_created_by uuid)
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select public.rr_is_staff()
    and (not public.rr_sales_locked()
         or p_created_by = public.rr_current_user_id()
         or (p_client is not null and p_client = any (public.rr_sales_client_ids())))
$$;
revoke all on function public.rr_can_use_sample(uuid, uuid) from public, anon;
grant execute on function public.rr_can_use_sample(uuid, uuid) to authenticated;

alter table public.sample_loans enable row level security;
alter table public.sample_loan_items enable row level security;
revoke all on public.sample_loans, public.sample_loan_items from anon, authenticated;
grant select, insert, update on public.sample_loans to authenticated;
grant select, insert, update, delete on public.sample_loan_items to authenticated;

do $$
declare
  t text;
begin
  foreach t in array array['sample_loans', 'sample_loan_items'] loop
    execute format('drop policy if exists "Tenant isolation" on public.%I', t);
    execute format('create policy "Tenant isolation" on public.%I as restrictive for all to authenticated
      using (public.rr_same_tenant(tenant_id)) with check (public.rr_same_tenant(tenant_id))', t);
    execute format('drop policy if exists "Staff full access" on public.%I', t);
    execute format('drop policy if exists "Viewers read" on public.%I', t);
    execute format('drop policy if exists "Authenticated users full access" on public.%I', t);
    execute format('drop trigger if exists rr_audit on public.%I', t);
    execute format('create trigger rr_audit after insert or update or delete on public.%I
      for each row execute function public.rr_audit_trigger()', t);
  end loop;
end $$;

drop policy if exists "Sample team reads" on public.sample_loans;
create policy "Sample team reads" on public.sample_loans for select to authenticated
  using (public.rr_can_use_sample(client_id, created_by));
drop policy if exists "Sample team adds" on public.sample_loans;
create policy "Sample team adds" on public.sample_loans for insert to authenticated
  with check (public.rr_is_staff() and public.rr_can_use_sample(client_id, coalesce(created_by, public.rr_current_user_id())));
drop policy if exists "Sample team edits" on public.sample_loans;
create policy "Sample team edits" on public.sample_loans for update to authenticated
  using (public.rr_can_use_sample(client_id, created_by))
  with check (public.rr_can_use_sample(client_id, created_by));

-- Items follow their sample (the sub-select runs with the caller's own rights).
drop policy if exists "Sample team items" on public.sample_loan_items;
create policy "Sample team items" on public.sample_loan_items for all to authenticated
  using (exists (select 1 from public.sample_loans s where s.id = sample_loan_id))
  with check (exists (select 1 from public.sample_loans s where s.id = sample_loan_id));

-- Move "held for order" quantities into an order (quote, delivery note or
-- invoice), for the held-sample banner. p_moves: [{"item_id": uuid, "qty": int}].
-- Runs with the caller's rights (row level security applies).
create or replace function public.rr_sample_adjust_in_order(
  p_moves jsonb, p_doc_type text, p_doc_id text
)
returns int
language plpgsql
security invoker
set search_path = public
as $$
declare
  m jsonb;
  n int := 0;
  q int;
  loan uuid;
begin
  if p_doc_type not in ('quote', 'delivery_note', 'invoice') then
    raise exception 'Unknown document type' using errcode = '22023';
  end if;
  for m in select * from jsonb_array_elements(coalesce(p_moves, '[]'::jsonb)) loop
    q := greatest(0, coalesce((m ->> 'qty')::int, 0));
    if q = 0 then
      continue;
    end if;
    update public.sample_loan_items i
       set qty_held_for_order = i.qty_held_for_order - least(q, i.qty_held_for_order),
           qty_adjusted_in_order = i.qty_adjusted_in_order + least(q, i.qty_held_for_order)
     where i.id = (m ->> 'item_id')::uuid
       and i.qty_held_for_order > 0
    returning i.sample_loan_id into loan;
    if loan is not null then
      update public.sample_loans s
         set adjusted_document_type = p_doc_type,
             adjusted_document_id = nullif(left(coalesce(p_doc_id, ''), 80), '')
       where s.id = loan;
      n := n + 1;
      loan := null;
    end if;
  end loop;
  return n;
end;
$$;
revoke all on function public.rr_sample_adjust_in_order(jsonb, text, text) from public, anon;
grant execute on function public.rr_sample_adjust_in_order(jsonb, text, text) to authenticated;

------------------------------------------------------------
-- 2. Delivery notes: handover columns
------------------------------------------------------------
alter table public.delivery_notes add column if not exists source_quote_id uuid;
alter table public.delivery_notes add column if not exists source_po_id uuid;
alter table public.delivery_notes add column if not exists recipient_name text;
alter table public.delivery_notes add column if not exists recipient_email text;
alter table public.delivery_notes add column if not exists recipient_phone text;
alter table public.delivery_notes add column if not exists handed_over_by text;
alter table public.delivery_notes add column if not exists site_location text;
alter table public.delivery_notes add column if not exists delivered_signature_path text;
alter table public.delivery_notes add column if not exists delivered_signed_at timestamptz;
alter table public.delivery_notes add column if not exists delivered_gps jsonb;
alter table public.delivery_notes add column if not exists delivery_photo_paths text[];
alter table public.delivery_notes add column if not exists receipt_emailed_at timestamptz;
alter table public.delivery_notes add column if not exists receipt_emailed_to text;
create index if not exists delivery_notes_signed_idx on public.delivery_notes (delivered_signed_at) where delivered_signed_at is not null;

------------------------------------------------------------
-- 3. Drop-off and Magic Receipt tokens
------------------------------------------------------------
create table if not exists public.handover_tokens (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade
    default 'a0000000-0000-4000-8000-000000000001'::uuid,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  purpose text not null check (purpose in ('driver_dropoff', 'client_receipt')),
  target_type text not null check (target_type in ('sample_loan', 'delivery_note')),
  target_id uuid not null,
  stage text not null default 'handover' check (stage in ('handover', 'return')),
  expires_at timestamptz not null,
  used_at timestamptz,
  created_by uuid references public.app_users (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint handover_tokens_life check (
    expires_at > created_at
    and ((purpose = 'driver_dropoff' and expires_at <= created_at + interval '49 hours')
         or (purpose = 'client_receipt' and expires_at <= created_at + interval '91 days')))
);
create index if not exists handover_tokens_target_idx on public.handover_tokens (target_type, target_id, created_at desc);

-- A record the caller can see (row level security of the caller applies).
create or replace function public.rr_handover_target_visible(p_type text, p_id uuid)
returns boolean
language plpgsql
stable
security invoker
set search_path = public
as $$
begin
  if p_type = 'sample_loan' then
    return exists (select 1 from public.sample_loans s where s.id = p_id);
  elsif p_type = 'delivery_note' then
    return exists (select 1 from public.delivery_notes d where d.id = p_id);
  end if;
  return false;
end;
$$;
revoke all on function public.rr_handover_target_visible(text, uuid) from public, anon;
grant execute on function public.rr_handover_target_visible(text, uuid) to authenticated;

create or replace function public.rr_handover_token_stamp()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  t uuid;
begin
  if new.target_type = 'sample_loan' then
    select s.tenant_id into t from public.sample_loans s where s.id = new.target_id;
  else
    select d.tenant_id into t from public.delivery_notes d where d.id = new.target_id;
  end if;
  if t is null then
    raise exception 'Unknown record for this link';
  end if;
  new.tenant_id := t;
  new.created_by := coalesce(new.created_by, public.rr_current_user_id());
  new.created_at := coalesce(new.created_at, now());
  return new;
end;
$$;
drop trigger if exists rr_handover_token_stamp on public.handover_tokens;
create trigger rr_handover_token_stamp before insert on public.handover_tokens
  for each row execute function public.rr_handover_token_stamp();

alter table public.handover_tokens enable row level security;
revoke all on public.handover_tokens from anon, authenticated;
grant select, insert on public.handover_tokens to authenticated;
drop policy if exists "Tenant isolation" on public.handover_tokens;
create policy "Tenant isolation" on public.handover_tokens as restrictive for all to authenticated
  using (public.rr_same_tenant(tenant_id)) with check (public.rr_same_tenant(tenant_id));
drop policy if exists "Staff full access" on public.handover_tokens;
drop policy if exists "Viewers read" on public.handover_tokens;
drop policy if exists "Handover team reads links" on public.handover_tokens;
create policy "Handover team reads links" on public.handover_tokens for select to authenticated
  using (public.rr_is_staff() and public.rr_handover_target_visible(target_type, target_id));
drop policy if exists "Handover team makes links" on public.handover_tokens;
create policy "Handover team makes links" on public.handover_tokens for insert to authenticated
  with check (public.rr_is_staff() and used_at is null and public.rr_handover_target_visible(target_type, target_id));
drop trigger if exists rr_audit on public.handover_tokens;
create trigger rr_audit after insert or update or delete on public.handover_tokens
  for each row execute function public.rr_audit_trigger();

-- The storage key prefix every file of a record must sit under.
create or replace function public.rr_handover_prefix(p_tenant uuid, p_type text, p_id uuid)
returns text
language sql
immutable
as $$
  select p_tenant::text || '/' || p_type || '/' || p_id::text || '/'
$$;

-- Drop-off submit (service role only, called by the field-handover function).
-- Uses the token once: the row is locked, checked and stamped in one step, so
-- two submits of the same link can never both succeed.
create or replace function public.rr_handover_dropoff_complete(
  p_hash text, p_recipient text, p_photos text[], p_signature text, p_gps jsonb
)
returns table (tenant_id uuid, target_type text, target_id uuid, stage text)
language plpgsql
security definer
set search_path = public
as $$
declare
  tok public.handover_tokens%rowtype;
  prefix text;
  p text;
begin
  select * into tok from public.handover_tokens h
   where h.token_hash = p_hash and h.purpose = 'driver_dropoff'
   for update;
  if not found then
    raise exception 'link_invalid' using errcode = 'P0002';
  end if;
  if tok.used_at is not null then
    raise exception 'link_used' using errcode = 'P0001';
  end if;
  if tok.expires_at <= now() then
    raise exception 'link_expired' using errcode = 'P0001';
  end if;
  if length(trim(coalesce(p_recipient, ''))) < 2 then
    raise exception 'recipient_required' using errcode = '22023';
  end if;
  prefix := public.rr_handover_prefix(tok.tenant_id, tok.target_type, tok.target_id);
  if p_signature is null or left(p_signature, length(prefix)) <> prefix or p_signature ~ '\.\.' then
    raise exception 'signature_required' using errcode = '22023';
  end if;
  foreach p in array coalesce(p_photos, '{}') loop
    if left(p, length(prefix)) <> prefix or p ~ '\.\.' then
      raise exception 'photo_path_invalid' using errcode = '22023';
    end if;
  end loop;
  if cardinality(coalesce(p_photos, '{}')) > 6 then
    raise exception 'too_many_photos' using errcode = '22023';
  end if;

  update public.handover_tokens set used_at = now() where id = tok.id;

  if tok.target_type = 'sample_loan' then
    if tok.stage = 'return' then
      -- A driver pickup collects everything still out.
      update public.sample_loan_items i
         set qty_returned = i.qty_returned + (i.qty_given - (i.qty_returned + i.qty_held_for_order
               + i.qty_adjusted_in_order + i.qty_kept_billed + i.qty_lost))
       where i.sample_loan_id = tok.target_id
         and i.qty_given > i.qty_returned + i.qty_held_for_order + i.qty_adjusted_in_order + i.qty_kept_billed + i.qty_lost;
      update public.sample_loans s
         set return_signature_path = p_signature, return_signed_at = now(),
             return_photo_paths = coalesce(p_photos, '{}')
       where s.id = tok.target_id;
    else
      update public.sample_loans s
         set recipient_name = left(trim(p_recipient), 200), handover_signature_path = p_signature,
             handover_signed_at = now(), handover_gps = p_gps,
             handover_photo_paths = (select coalesce(array_agg(x), '{}') from (
               select unnest(s.handover_photo_paths) x union select unnest(coalesce(p_photos, '{}'))) u)
       where s.id = tok.target_id;
    end if;
  else
    update public.delivery_notes d
       set recipient_name = left(trim(p_recipient), 200), received_by = left(trim(p_recipient), 200),
           delivered_signature_path = p_signature, delivered_signed_at = now(), delivered_gps = p_gps,
           delivery_photo_paths = coalesce(p_photos, '{}'), status = 'Delivered'
     where d.id = tok.target_id;
  end if;

  perform public.rr_alert_emit(tok.tenant_id, 'handover_signed', 'handover:' || tok.id,
    'Drop-off signed',
    left(trim(p_recipient), 120) || ' signed for ' ||
      case when tok.target_type = 'sample_loan' then 'a sample' else 'a delivery' end || ' through the driver link.',
    case when tok.target_type = 'sample_loan' then '/samples' else '/delivery-notes' end,
    tok.created_by);

  return query select tok.tenant_id, tok.target_type, tok.target_id, tok.stage;
end;
$$;
revoke all on function public.rr_handover_dropoff_complete(text, text, text[], text, jsonb) from public, anon, authenticated;
grant execute on function public.rr_handover_dropoff_complete(text, text, text[], text, jsonb) to service_role;

-- Client action on a Magic Receipt (service role only). The receipt link can
-- be opened many times until it expires; each action is stamped and alerted.
create or replace function public.rr_sample_client_action(p_hash text, p_action text)
returns table (tenant_id uuid, sample_id uuid, sample_code text)
language plpgsql
security definer
set search_path = public
as $$
declare
  tok public.handover_tokens%rowtype;
  s public.sample_loans%rowtype;
begin
  if p_action not in ('approved_for_quote', 'ready_for_pickup') then
    raise exception 'action_unknown' using errcode = '22023';
  end if;
  select * into tok from public.handover_tokens h
   where h.token_hash = p_hash and h.purpose = 'client_receipt' and h.target_type = 'sample_loan';
  if not found then
    raise exception 'link_invalid' using errcode = 'P0002';
  end if;
  if tok.expires_at <= now() then
    raise exception 'link_expired' using errcode = 'P0001';
  end if;
  select * into s from public.sample_loans x where x.id = tok.target_id for update;
  if not found or s.status not in ('out', 'partially_returned', 'held_for_order') then
    raise exception 'sample_closed' using errcode = 'P0001';
  end if;
  update public.sample_loans x
     set client_action_status = p_action, client_action_at = now()
   where x.id = s.id;
  perform public.rr_alert_emit(s.tenant_id, 'sample_client_action',
    'sample:' || s.id || ':' || p_action || ':' || to_char(now(), 'YYYYMMDDHH24MI'),
    case when p_action = 'approved_for_quote' then 'Client wants a quote for ' else 'Client says pickup is ready for ' end || s.sample_code,
    coalesce(nullif(s.contact_name, ''), nullif(s.recipient_name, ''), 'The client') ||
      case when p_action = 'approved_for_quote' then ' tapped Approve and request quote on the receipt.'
           else ' tapped Ready for pickup on the receipt.' end,
    '/samples?id=' || s.id, s.created_by);
  return query select s.tenant_id, s.id, s.sample_code;
end;
$$;
revoke all on function public.rr_sample_client_action(text, text) from public, anon, authenticated;
grant execute on function public.rr_sample_client_action(text, text) to service_role;

------------------------------------------------------------
-- 4. Storage: handover-media (private)
------------------------------------------------------------
do $$
begin
  if to_regclass('storage.buckets') is null or to_regclass('storage.objects') is null then
    raise notice 'No Supabase Storage here: skipping the handover-media bucket.';
    return;
  end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('handover-media', 'handover-media', false, 5242880, array['image/webp', 'image/jpeg', 'image/png'])
  on conflict (id) do update set public = false, file_size_limit = 5242880,
    allowed_mime_types = excluded.allowed_mime_types;

  drop policy if exists "Handover media: team reads" on storage.objects;
  create policy "Handover media: team reads" on storage.objects for select to authenticated
    using (
      bucket_id = 'handover-media'
      and split_part(name, '/', 1) = public.rr_my_tenant_id()::text
      and split_part(name, '/', 2) in ('sample_loan', 'delivery_note')
      and split_part(name, '/', 3) ~ '^[0-9a-f-]{36}$'
      and public.rr_is_staff()
      and public.rr_handover_target_visible(split_part(name, '/', 2), split_part(name, '/', 3)::uuid)
    );
  drop policy if exists "Handover media: team adds" on storage.objects;
  create policy "Handover media: team adds" on storage.objects for insert to authenticated
    with check (
      bucket_id = 'handover-media'
      and split_part(name, '/', 1) = public.rr_my_tenant_id()::text
      and split_part(name, '/', 2) in ('sample_loan', 'delivery_note')
      and split_part(name, '/', 3) ~ '^[0-9a-f-]{36}$'
      and public.rr_is_staff()
      and public.rr_handover_target_visible(split_part(name, '/', 2), split_part(name, '/', 3)::uuid)
    );
end $$;

------------------------------------------------------------
-- 5. Alerts: samples join the alert router
------------------------------------------------------------
-- New event types. Each person's channels: sample_overdue follows their
-- overdue invoice choice; client actions and signed drop-offs follow their
-- client message choice. The Sales person who logged the sample (or made the
-- link) is told too.
alter table public.alert_deliveries drop constraint if exists alert_deliveries_event_type_check;
alter table public.alert_deliveries add constraint alert_deliveries_event_type_check
  check (event_type in ('quote_approved', 'client_message', 'invoice_overdue',
                        'sample_overdue', 'sample_client_action', 'handover_signed'));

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
  if p_event not in ('quote_approved', 'client_message', 'invoice_overdue',
                     'sample_overdue', 'sample_client_action', 'handover_signed') or p_tenant is null then
    return 0;
  end if;
  for m in
    select u.id, u.role, ap.quote_approved, ap.client_message, ap.invoice_overdue
    from public.app_users u
    left join public.alert_preferences ap on ap.user_id = u.id
    where u.tenant_id = p_tenant and u.active
      and (u.role in ('admin', 'manager')
           or (p_event in ('quote_approved', 'sample_overdue', 'sample_client_action', 'handover_signed')
               and u.role = 'sales' and u.id = p_also_user))
  loop
    chans := case
      when p_event = 'quote_approved' then coalesce(m.quote_approved, array['in_app'])
      when p_event in ('client_message', 'sample_client_action', 'handover_signed') then coalesce(m.client_message, array['in_app'])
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

-- Overdue samples: out or partly returned, due date passed (last year only).
-- Held for an order never nags. The key holds the due date, so moving the
-- due date and missing it again alerts once more.
create or replace function public.rr_alert_scan_samples(p_today date default current_date)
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
    select s.id, s.tenant_id, s.sample_code, s.return_due_date, s.created_by,
           coalesce(nullif(c.company_name, ''), nullif(s.contact_name, ''), 'A client') as who
    from public.sample_loans s
    left join public.clients c on c.id = s.client_id
    where s.status in ('out', 'partially_returned')
      and s.return_due_date < p_today
      and s.return_due_date >= p_today - 365
    order by s.return_due_date
    limit 500
  loop
    n := n + public.rr_alert_emit(r.tenant_id, 'sample_overdue', 'sample:' || r.id || ':overdue:' || r.return_due_date,
      'Sample ' || r.sample_code || ' is overdue',
      r.who || ' still has the sample. It was due back ' || to_char(r.return_due_date, 'DD Mon YYYY') || '.',
      '/samples?f=overdue', r.created_by);
  end loop;
  return n;
end;
$$;
revoke all on function public.rr_alert_scan_samples(date) from public, anon, authenticated;
grant execute on function public.rr_alert_scan_samples(date) to service_role;

notify pgrst, 'reload schema';
