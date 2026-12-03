-- Required reason when archiving invoices/quotations, plus an append-only deletion log.

alter table public.invoices add column if not exists deletion_reason text not null default '';
alter table public.invoices add column if not exists deleted_by text not null default '';
alter table public.quotations add column if not exists deletion_reason text not null default '';
alter table public.quotations add column if not exists deleted_by text not null default '';

comment on column public.invoices.deletion_reason is 'Why this invoice was archived (soft-deleted). Cleared on restore.';
comment on column public.invoices.deleted_by is 'Email of the user who archived the invoice.';
comment on column public.quotations.deletion_reason is 'Why this quotation was archived (soft-deleted). Cleared on restore.';
comment on column public.quotations.deleted_by is 'Email of the user who archived the quotation.';

create table if not exists public.deletion_log (
  id uuid primary key default gen_random_uuid(),
  entity text not null check (entity in ('invoice', 'quotation')),
  record_id text not null default '',
  reference text not null default '',
  client_name text not null default '',
  reason text not null,
  deleted_by text not null default '',
  snapshot jsonb not null default '{}'::jsonb,
  restored_at timestamptz,
  restored_by text not null default '',
  created_at timestamptz not null default now(),
  constraint deletion_log_reason_len check (char_length(btrim(reason)) >= 3)
);

create index if not exists deletion_log_created_idx on public.deletion_log (created_at desc);
create index if not exists deletion_log_entity_ref_idx on public.deletion_log (entity, reference);
create index if not exists deletion_log_actor_idx on public.deletion_log (deleted_by);

alter table public.deletion_log enable row level security;
revoke all on public.deletion_log from anon;
grant select, insert, update on public.deletion_log to authenticated;
revoke delete on public.deletion_log from authenticated;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'deletion_log' and policyname = 'Staff read deletion log'
  ) then
    create policy "Staff read deletion log" on public.deletion_log
      for select to authenticated using (public.rr_is_manager_or_admin());
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'deletion_log' and policyname = 'Staff add deletion log'
  ) then
    create policy "Staff add deletion log" on public.deletion_log
      for insert to authenticated
      with check (
        public.rr_is_manager_or_admin()
        and char_length(btrim(reason)) >= 3
      );
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'deletion_log' and policyname = 'Managers mark restored'
  ) then
    -- Restore only flips restored_* fields; rows stay forever.
    create policy "Managers mark restored" on public.deletion_log
      for update to authenticated
      using (public.rr_is_manager_or_admin())
      with check (public.rr_is_manager_or_admin());
  end if;
end $$;
