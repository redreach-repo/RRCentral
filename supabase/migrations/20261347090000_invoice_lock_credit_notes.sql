-- Finalised invoices are locked; corrections go through a credit note
-- (Alfred 2026-11-29: "Sequential never-reused numbers. Finalised invoices are
-- locked; corrections go through a credit note." Decided the same day: the lock
-- applies to every invoice with an RR number, in any division; payments can
-- still be recorded).
--
-- * invoices.finalised_at   set by the database when an invoice first has a
--                           real reference (not blank, INV-DRAFT-*, DN-DRAFT-*
--                           or Q-<digits>). Existing invoices with a real
--                           reference get their created_at.
-- * The lock starts 10 minutes after finalised_at, so the app can finish the
--   save that gave the number (lines, SKUs, links) in its usual steps. From
--   then on, through the app, the API and the AI connector:
--     - the invoice's client, reference, date, description, amount, currency,
--       VAT lines, terms, notes and contract link cannot change;
--     - it cannot be cancelled or deleted (issue a credit note instead);
--     - status (Sent, Awarded), payment status, payment links, client / account
--       links and archiving still work, and payments are recorded as before.
--   Direct SQL in the Supabase SQL editor is not blocked (owner maintenance).
-- * Credit notes are invoice rows with document_kind = 'credit_note', a
--   negative amount, credits_invoice_id = the tax invoice they correct and their
--   own number CN-<year>-<0001>, given by the database, never reused. Total
--   credits on an invoice can never be more than the invoice. A credit note is
--   finalised (and locked) as soon as it is made.
--
-- Access is unchanged (credit notes follow the invoices policies). Changes to
-- existing data: fills finalised_at. Safe to re-run.
--
-- To reverse:
--   drop trigger if exists rr_invoice_lock on public.invoices;
--   drop trigger if exists rr_invoice_lock_delete on public.invoices;
--   drop trigger if exists rr_invoice_lines_lock on public.line_items;
--   drop function if exists public.rr_invoice_lock(), public.rr_invoice_lock_delete(),
--     public.rr_invoice_lines_lock(), public.rr_invoice_lock_enforced(),
--     public.rr_invoice_is_temp_ref(text), public.rr_invoice_locked(timestamptz);
--   alter table public.invoices drop column if exists credits_invoice_id,
--     drop column if exists document_kind, drop column if exists finalised_at;

set client_min_messages = warning;

------------------------------------------------------------
-- 1. Columns
------------------------------------------------------------
alter table public.invoices add column if not exists finalised_at timestamptz;
alter table public.invoices add column if not exists document_kind text not null default 'invoice';
alter table public.invoices add column if not exists credits_invoice_id uuid references public.invoices (id) on delete restrict;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'invoices_document_kind'
      and conrelid = 'public.invoices'::regclass
  ) then
    alter table public.invoices
      add constraint invoices_document_kind check (document_kind in ('invoice', 'credit_note'));
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'invoices_credit_note_link'
      and conrelid = 'public.invoices'::regclass
  ) then
    alter table public.invoices
      add constraint invoices_credit_note_link
      check ((document_kind = 'credit_note') = (credits_invoice_id is not null));
  end if;
end $$;

create index if not exists invoices_credits_invoice_idx
  on public.invoices (credits_invoice_id) where credits_invoice_id is not null;
create index if not exists invoices_reference_number_idx on public.invoices (reference_number);

comment on column public.invoices.finalised_at is 'When the invoice first had its real number. Locked 10 minutes later.';
comment on column public.invoices.document_kind is 'invoice, or credit_note (negative amount, credits_invoice_id set).';
comment on column public.invoices.credits_invoice_id is 'The tax invoice a credit note corrects.';

