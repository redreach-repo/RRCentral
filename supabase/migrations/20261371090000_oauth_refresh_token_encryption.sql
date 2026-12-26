-- Phase 1A follow-up (docs/REMAINING.md): encrypt the OAuth refresh tokens in
-- gmail_connection, m365_connection and drive_connection with the same field
-- encryption key as A1 (Vault secret hm_fle_key_v<N>, rr_fle_encrypt()).
--
-- What it does
-- * Adds refresh_token_enc to each table (when the table exists).
-- * A save trigger keeps an encrypted copy of every non-empty refresh_token.
--   The plain column is blanked only when app_settings fle.enforce.oauth = 'true'.
--   This migration never sets that flag and never blanks anything by itself.
-- * rr_oauth_refresh_token(table) (service role only) returns the token, from the
--   encrypted copy once the plain one is blank, else the plain one. Edge Functions
--   call it only when the plain column is empty, so they keep working before this
--   SQL is applied and before enforcement is on.
-- * rr_fle_backfill('oauth', dry_run) and rr_fle_backfill_reverse('oauth', dry_run)
--   join the existing scopes (hr, wanders, payroll, settings). The real run and
--   the reverse are service role only (SQL editor), like 'settings'.
--
-- Needs: 20261222090000 and 20261320130000 (A1 encryption). Changes to existing
-- data: none until rr_fle_backfill('oauth', false) is run. Safe to re-run.
--
-- Reverse (if ever needed):
--   select * from public.rr_fle_backfill_reverse('oauth', false);  -- with fle.enforce.oauth off
--   drop trigger if exists rr_fle_oauth_connection on public.gmail_connection;  -- and m365 / drive
--   alter table public.gmail_connection drop column if exists refresh_token_enc; -- and m365 / drive

begin;

------------------------------------------------------------
-- Columns + save trigger (only for the tables that exist)
------------------------------------------------------------
create or replace function public.rr_fle_oauth_tables()
returns text[]
language sql
immutable
as $$
  select array['gmail_connection', 'm365_connection', 'drive_connection']::text[]
$$;

create or replace function public.rr_fle_oauth_row_exists(p_table text, p_id smallint)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  found_row boolean;
begin
  execute format('select exists (select 1 from public.%I where id = $1)', p_table) into found_row using p_id;
  return found_row;
end;
$$;
revoke all on function public.rr_fle_oauth_row_exists(text, smallint) from public, anon, authenticated;

create or replace function public.rr_fle_oauth_connection()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  enforce boolean := public.rr_fle_enforced('oauth');
begin
  if coalesce(new.refresh_token, '') = '' then
    -- Nothing new to encrypt (for example a folder id update after enforcement).
    return new;
  end if;
  if not public.rr_fle_ready() then
    if enforce then
      raise exception 'OAuth refresh tokens must be encrypted, but the Vault key is not set up' using errcode = '55000';
    end if;
    return new;
  end if;
  if tg_op = 'INSERT' or new.refresh_token_enc is null or new.refresh_token is distinct from old.refresh_token then
    new.refresh_token_enc := public.rr_fle_encrypt(new.refresh_token);
  end if;
  if enforce then
    -- An upsert runs this INSERT trigger on the proposed row first; when the row
    -- already exists that row only feeds EXCLUDED for the UPDATE, whose trigger
    -- encrypts and blanks. Blanking here would hand the UPDATE an empty token
    -- and lose the new one, so blank on INSERT only when no row exists yet.
    if tg_op = 'INSERT' and public.rr_fle_oauth_row_exists(tg_table_name, new.id) then
      return new;
    end if;
    new.refresh_token := '';
  end if;
  return new;
end;
$$;
revoke all on function public.rr_fle_oauth_connection() from public, anon, authenticated;

do $$
declare
  t text;
begin
  foreach t in array public.rr_fle_oauth_tables() loop
    if to_regclass('public.' || t) is null then
      continue;
    end if;
    execute format('alter table public.%I add column if not exists refresh_token_enc text', t);
    execute format('comment on column public.%I.refresh_token_enc is %L', t,
      'Encrypted copy of refresh_token (fle:v<N>:...). fle.enforce.oauth blanks the plain one. Edge Functions read via rr_oauth_refresh_token().');
    execute format('drop trigger if exists rr_fle_oauth_connection on public.%I', t);
    execute format('create trigger rr_fle_oauth_connection before insert or update on public.%I '
                   'for each row execute function public.rr_fle_oauth_connection()', t);
    -- Belt and braces: these tables stay service role only.
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

------------------------------------------------------------
-- Edge Functions read the token here (service role only)
------------------------------------------------------------
create or replace function public.rr_oauth_refresh_token(p_table text)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  plain text;
  enc text;
begin
  if not (p_table = any (public.rr_fle_oauth_tables())) then
    raise exception 'Unknown connection table %', p_table using errcode = '22023';
  end if;
  if to_regclass('public.' || p_table) is null then
    return null;
  end if;
  execute format('select refresh_token, refresh_token_enc from public.%I where id = 1', p_table) into plain, enc;
  if coalesce(plain, '') = '' and enc is not null then
    return public.rr_fle_decrypt(enc);
  end if;
  return nullif(plain, '');
