-- Ledger drafts are checked in the database (Phase 1A, docs/REMAINING.md A1 item 7).
--
-- Posting was already enforced (rr_gl_post_journal). Drafts were created from
-- the browser with no server checks, so a crafted request could:
--   * add lines to a posted or void journal (only update/delete were blocked),
--   * point a line at another company's account, or at an inactive or
--     non-postable account,
--   * insert a journal that is already void or carries posted_by / posted_at.
--
-- This adds:
--   * rr_gl_journal_insert_checks  before insert on gl_journals (signed in users):
--       status must be draft, posted_by / posted_at empty, created_by = caller.
--   * rr_gl_line_checks            before insert or update on gl_journal_lines:
--       journal must be draft, line and account in the journal's company,
--       account active and postable, amounts on one side and above zero
--       (the table check already says one side).
--   * rr_gl_create_draft(...)      one call that makes the header and lines
--       together: manager or admin, balanced, at least two lines, number
--       J-YYYY-NNNN given by the database. The app uses it when present and
--       falls back to its old two inserts when it is not.
--
-- Service role (Edge Functions, cron) and the SQL editor are not checked by
-- the triggers, the same as rr_gl_posting_guard.
--
-- Needs only 20261230120000_accounting_ledger.sql (already on live).
-- Changes to existing data: none. Safe to re-run.
--
-- To reverse:
--   drop trigger if exists rr_gl_journal_insert_checks on public.gl_journals;
--   drop trigger if exists rr_gl_line_checks on public.gl_journal_lines;
--   drop function if exists public.rr_gl_journal_insert_checks();
--   drop function if exists public.rr_gl_line_checks();
--   drop function if exists public.rr_gl_create_draft(date, text, text, text, jsonb);

begin;

create or replace function public.rr_gl_journal_insert_checks()
returns trigger
language plpgsql
set search_path = public, auth
as $$
begin
  if auth.uid() is null then
    return new;
  end if;
  if new.status <> 'draft' and coalesce(current_setting('rr.gl_posting', true), '') <> 'on' then
    raise exception 'New journals start as drafts' using errcode = '42501';
  end if;
  if new.status = 'draft' then
    new.posted_by := null;
    new.posted_at := null;
  end if;
  new.created_by := public.rr_current_user_id();
  return new;
end;
$$;

drop trigger if exists rr_gl_journal_insert_checks on public.gl_journals;
create trigger rr_gl_journal_insert_checks
  before insert on public.gl_journals
  for each row execute function public.rr_gl_journal_insert_checks();

create or replace function public.rr_gl_line_checks()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  j public.gl_journals;
  a public.gl_accounts;
begin
  -- Service role and SQL editor work are trusted, as in rr_gl_posting_guard.
  if auth.uid() is null then
    return new;
  end if;
  select * into j from public.gl_journals where id = new.journal_id;
  if not found then
    raise exception 'Journal not found' using errcode = 'P0002';
  end if;
  if j.status <> 'draft' then
    raise exception 'Lines can only be added to or changed on a draft journal' using errcode = '42501';
  end if;
  if new.tenant_id is distinct from j.tenant_id then
    raise exception 'Journal line must be in the same company as its journal' using errcode = '42501';
  end if;
  select * into a from public.gl_accounts where id = new.account_id;
  if not found or a.tenant_id is distinct from j.tenant_id then
    raise exception 'Account not found in this company' using errcode = '42501';
  end if;
  if not a.is_active or not a.is_postable then
    raise exception 'Account % cannot take postings (inactive or a heading)', a.code using errcode = '22023';
  end if;
  if coalesce(new.debit, 0) < 0 or coalesce(new.credit, 0) < 0
     or (coalesce(new.debit, 0) > 0) = (coalesce(new.credit, 0) > 0) then
    raise exception 'Each line needs an amount on one side only, above zero' using errcode = '22023';
  end if;
  return new;
end;
$$;

drop trigger if exists rr_gl_line_checks on public.gl_journal_lines;
create trigger rr_gl_line_checks
  before insert or update on public.gl_journal_lines
  for each row execute function public.rr_gl_line_checks();

-- p_lines: [{"account_id": uuid, "debit": "100.00", "credit": "0", "memo": "..."}, ...]
create or replace function public.rr_gl_create_draft(
  p_entry_date date,
  p_memo text,
  p_source_type text default 'manual',
  p_source_id text default '',
  p_lines jsonb default '[]'::jsonb
)
returns public.gl_journals
language plpgsql
security definer
set search_path = public
as $$
declare
  tenant uuid := public.rr_my_tenant_id();
  j public.gl_journals;
  line jsonb;
  n int := 0;
  dr numeric := 0;
  cr numeric := 0;
  d numeric;
  c numeric;
  prefix text;
  next_no int;
begin
  if not public.rr_is_manager_or_admin() then
    raise exception 'Only managers or admins can create journals' using errcode = '42501';
  end if;
  if tenant is null then
    raise exception 'No company for this user' using errcode = '42501';
  end if;
  if p_entry_date is null then
    raise exception 'Entry date is required' using errcode = '22023';
  end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) < 2 then
    raise exception 'A journal needs at least two lines' using errcode = '22023';
  end if;
  if jsonb_array_length(p_lines) > 500 then
    raise exception 'Too many lines (500 at most)' using errcode = '22023';
  end if;

  for line in select * from jsonb_array_elements(p_lines) loop
    d := round(coalesce(nullif(line->>'debit', '')::numeric, 0), 2);
    c := round(coalesce(nullif(line->>'credit', '')::numeric, 0), 2);
    dr := dr + d;
    cr := cr + c;
  end loop;
  if dr <= 0 or dr <> cr then
    raise exception 'Journal is not balanced (debits % and credits % must match and be above zero)', dr, cr
      using errcode = '22023';
  end if;

  -- One number at a time per company and year.
  prefix := 'J-' || to_char(p_entry_date, 'YYYY') || '-';
  perform pg_advisory_xact_lock(hashtext('rr_gl_journal_number:' || tenant::text || prefix));
  select coalesce(max(nullif(regexp_replace(substr(journal_number, length(prefix) + 1), '\D', '', 'g'), '')::int), 0) + 1
    into next_no
    from public.gl_journals
    where tenant_id = tenant and journal_number like prefix || '%';

  insert into public.gl_journals (tenant_id, journal_number, entry_date, memo, status, source_type, source_id)
  values (tenant, prefix || lpad(next_no::text, 4, '0'), p_entry_date, left(btrim(coalesce(p_memo, '')), 2000),
          'draft', left(coalesce(nullif(btrim(p_source_type), ''), 'manual'), 60), left(coalesce(p_source_id, ''), 200))
  returning * into j;

  for line in select * from jsonb_array_elements(p_lines) loop
    n := n + 1;
    insert into public.gl_journal_lines (tenant_id, journal_id, account_id, line_no, memo, debit, credit)
    values (tenant, j.id, (line->>'account_id')::uuid, n, left(coalesce(line->>'memo', ''), 500),
            round(coalesce(nullif(line->>'debit', '')::numeric, 0), 2),
            round(coalesce(nullif(line->>'credit', '')::numeric, 0), 2));
  end loop;

  return j;
end;
$$;

revoke all on function public.rr_gl_create_draft(date, text, text, text, jsonb) from public, anon;
grant execute on function public.rr_gl_create_draft(date, text, text, text, jsonb) to authenticated;

notify pgrst, 'reload schema';

commit;