------------------------------------------------------------
-- 2. Helpers
------------------------------------------------------------
-- Same rule as isTempDocumentRef in app/src/lib/documentRefs.ts.
create or replace function public.rr_invoice_is_temp_ref(ref text)
returns boolean
language sql
immutable
as $$
  select coalesce(trim(ref), '') = ''
      or trim(ref) ~* '^(INV-DRAFT-|DN-DRAFT-)'
      or trim(ref) ~* '^Q-[0-9]{10,}$'
$$;

-- Locked once 10 minutes have passed since it was finalised.
create or replace function public.rr_invoice_locked(finalised timestamptz)
returns boolean
language sql
stable
as $$
  select finalised is not null and finalised + interval '10 minutes' <= now()
$$;

-- The lock applies to the app, the API and the AI connector (requests through
-- the Supabase API), not to the owner working in the SQL editor. The triggers
-- that call this are security invoker, so current_user is the caller.
create or replace function public.rr_invoice_lock_enforced()
returns boolean
language sql
stable
as $$
  select session_user = 'authenticator'
      or current_user in ('authenticated', 'anon', 'service_role')
$$;

-- Existing invoices with a real reference are finalised from when they were made.
update public.invoices
   set finalised_at = created_at
 where finalised_at is null and not public.rr_invoice_is_temp_ref(reference_number);

------------------------------------------------------------
-- 3. Invoices: finalise, credit notes, lock
------------------------------------------------------------
-- Security invoker: a credit note can only be made against an invoice the
-- person can see (Sales lock and company apply).
create or replace function public.rr_invoice_lock()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  orig record;
  credited numeric;
  yr text;
  n integer;
begin
  if tg_op = 'UPDATE' then
    -- Never un-finalised, and a credit note never changes kind or target
    -- (the owner in the SQL editor can still correct these).
    if public.rr_invoice_lock_enforced() then
      new.finalised_at := coalesce(old.finalised_at, new.finalised_at);
      new.document_kind := old.document_kind;
      new.credits_invoice_id := old.credits_invoice_id;
    end if;
    if public.rr_invoice_lock_enforced() and public.rr_invoice_locked(old.finalised_at) then
      if new.client is distinct from old.client
         or new.reference_number is distinct from old.reference_number
         or new.date is distinct from old.date
         or new.description is distinct from old.description
         or new.amount is distinct from old.amount
         or new.currency is distinct from old.currency
         or new.vertical is distinct from old.vertical
         or new.payment_terms is distinct from old.payment_terms
         or new.notes is distinct from old.notes
         or new.moq is distinct from old.moq
         or new.delivery_terms is distinct from old.delivery_terms
         or new.service_contract_id is distinct from old.service_contract_id
         or new.service_period_start is distinct from old.service_period_start
         or new.service_period_end is distinct from old.service_period_end then
        raise exception 'Invoice % is finalised and cannot be changed. Issue a credit note to correct it.', old.reference_number
          using errcode = 'P0001';
      end if;
      if new.status is distinct from old.status and lower(coalesce(new.status, '')) ~ 'cancel' then
        raise exception 'Invoice % is finalised and cannot be cancelled. Issue a credit note for the full amount instead.', old.reference_number
          using errcode = 'P0001';
      end if;
    end if;
  end if;

  if tg_op = 'INSERT' then
    if new.document_kind = 'credit_note' then
      select i.id, i.tenant_id, i.reference_number, i.amount, i.document_kind, i.currency, i.finalised_at, i.status
        into orig
        from public.invoices i where i.id = new.credits_invoice_id;
      if orig.id is null then
        raise exception 'The invoice this credit note corrects was not found.';
      end if;
      if orig.document_kind <> 'invoice' or orig.finalised_at is null then
        raise exception 'A credit note can only correct a tax invoice that has its RR number.';
      end if;
      if lower(coalesce(orig.status, '')) ~ 'cancel' then
        raise exception 'Invoice % is cancelled; it cannot take a credit note.', orig.reference_number;
      end if;
      if coalesce(new.amount, 0) >= 0 then
        raise exception 'A credit note amount is negative (the amount taken off the invoice).';
      end if;
      perform pg_advisory_xact_lock(hashtext('rr_credit_note:' || orig.id::text));
      select coalesce(sum(-c.amount), 0) into credited
        from public.invoices c
       where c.credits_invoice_id = orig.id and c.document_kind = 'credit_note';
      if credited + (-new.amount) > orig.amount + 0.01 then
        raise exception 'Credits on % would be more than the invoice (% already credited of %).',
          orig.reference_number, credited, orig.amount;
      end if;
      new.tenant_id := coalesce(orig.tenant_id, new.tenant_id);
      new.currency := orig.currency;
      -- Own number series, given here so it is never reused: CN-2026-0001.
      yr := to_char(coalesce(new.date, current_date), 'YYYY');
      perform pg_advisory_xact_lock(hashtext('rr_credit_note_no:' || coalesce(new.tenant_id::text, '') || yr));
      select coalesce(max(substring(i.reference_number from '^CN-[0-9]{4}-([0-9]+)$')::integer), 0) + 1 into n
        from public.invoices i
       where i.reference_number ~ ('^CN-' || yr || '-[0-9]+$')
         and i.tenant_id is not distinct from new.tenant_id;
      new.reference_number := 'CN-' || yr || '-' || lpad(n::text, 4, '0');
      new.status := 'Sent';
      new.payment_status := 'Credit';
    elsif new.credits_invoice_id is not null then
      raise exception 'Only a credit note can point at another invoice.';
    end if;
  end if;

  if new.finalised_at is null and not public.rr_invoice_is_temp_ref(new.reference_number) then
    new.finalised_at := now();
  end if;
  return new;