end;
$$;
revoke all on function public.rr_oauth_refresh_token(text) from public, anon, authenticated;
grant execute on function public.rr_oauth_refresh_token(text) to service_role;

------------------------------------------------------------
-- Backfill helpers for scope 'oauth'
------------------------------------------------------------
create or replace function public.rr_fle_oauth_counts()
returns table (table_name text, total int, needing int, restorable int)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  t text;
begin
  foreach t in array public.rr_fle_oauth_tables() loop
    if to_regclass('public.' || t) is null then
      continue;
    end if;
    return query execute format(
      'select %L::text, count(*)::int,
              (count(*) filter (where coalesce(refresh_token, '''') <> '''' and refresh_token_enc is null))::int,
              (count(*) filter (where coalesce(refresh_token, '''') = '''' and refresh_token_enc is not null))::int
         from public.%I', t, t);
  end loop;
end;
$$;
revoke all on function public.rr_fle_oauth_counts() from public, anon, authenticated;

-- Re-save every row with a plain token: the trigger encrypts (and blanks when enforced).
create or replace function public.rr_fle_oauth_touch()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  t text;
  n int;
  changed int := 0;
begin
  foreach t in array public.rr_fle_oauth_tables() loop
    if to_regclass('public.' || t) is null then
      continue;
    end if;
    execute format('update public.%I set refresh_token = refresh_token where coalesce(refresh_token, '''') <> ''''', t);
    get diagnostics n = row_count;
    changed := changed + n;
  end loop;
  return changed;
end;
$$;
revoke all on function public.rr_fle_oauth_touch() from public, anon, authenticated;

-- Put plain tokens back from the encrypted copies (reverse).
create or replace function public.rr_fle_oauth_restore()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  t text;
  n int;
  changed int := 0;
begin
  foreach t in array public.rr_fle_oauth_tables() loop
    if to_regclass('public.' || t) is null then
      continue;
    end if;
    execute format('update public.%I set refresh_token = public.rr_fle_decrypt(refresh_token_enc)
                     where coalesce(refresh_token, '''') = '''' and refresh_token_enc is not null', t);
    get diagnostics n = row_count;
    changed := changed + n;
  end loop;
  return changed;
end;
$$;
revoke all on function public.rr_fle_oauth_restore() from public, anon, authenticated;

------------------------------------------------------------
-- rr_fle_backfill / rr_fle_backfill_reverse: A1 bodies plus scope 'oauth'
------------------------------------------------------------
create or replace function public.rr_fle_backfill(p_scope text, p_dry_run boolean default true)
returns table (scope text, rows_total int, rows_needing_encryption int, rows_changed int, dry_run boolean)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  total int := 0;
  needing int := 0;
  changed int := 0;
begin
  if auth.uid() is not null and not public.rr_is_admin() then
    raise exception 'Only an admin can run the encryption backfill' using errcode = '42501';
  end if;
  if not p_dry_run and not public.rr_fle_ready() then
    raise exception 'Vault key hm_fle_key_v% is not set up', public.rr_fle_current_version();
  end if;

  if p_scope = 'hr' then
    select count(*), count(*) filter (where (basic_salary_aed is not null and basic_salary_enc is null)
                                         or (coalesce(iban, '') <> '' and iban_enc is null))
      into total, needing
      from public.hr_employees where auth.uid() is null or tenant_id = public.rr_my_tenant_id();
    if not p_dry_run then
      -- The save trigger encrypts (and blanks plain when fle.enforce.hr is on).
      update public.hr_employees set updated_at = updated_at
       where (auth.uid() is null or tenant_id = public.rr_my_tenant_id())
         and ((basic_salary_aed is not null) or coalesce(iban, '') <> '');
      get diagnostics changed = row_count;
    end if;
  elsif p_scope = 'wanders' then
    select count(*), count(*) filter (where coalesce(passport_number, '') <> '' and passport_number_enc is null)
      into total, needing
      from public.wanders_passengers where auth.uid() is null or tenant_id = public.rr_my_tenant_id();
    if not p_dry_run then
      update public.wanders_passengers set passport_number = passport_number
       where (auth.uid() is null or tenant_id = public.rr_my_tenant_id()) and coalesce(passport_number, '') <> '';
      get diagnostics changed = row_count;
    end if;
  elsif p_scope = 'payroll' then
    select count(*), count(*) filter (where pay_enc is null) into total, needing
      from public.payroll_lines where auth.uid() is null or tenant_id = public.rr_my_tenant_id();
    if not p_dry_run then
      update public.payroll_lines set basic_aed = basic_aed
       where (auth.uid() is null or tenant_id = public.rr_my_tenant_id()) and pay_enc is null;
      get diagnostics changed = row_count;
    end if;
  elsif p_scope = 'settings' then
    select count(*), count(*) filter (where coalesce(value, '') <> '' and value_enc is null) into total, needing
      from public.app_settings where public.rr_fle_is_secret_setting(key);
    if auth.uid() is not null and not p_dry_run then
      raise exception 'Secret settings are backfilled by the service role only' using errcode = '42501';
    end if;
    if not p_dry_run then
      update public.app_settings set value = value where public.rr_fle_is_secret_setting(key) and coalesce(value, '') <> '';
      get diagnostics changed = row_count;
    end if;
  elsif p_scope = 'oauth' then
    -- Gmail, Microsoft 365 and Google Drive refresh tokens (one row per table).
    if auth.uid() is not null and not p_dry_run then
      raise exception 'OAuth refresh tokens are backfilled by the service role only' using errcode = '42501';
    end if;
    select coalesce(sum(t.total), 0)::int, coalesce(sum(t.needing), 0)::int into total, needing
      from public.rr_fle_oauth_counts() t;
    if not p_dry_run then
      changed := public.rr_fle_oauth_touch();
    end if;
  else
    raise exception 'Unknown scope % (use hr, wanders, payroll, settings, oauth)', p_scope using errcode = '22023';
  end if;
  return query select p_scope, total, needing, changed, p_dry_run;
end;
$$;

-- Put plain values back from the encrypted copies (for example before rolling
-- back the app). Refuses while enforcement is on, because saving would blank them again.
create or replace function public.rr_fle_backfill_reverse(p_scope text, p_dry_run boolean default true)
returns table (scope text, rows_to_restore int, rows_changed int, dry_run boolean)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  needing int := 0;
  changed int := 0;
begin
  if auth.uid() is not null and not public.rr_is_admin() then
    raise exception 'Only an admin can reverse the encryption backfill' using errcode = '42501';
  end if;
  if p_scope not in ('hr', 'wanders', 'settings', 'oauth') then
    raise exception 'Unknown scope % (use hr, wanders, settings, oauth)', p_scope using errcode = '22023';
  end if;
  if not p_dry_run and public.rr_fle_enforced(p_scope) then
    raise exception 'Turn off fle.enforce.% first', p_scope using errcode = '55000';
  end if;
  if p_scope = 'hr' then
    select count(*) into needing from public.hr_employees
     where (auth.uid() is null or tenant_id = public.rr_my_tenant_id())
       and ((basic_salary_aed is null and basic_salary_enc is not null) or (coalesce(iban, '') = '' and iban_enc is not null));
    if not p_dry_run then
      update public.hr_employees
         set basic_salary_aed = coalesce(basic_salary_aed, public.rr_fle_decrypt(basic_salary_enc)::numeric),
             iban = coalesce(nullif(iban, ''), public.rr_fle_decrypt(iban_enc), '')
       where (auth.uid() is null or tenant_id = public.rr_my_tenant_id())
         and ((basic_salary_aed is null and basic_salary_enc is not null) or (coalesce(iban, '') = '' and iban_enc is not null));
      get diagnostics changed = row_count;
    end if;
  elsif p_scope = 'wanders' then
    select count(*) into needing from public.wanders_passengers
     where (auth.uid() is null or tenant_id = public.rr_my_tenant_id())
       and coalesce(passport_number, '') = '' and passport_number_enc is not null;
    if not p_dry_run then
      update public.wanders_passengers set passport_number = public.rr_fle_decrypt(passport_number_enc)
       where (auth.uid() is null or tenant_id = public.rr_my_tenant_id())
         and coalesce(passport_number, '') = '' and passport_number_enc is not null;
      get diagnostics changed = row_count;
    end if;
  elsif p_scope = 'oauth' then
    if auth.uid() is not null then
      raise exception 'OAuth refresh tokens are restored by the service role only' using errcode = '42501';
    end if;
    select coalesce(sum(t.restorable), 0)::int into needing from public.rr_fle_oauth_counts() t;
    if not p_dry_run then
      changed := public.rr_fle_oauth_restore();
    end if;
  else
    if auth.uid() is not null then
      raise exception 'Secret settings are restored by the service role only' using errcode = '42501';
    end if;
    select count(*) into needing from public.app_settings
     where public.rr_fle_is_secret_setting(key) and coalesce(value, '') = '' and value_enc is not null;
    if not p_dry_run then
      update public.app_settings set value = public.rr_fle_decrypt(value_enc)
       where public.rr_fle_is_secret_setting(key) and coalesce(value, '') = '' and value_enc is not null;
      get diagnostics changed = row_count;
    end if;
  end if;
  return query select p_scope, needing, changed, p_dry_run;
end;
$$;

revoke all on function public.rr_fle_backfill(text, boolean) from public, anon;
revoke all on function public.rr_fle_backfill_reverse(text, boolean) from public, anon;
grant execute on function public.rr_fle_backfill(text, boolean) to authenticated;
grant execute on function public.rr_fle_backfill_reverse(text, boolean) to authenticated;

commit;

notify pgrst, 'reload schema';
