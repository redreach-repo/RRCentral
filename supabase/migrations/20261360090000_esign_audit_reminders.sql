-- HighMast Phase 2C: stronger /sign. Builds on legal_sign_links,
-- legal_signatures (20261206120000) and the field encryption key (A1).
--
-- * legal_signatures   audit trail per signature: signer email, method
--                      (drawn, typed, saved), script font for typed, the
--                      SHA-256 of the document as sent and of the signed PDF,
--                      who signed (counterparty or an internal countersigner).
--                      Times stay UTC (timestamptz); screens show Asia/Dubai.
-- * legal_sign_links   purpose: sign (as today), review (counterparty may
--                      read and comment but not sign) or countersign (made by
--                      the legal-sign function for an internal signer).
-- * legal_sign_reminders   one row per reminder sent (day 3, day 7, 2 days
--                      before expiry by default), so none is sent twice.
-- * user_saved_signatures  a reusable signature for internal authorised
--                      countersigners (managers and admins) only, encrypted
--                      with the field encryption key, never readable from the
--                      app; only the legal-sign function (service role) reads
--                      it back, at the moment of countersigning. External
--                      signers can never use one.
--
-- Tokens stay hashed at rest (no change). The signing record is an
-- electronic assent capture, not a UAE Qualified or Advanced Electronic
-- Signature (Decree-Law 46/2021).
--
-- Changes to existing data: none. Safe to re-run.
-- Run after 20261206120000_legal_documents and the A1 field encryption SQL
-- (20261320130000). Saving a signature needs the Vault key hm_fle_key_v1;
-- without it saving is refused and drawn or typed signatures still work.
--
-- To reverse:
--   drop function if exists public.rr_saved_signature_set(text), public.rr_saved_signature_clear(),
--     public.rr_saved_signature_status(), public.rr_saved_signature_read(uuid, text);
--   drop table if exists public.user_saved_signatures, public.legal_sign_reminders;

set client_min_messages = warning;

do $$
begin
  if to_regclass('public.legal_signatures') is null then
    raise exception 'Run 20261206120000_legal_documents.sql first.';
  end if;
end $$;

------------------------------------------------------------
-- 1. Signature audit columns
------------------------------------------------------------
alter table public.legal_signatures add column if not exists signer_email text not null default '';
alter table public.legal_signatures add column if not exists method text not null default 'drawn';
alter table public.legal_signatures add column if not exists typed_font text not null default '';
alter table public.legal_signatures add column if not exists document_sha256 text not null default '';
alter table public.legal_signatures add column if not exists signed_pdf_sha256 text not null default '';
alter table public.legal_signatures add column if not exists signer_role text not null default 'counterparty';
alter table public.legal_signatures add column if not exists signed_by_user text not null default '';

alter table public.legal_signatures drop constraint if exists legal_signatures_method_check;
alter table public.legal_signatures add constraint legal_signatures_method_check
  check (method in ('drawn', 'typed', 'saved'));
alter table public.legal_signatures drop constraint if exists legal_signatures_role_check;
alter table public.legal_signatures add constraint legal_signatures_role_check
  check (signer_role in ('counterparty', 'countersigner'));
-- A saved signature is for internal countersigners only.
alter table public.legal_signatures drop constraint if exists legal_signatures_saved_internal;
alter table public.legal_signatures add constraint legal_signatures_saved_internal
  check (method <> 'saved' or (signer_role = 'countersigner' and signed_by_user <> ''));
alter table public.legal_signatures drop constraint if exists legal_signatures_hash_format;
alter table public.legal_signatures add constraint legal_signatures_hash_format
  check ((document_sha256 = '' or document_sha256 ~ '^[0-9a-f]{64}$')
     and (signed_pdf_sha256 = '' or signed_pdf_sha256 ~ '^[0-9a-f]{64}$'));

comment on column public.legal_signatures.document_sha256 is 'SHA-256 (hex) of the PDF exactly as sent for signature.';
comment on column public.legal_signatures.signed_pdf_sha256 is 'SHA-256 (hex) of the signed PDF with its completion certificate.';

-- Signatures are a record: nobody changes or deletes them from the app.
create or replace function public.rr_legal_signature_immutable()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    if current_user in ('authenticated', 'anon') then
      raise exception 'Signing records cannot be deleted.';
    end if;
    return old;
  end if;
  if new.signed_name is distinct from old.signed_name
    or new.signed_at is distinct from old.signed_at
    or new.document_sha256 is distinct from old.document_sha256
    or new.signature_png_base64 is distinct from old.signature_png_base64
    or new.ip is distinct from old.ip
    or new.user_agent is distinct from old.user_agent
    or new.signer_email is distinct from old.signer_email
    or new.method is distinct from old.method then
    raise exception 'A signing record cannot be changed.';
  end if;
  return new;
end $$;

drop trigger if exists rr_legal_signature_immutable on public.legal_signatures;
create trigger rr_legal_signature_immutable before update or delete on public.legal_signatures
  for each row execute function public.rr_legal_signature_immutable();

------------------------------------------------------------
-- 2. Link purpose
------------------------------------------------------------
alter table public.legal_sign_links add column if not exists purpose text not null default 'sign';
alter table public.legal_sign_links drop constraint if exists legal_sign_links_purpose_check;
alter table public.legal_sign_links add constraint legal_sign_links_purpose_check
  check (purpose in ('sign', 'review', 'countersign'));

-- Staff make sign and review links; countersign links come only from the
-- function (service role). Restrictive, so a blanket staff policy cannot open it.
drop policy if exists "Countersign links only from the function" on public.legal_sign_links;
create policy "Countersign links only from the function" on public.legal_sign_links as restrictive
  for insert to authenticated with check (purpose in ('sign', 'review'));