end $$;

revoke all on function public.rr_invoice_lock() from public;

drop trigger if exists rr_invoice_lock on public.invoices;
create trigger rr_invoice_lock
  before insert or update on public.invoices
  for each row execute function public.rr_invoice_lock();

create or replace function public.rr_invoice_lock_delete()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if public.rr_invoice_lock_enforced() and public.rr_invoice_locked(old.finalised_at) then
    raise exception 'Invoice % is finalised and cannot be deleted. Issue a credit note instead.', old.reference_number
      using errcode = 'P0001';
  end if;
  return old;
end $$;

revoke all on function public.rr_invoice_lock_delete() from public;

drop trigger if exists rr_invoice_lock_delete on public.invoices;
create trigger rr_invoice_lock_delete
  before delete on public.invoices
  for each row execute function public.rr_invoice_lock_delete();

------------------------------------------------------------
-- 4. Invoice lines follow their invoice
------------------------------------------------------------
create or replace function public.rr_invoice_lines_lock()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  refs text[];
  locked text;
begin
  if not public.rr_invoice_lock_enforced() then
    return coalesce(new, old);
  end if;
  if tg_op in ('UPDATE', 'DELETE') and old.doc_type = 'Invoice' then
    refs := array_append(refs, old.reference);
  end if;
  if tg_op in ('INSERT', 'UPDATE') and new.doc_type = 'Invoice' then
    refs := array_append(refs, new.reference);
  end if;
  if refs is null then
    return coalesce(new, old);
  end if;
  select i.reference_number into locked
    from public.invoices i
   where i.reference_number = any (refs) and public.rr_invoice_locked(i.finalised_at)
   limit 1;
  if locked is not null then
    raise exception 'Invoice % is finalised; its lines cannot be changed. Issue a credit note to correct it.', locked
      using errcode = 'P0001';
  end if;
  return coalesce(new, old);
end $$;

revoke all on function public.rr_invoice_lines_lock() from public;

drop trigger if exists rr_invoice_lines_lock on public.line_items;
create trigger rr_invoice_lines_lock
  before insert or update or delete on public.line_items
  for each row execute function public.rr_invoice_lines_lock();

notify pgrst, 'reload schema';
