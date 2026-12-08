-- Apple Shortcuts two-stage confirmations (Alfred / ALF-21, 2026-12-08).
-- Propose returns a signed confirmation_id; confirm claims it once, then runs the write.
-- Never used for ChatGPT. AI sessions only (hm_mcp_key claim).

create table if not exists public.shortcuts_confirmations (
  confirmation_id text primary key,
  key_id uuid not null references public.mcp_keys (id) on delete cascade,
  action text not null,
  status text not null default 'claimed'
    check (status in ('claimed', 'completed', 'failed')),
  result jsonb,
  error_text text,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

create index if not exists shortcuts_confirmations_key_id_idx
  on public.shortcuts_confirmations (key_id, created_at desc);

alter table public.shortcuts_confirmations enable row level security;

-- No direct client access; only security-definer RPCs below.
revoke all on table public.shortcuts_confirmations from public, anon, authenticated;

comment on table public.shortcuts_confirmations is
  'One-shot Apple Shortcuts confirmation receipts. Claim before write; store result after.';

------------------------------------------------------------
-- Claim a confirmation id for this AI key (anti-replay).
-- Returns { ok, replay, result?, error? }.
------------------------------------------------------------
create or replace function public.rr_shortcuts_claim_confirmation(
  p_confirmation_id text,
  p_action text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, auth
as $$
declare
  kid uuid := public.rr_mcp_key_id();
  existing public.shortcuts_confirmations%rowtype;
begin
  if kid is null then
    raise exception 'Only AI connector sessions can claim Shortcuts confirmations' using errcode = '42501';
  end if;
  if p_confirmation_id is null or length(trim(p_confirmation_id)) < 8 then
    raise exception 'confirmation_id is required' using errcode = '22023';
  end if;
  if p_action is null or length(trim(p_action)) < 1 then
    raise exception 'action is required' using errcode = '22023';
  end if;

  select * into existing
  from public.shortcuts_confirmations
  where confirmation_id = p_confirmation_id;

  if found then
    if existing.key_id is distinct from kid then
      return jsonb_build_object('ok', false, 'replay', true, 'error', 'This confirmation belongs to another key.');
    end if;
    if existing.action is distinct from p_action then
      return jsonb_build_object('ok', false, 'replay', true, 'error', 'This confirmation is for a different action.');
    end if;
    if existing.status = 'completed' then
      return jsonb_build_object('ok', true, 'replay', true, 'result', coalesce(existing.result, '{}'::jsonb));
    end if;
    if existing.status = 'failed' then
      return jsonb_build_object('ok', false, 'replay', true, 'error', coalesce(existing.error_text, 'Previous confirmation attempt failed.'));
    end if;
    -- claimed but not finished — treat as in-flight / retry risk
    return jsonb_build_object('ok', false, 'replay', true, 'error', 'This confirmation is already in progress. Wait a moment, or propose again.');
  end if;

  insert into public.shortcuts_confirmations (confirmation_id, key_id, action, status)
  values (trim(p_confirmation_id), kid, trim(p_action), 'claimed');

  return jsonb_build_object('ok', true, 'replay', false);
end $$;

revoke all on function public.rr_shortcuts_claim_confirmation(text, text) from public;
grant execute on function public.rr_shortcuts_claim_confirmation(text, text) to authenticated;

------------------------------------------------------------
-- Store the outcome after the write runs.
------------------------------------------------------------
create or replace function public.rr_shortcuts_complete_confirmation(
  p_confirmation_id text,
  p_ok boolean,
  p_result jsonb default '{}'::jsonb,
  p_error text default ''
)
returns void
language plpgsql
volatile
security definer
set search_path = public, auth
as $$
declare
  kid uuid := public.rr_mcp_key_id();
begin
  if kid is null then
    raise exception 'Only AI connector sessions can complete Shortcuts confirmations' using errcode = '42501';
  end if;

  update public.shortcuts_confirmations c
  set
    status = case when coalesce(p_ok, false) then 'completed' else 'failed' end,
    result = case when coalesce(p_ok, false) then coalesce(p_result, '{}'::jsonb) else c.result end,
    error_text = case when coalesce(p_ok, false) then null else left(coalesce(p_error, ''), 500) end,
    completed_at = now()
  where c.confirmation_id = p_confirmation_id
    and c.key_id = kid;

  if not found then
    raise exception 'Confirmation not found for this key' using errcode = 'P0002';
  end if;
end $$;

revoke all on function public.rr_shortcuts_complete_confirmation(text, boolean, jsonb, text) from public;
grant execute on function public.rr_shortcuts_complete_confirmation(text, boolean, jsonb, text) to authenticated;