------------------------------------------------------------
-- 3. Reminders sent
------------------------------------------------------------
create table if not exists public.legal_sign_reminders (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade
    default 'a0000000-0000-4000-8000-000000000001'::uuid,
  link_id uuid not null references public.legal_sign_links (id) on delete cascade,
  legal_document_id uuid not null references public.legal_documents (id) on delete cascade,
  kind text not null check (kind in ('after_send', 'before_expiry')),
  day_mark int not null check (day_mark between 0 and 365),
  channel text not null default 'email' check (channel in ('email')),
  sent_to text not null default '',
  outcome text not null default 'sent' check (outcome in ('sent', 'failed', 'skipped')),
  error text not null default '',
  created_at timestamptz not null default now(),
  unique (link_id, kind, day_mark)
);

create index if not exists legal_sign_reminders_doc_idx on public.legal_sign_reminders (legal_document_id, created_at);

comment on table public.legal_sign_reminders is
  'Signing reminders sent by legal-sign (action remind). One row per link, kind and day, so none is sent twice.';

alter table public.legal_sign_reminders enable row level security;
revoke all on public.legal_sign_reminders from anon, authenticated;
grant select on public.legal_sign_reminders to authenticated;

drop policy if exists "Tenant isolation" on public.legal_sign_reminders;
drop policy if exists "Staff read reminders" on public.legal_sign_reminders;
create policy "Tenant isolation" on public.legal_sign_reminders as restrictive for all to authenticated
  using (public.rr_same_tenant(tenant_id)) with check (public.rr_same_tenant(tenant_id));
create policy "Staff read reminders" on public.legal_sign_reminders for select to authenticated
  using (public.rr_is_staff());

------------------------------------------------------------
-- 4. Saved signatures (internal countersigners only, encrypted)
------------------------------------------------------------
create table if not exists public.user_saved_signatures (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade
    default 'a0000000-0000-4000-8000-000000000001'::uuid,
  user_email text not null,
  signature_enc text not null check (signature_enc ~ '^fle:v[0-9]+:'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, user_email)
);

comment on table public.user_saved_signatures is
  'Reusable signature for internal countersigners (managers, admins). Encrypted with the field encryption key; no app access, only rr_saved_signature_* functions.';

alter table public.user_saved_signatures enable row level security;
revoke all on public.user_saved_signatures from anon, authenticated;
-- No policies and no grants: only the security definer functions below touch it.

create or replace function public.rr_saved_signature_allowed()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  ok boolean := public.rr_is_manager_or_admin();
begin
  if ok and to_regprocedure('public.rr_aal2_ok()') is not null then
    execute 'select public.rr_aal2_ok()' into ok;
  end if;
  if ok and to_regprocedure('public.rr_mcp_key_id()') is not null then
    execute 'select public.rr_mcp_key_id() is null' into ok;
  end if;
  return coalesce(ok, false);
end $$;

revoke all on function public.rr_saved_signature_allowed() from public, anon, authenticated;

create or replace function public.rr_saved_signature_set(p_png text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me text := coalesce(public.rr_current_email(), '');
  tid uuid := public.rr_my_tenant_id();
begin
  if me = '' or tid is null or not public.rr_saved_signature_allowed() then
    raise exception 'Only managers and admins who finished two step sign in can save a signature.';
  end if;
  if p_png is null or p_png !~ '^data:image/png;base64,' or char_length(p_png) < 80 or char_length(p_png) > 600000 then
    raise exception 'Draw your signature first.';
  end if;
  insert into public.user_saved_signatures as s (tenant_id, user_email, signature_enc)
  values (tid, lower(me), public.rr_fle_encrypt(p_png))
  on conflict (tenant_id, user_email)
    do update set signature_enc = excluded.signature_enc, updated_at = now();
end $$;

create or replace function public.rr_saved_signature_clear()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.user_saved_signatures
  where tenant_id = public.rr_my_tenant_id() and user_email = lower(coalesce(public.rr_current_email(), ''));
end $$;

-- Whether I have one (never the image itself).
create or replace function public.rr_saved_signature_status()
returns table (saved boolean, updated_at timestamptz, allowed boolean)
language sql
stable
security definer
set search_path = public
as $$
  select exists (
           select 1 from public.user_saved_signatures s
           where s.tenant_id = public.rr_my_tenant_id() and s.user_email = lower(coalesce(public.rr_current_email(), ''))
         ),
         (select s.updated_at from public.user_saved_signatures s
           where s.tenant_id = public.rr_my_tenant_id() and s.user_email = lower(coalesce(public.rr_current_email(), ''))),
         public.rr_saved_signature_allowed()
$$;

-- Service role only (legal-sign countersign), after it has checked the caller.
create or replace function public.rr_saved_signature_read(p_tenant uuid, p_email text)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  c text;
begin
  select s.signature_enc into c from public.user_saved_signatures s
  where s.tenant_id = p_tenant and s.user_email = lower(p_email);
  if c is null then
    return null;
  end if;
  return public.rr_fle_decrypt(c);
end $$;

revoke all on function public.rr_saved_signature_set(text) from public, anon;
revoke all on function public.rr_saved_signature_clear() from public, anon;
revoke all on function public.rr_saved_signature_status() from public, anon;
revoke all on function public.rr_saved_signature_read(uuid, text) from public, anon, authenticated;
grant execute on function public.rr_saved_signature_set(text) to authenticated;
grant execute on function public.rr_saved_signature_clear() to authenticated;
grant execute on function public.rr_saved_signature_status() to authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.rr_saved_signature_read(uuid, text) to service_role;
  end if;
end $$;

-- Saved signature changes go to the audit log without the image.
drop trigger if exists rr_audit on public.user_saved_signatures;

notify pgrst, 'reload schema';
