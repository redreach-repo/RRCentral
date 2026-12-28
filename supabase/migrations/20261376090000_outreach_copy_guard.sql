-- Prospect outreach copy guard (Alfred, 28 Dec 2026; spec "HighMast outreach
-- upgrade", PR 1 of 9).
--
-- Red Reach outreach never names CTRM Next and never claims to own, build or
-- resell CTRM/ETRM software. This migration enforces that in the database,
-- for every way an outreach email can be approved or sent:
--
--   * Blocked phrases. For the platform tenant (tenants.is_platform_admin,
--     Red Reach) "CTRM Next" is always blocked and cannot be removed. Each
--     company can add its own phrases in outreach_settings.banned_phrases.
--     Matching ignores case, spaces, punctuation and invisible characters, so
--     "CTRM Next", "ctrm-next", "CTRMNext" and "C.T.R.M. Next" all match.
--     A blocked phrase in the subject, body, sender signature or company
--     footer stops Approve and stops Send, also for emails approved before
--     this ran (rr_outreach_blocker is used by both).
--   * Claim warnings. Patterns in outreach_settings.claim_patterns (ownership
--     or resale of CTRM/ETRM software, "our clients include", certified,
--     partner, exclusive, guaranteed, percentages and "x times" results).
--     A match does not block, but Approve needs p_ack_warnings = true ("I
--     have checked these claims"). The warnings are stored on the message.
--   * Signatures and the company footer cannot be saved with a blocked
--     phrase, and the default signature no longer says "On behalf of CTRM
--     Next". Existing signatures that do are blocked until rewritten
--     (Alfred's decision 8): rr_outreach_copy_problems() lists them.
--
-- New: outreach_settings.banned_phrases, claim_patterns, positioning (used by
-- templates and AI drafts in later PRs); outreach_messages.copy_warnings;
-- functions rr_outreach_copy_squash, rr_outreach_banned_phrases,
-- rr_outreach_copy_check, rr_outreach_copy_rules, rr_outreach_save_copy_rules,
-- rr_outreach_check_copy, rr_outreach_copy_problems. Changed:
-- rr_outreach_default_signature, rr_outreach_save_settings,
-- rr_outreach_save_sender, rr_outreach_blocker, rr_outreach_decide (new
-- p_ack_warnings argument, default false).
--
-- Access is unchanged: admin and manager in a real sign in session only;
-- AI connector (MCP) keys, API keys and View as sessions are refused by
-- rr_outreach_require_human(). Every function works on the caller's own
-- tenant. No table gets a new policy; no existing rows change except the
-- new columns' defaults.
--
-- Safe to re-run. Run after 20261338090000_outreach_pipeline.sql and
-- 20261375090000_multi_tenant_hardening.sql (tenants.is_platform_admin).
--
-- To reverse: re-run the function bodies from 20261338090000 (decide with 3
-- arguments, after dropping the 4 argument one), then
--   drop function if exists public.rr_outreach_copy_squash(text),
--     public.rr_outreach_banned_phrases(uuid), public.rr_outreach_copy_check(uuid, jsonb, boolean),
--     public.rr_outreach_copy_rules(), public.rr_outreach_save_copy_rules(text[], text[], text),
--     public.rr_outreach_check_copy(text, text), public.rr_outreach_copy_problems();
--   alter table public.outreach_settings drop column if exists banned_phrases,
--     drop column if exists claim_patterns, drop column if exists positioning;
--   alter table public.outreach_messages drop column if exists copy_warnings;

set client_min_messages = warning;

do $$
begin
  if to_regclass('public.outreach_messages') is null
     or to_regprocedure('public.rr_outreach_require_human()') is null then
    raise exception 'Run 20261338090000_outreach_pipeline.sql first.';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'tenants' and column_name = 'is_platform_admin'
  ) then
    raise exception 'Run 20261375090000_multi_tenant_hardening.sql first (tenants.is_platform_admin).';
  end if;
end $$;

------------------------------------------------------------
-- 1. Columns
------------------------------------------------------------
-- Claim warning patterns are PostgreSQL regular expressions, matched without
-- regard to case. \m and \M mark the start and end of a word. The app keeps
-- the same list in app/src/lib/outreach/copyGuard.ts (a test checks they match).
-- BEGIN DEFAULT CLAIM PATTERNS
alter table public.outreach_settings
  add column if not exists banned_phrases text[] not null default '{}',
  add column if not exists claim_patterns text[] not null default array[
    '\m(our|my)\s+(own\s+)?(ctrm|etrm|trading)\s+(software|platform|system|solution|product|tool)s?\M',
    '\mwe\s+(develop|build|built|sell|resell|license|licence|operate|own|supply|implement)\M[^.!?]{0,60}\m(ctrm|etrm)\M',
    '\mour\s+(clients|customers)\s+(include|includes|such\s+as)\M',
    '\mcertified\M',
    '\m(official|exclusive|preferred|strategic|certified)\s+partners?\M',
    '\mexclusive(ly)?\M',
    '\mguarantee(d|s)?\M',
    '\d+(\.\d+)?\s?(%|per\s?cent|percent)',
    '\m\d+(\.\d+)?\s?(x|times)\s+(faster|more|better|less|fewer|quicker)\M'
  ]::text[],
  add column if not exists positioning text not null default '';
-- END DEFAULT CLAIM PATTERNS

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'outreach_settings_copy_rules_size') then
    alter table public.outreach_settings add constraint outreach_settings_copy_rules_size check (
      cardinality(banned_phrases) <= 50 and cardinality(claim_patterns) <= 50 and char_length(positioning) <= 4000
    );
  end if;
end $$;

alter table public.outreach_messages
  add column if not exists copy_warnings text[] not null default '{}';

comment on column public.outreach_settings.banned_phrases is
  'Phrases this company never puts in outreach. For the platform tenant (Red Reach) "CTRM Next" is always blocked as well, see rr_outreach_banned_phrases().';
comment on column public.outreach_settings.claim_patterns is
  'Regular expressions (case-insensitive) for claims a person must check before approving: ownership or resale of CTRM/ETRM software, client results, partners, certifications, exclusivity.';
comment on column public.outreach_settings.positioning is
  'How the company describes itself in outreach; used by templates and AI drafts.';
comment on column public.outreach_messages.copy_warnings is
  'Claim warnings the approver confirmed they checked when approving (empty when there were none).';

------------------------------------------------------------
-- 2. Helpers
------------------------------------------------------------
-- Lower case, letters and digits only: "C.T.R.M - Next" -> "ctrmnext".
-- Spaces, punctuation and invisible characters (zero width, soft hyphen) go.
create or replace function public.rr_outreach_copy_squash(p text)
returns text
language sql
immutable
as $$
  select regexp_replace(lower(coalesce(p, '')), '[^a-z0-9]+', '', 'g')
$$;

-- Every blocked phrase for a company: its own list, plus "CTRM Next" for the
-- platform tenant. Never empty strings; never shorter than 3 letters once squashed.
create or replace function public.rr_outreach_banned_phrases(p_tenant uuid)
returns text[]
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(array_agg(distinct p order by p), '{}')
  from (
    select btrim(x) as p
    from public.outreach_settings s, unnest(s.banned_phrases) x
    where s.tenant_id = p_tenant and s.deleted_at is null
    union
    select 'CTRM Next' from public.tenants t where t.id = p_tenant and t.is_platform_admin
  ) q
  where char_length(public.rr_outreach_copy_squash(p)) >= 3
$$;
revoke all on function public.rr_outreach_banned_phrases(uuid) from public, anon, authenticated;

-- Check the parts of an email. p_parts: {"subject": "...", "body": "...",
-- "signature": "...", "footer": "..."} (any may be missing). Blocked phrases
-- are looked for in every part; claim warnings only in the subject and body.
-- Returns {"blocks": [...], "warnings": [...]}, plain sentences.
create or replace function public.rr_outreach_copy_check(p_tenant uuid, p_parts jsonb, p_with_warnings boolean default true)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  banned text[] := public.rr_outreach_banned_phrases(p_tenant);
  patterns text[];
  part text;
  label text;
  txt text;
  phrase text;
  pat text;
  hit text[];
  blocks text[] := '{}';
  warnings text[] := '{}';
begin
  foreach part in array array['subject', 'body', 'signature', 'footer'] loop
    txt := coalesce(p_parts ->> part, '');
    continue when btrim(txt) = '';
    label := case part when 'subject' then 'subject' when 'body' then 'email' when 'signature' then 'sender signature' else 'company footer' end;
    foreach phrase in array banned loop
      if position(public.rr_outreach_copy_squash(phrase) in public.rr_outreach_copy_squash(txt)) > 0 then
        blocks := blocks || format('The %s mentions "%s". Remove it before approving.', label, phrase);
      end if;
    end loop;
  end loop;

  if p_with_warnings then
    select s.claim_patterns into patterns
    from public.outreach_settings s where s.tenant_id = p_tenant and s.deleted_at is null limit 1;
    foreach part in array array['subject', 'body'] loop
      txt := coalesce(p_parts ->> part, '');
      continue when btrim(txt) = '';
      foreach pat in array coalesce(patterns, '{}') loop
        begin
          hit := regexp_match(txt, '(' || pat || ')', 'i');
        exception when others then
          hit := null; -- a broken pattern never blocks an email
        end;
        if hit is not null then
          warnings := warnings || format('Check this claim: "%s"', left(btrim(hit[1]), 80));
        end if;
      end loop;
    end loop;
  end if;

  return jsonb_build_object(
    'blocks', to_jsonb(coalesce((select array_agg(distinct b) from unnest(blocks) b), '{}')),
    'warnings', to_jsonb(coalesce((select array_agg(distinct w) from unnest(warnings) w), '{}'))
  );
end $$;
revoke all on function public.rr_outreach_copy_check(uuid, jsonb, boolean) from public, anon, authenticated;

-- The parts of an outreach email as it would go out: subject, body, the
-- sender's signature and the company footer.
create or replace function public.rr_outreach_message_parts(m public.outreach_messages)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'subject', m.subject,
    'body', m.body,
    'signature', coalesce((select signature from public.outreach_senders where id = m.sender_id), ''),
    'footer', coalesce((
      select concat_ws(chr(10), company_legal_name, company_address, opt_out_text)
      from public.outreach_settings where tenant_id = m.tenant_id and deleted_at is null limit 1), '')
  )
$$;
revoke all on function public.rr_outreach_message_parts(public.outreach_messages) from public, anon, authenticated;

------------------------------------------------------------
-- 3. What the page reads and saves
------------------------------------------------------------
-- The rules in force for my company.
create or replace function public.rr_outreach_copy_rules()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  me public.app_users := public.rr_outreach_require_human();
  s public.outreach_settings%rowtype;
begin
  select * into s from public.outreach_settings where tenant_id = me.tenant_id and deleted_at is null limit 1;
  return jsonb_build_object(
    'banned', to_jsonb(public.rr_outreach_banned_phrases(me.tenant_id)),
    'built_in', to_jsonb(case when exists (select 1 from public.tenants t where t.id = me.tenant_id and t.is_platform_admin)
                              then array['CTRM Next'] else '{}'::text[] end),
    'own', to_jsonb(coalesce(s.banned_phrases, '{}')),
    'claim_patterns', to_jsonb(coalesce(s.claim_patterns, '{}')),
    'positioning', coalesce(s.positioning, '')
  );
end $$;
revoke all on function public.rr_outreach_copy_rules() from public, anon;
grant execute on function public.rr_outreach_copy_rules() to authenticated;

-- Admins only. Claim patterns must be valid regular expressions.
create or replace function public.rr_outreach_save_copy_rules(p_banned text[], p_claim_patterns text[], p_positioning text)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me public.app_users := public.rr_outreach_require_human();
  s public.outreach_settings := public.rr_outreach_settings_row(me.tenant_id);
  banned text[];
  patterns text[];
  x text;
  v_check jsonb;
begin
  if me.role <> 'admin' then
    raise exception 'Only an admin can change the outreach copy rules.' using errcode = '42501';
  end if;
  select coalesce(array_agg(distinct left(btrim(v), 200)), '{}') into banned
  from unnest(coalesce(p_banned, '{}')) v where char_length(public.rr_outreach_copy_squash(v)) >= 3;
  select coalesce(array_agg(distinct left(btrim(v), 300)), '{}') into patterns
  from unnest(coalesce(p_claim_patterns, '{}')) v where btrim(v) <> '';
  if cardinality(banned) > 50 or cardinality(patterns) > 50 then
    raise exception 'Keep at most 50 phrases and 50 claim patterns.';
  end if;
  foreach x in array patterns loop
    begin
      perform regexp_match('', x, 'i');
    exception when others then
      raise exception 'This claim pattern is not a valid regular expression: %', x;
    end;
  end loop;
  if char_length(coalesce(p_positioning, '')) > 4000 then
    raise exception 'Keep the positioning under 4,000 characters.';
  end if;

  update public.outreach_settings
  set banned_phrases = banned,
      claim_patterns = patterns,
      positioning = btrim(coalesce(p_positioning, '')),
      updated_by = coalesce(public.rr_current_email(), ''),
      updated_at = now()
  where id = s.id;

  -- The positioning is reused in emails, so it follows the same rule (checked
  -- after the update, so a phrase added in this same save counts too; an
  -- exception undoes the update).
  v_check := public.rr_outreach_copy_check(me.tenant_id, jsonb_build_object('body', coalesce(p_positioning, '')), false);
  if jsonb_array_length(v_check -> 'blocks') > 0 then
    raise exception 'The positioning mentions a blocked phrase. Remove it first.';
  end if;
  return public.rr_outreach_copy_rules();
end $$;
revoke all on function public.rr_outreach_save_copy_rules(text[], text[], text) from public, anon;
grant execute on function public.rr_outreach_save_copy_rules(text[], text[], text) to authenticated;

-- Live check for the review screen: my company's rules on this subject and
-- body. Nothing is saved.
create or replace function public.rr_outreach_check_copy(p_subject text, p_body text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  me public.app_users := public.rr_outreach_require_human();
begin
  return public.rr_outreach_copy_check(me.tenant_id, jsonb_build_object(
    'subject', left(coalesce(p_subject, ''), 300),
    'body', left(coalesce(p_body, ''), 20000)));
end $$;
revoke all on function public.rr_outreach_check_copy(text, text) from public, anon;
grant execute on function public.rr_outreach_check_copy(text, text) to authenticated;

-- Everything in my company that a blocked phrase stops now: open emails
-- (draft to ready), active sender signatures and the company footer.
-- [{kind: message|sender|settings, id, label, status, problems: [...]}]
create or replace function public.rr_outreach_copy_problems()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  me public.app_users := public.rr_outreach_require_human();
  out_ jsonb := '[]'::jsonb;
  r record;
  v_check jsonb;
begin
  for r in
    select m.id, m.company, m.to_email, m.status, m.subject, m.body
    from public.outreach_messages m
    where m.tenant_id = me.tenant_id and m.deleted_at is null
      and m.status in ('draft', 'awaiting_approval', 'approved', 'ready')
    order by m.created_at desc
    limit 2000
  loop
    v_check := public.rr_outreach_copy_check(me.tenant_id, jsonb_build_object('subject', r.subject, 'body', r.body), false);
    if jsonb_array_length(v_check -> 'blocks') > 0 then
      out_ := out_ || jsonb_build_object('kind', 'message', 'id', r.id,
        'label', coalesce(nullif(r.company, ''), r.to_email), 'status', r.status, 'problems', v_check -> 'blocks');
    end if;
  end loop;

  for r in
    select s.id, s.email, s.signature from public.outreach_senders s
    where s.tenant_id = me.tenant_id and s.deleted_at is null and s.active
  loop
    v_check := public.rr_outreach_copy_check(me.tenant_id, jsonb_build_object('signature', r.signature), false);
    if jsonb_array_length(v_check -> 'blocks') > 0 then
      out_ := out_ || jsonb_build_object('kind', 'sender', 'id', r.id, 'label', r.email, 'status', '',
        'problems', v_check -> 'blocks');
    end if;
  end loop;

  for r in
    select s.id, concat_ws(chr(10), s.company_legal_name, s.company_address, s.opt_out_text) as footer
    from public.outreach_settings s where s.tenant_id = me.tenant_id and s.deleted_at is null
  loop
    v_check := public.rr_outreach_copy_check(me.tenant_id, jsonb_build_object('footer', r.footer), false);
    if jsonb_array_length(v_check -> 'blocks') > 0 then
      out_ := out_ || jsonb_build_object('kind', 'settings', 'id', r.id, 'label', 'Company footer', 'status', '',
        'problems', v_check -> 'blocks');
    end if;
  end loop;
  return out_;
end $$;
revoke all on function public.rr_outreach_copy_problems() from public, anon;
grant execute on function public.rr_outreach_copy_problems() to authenticated;

------------------------------------------------------------
-- 4. Signature and footer: never saved with a blocked phrase
------------------------------------------------------------
-- The default signature no longer names CTRM Next.
create or replace function public.rr_outreach_default_signature(p_name text, p_company text, p_email text)
returns text
language sql
immutable
as $$
  select concat_ws(chr(10),
    nullif(btrim(coalesce(p_name, '')), ''),
    nullif(btrim(coalesce(p_company, '')), ''),
    nullif(lower(btrim(coalesce(p_email, ''))), ''))
$$;

create or replace function public.rr_outreach_save_settings(
  p_daily_cap integer,
  p_legal_name text,
  p_address text,
  p_opt_out_text text
)
returns public.outreach_settings
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me public.app_users := public.rr_outreach_require_human();
  s public.outreach_settings := public.rr_outreach_settings_row(me.tenant_id);
  v_check jsonb;
begin
  if p_daily_cap is null or p_daily_cap < 1 or p_daily_cap > 200 then
    raise exception 'The daily cap must be between 1 and 200.';
  end if;
  if btrim(coalesce(p_opt_out_text, '')) = '' then
    raise exception 'Keep an opt-out line; every email needs one.';
  end if;
  v_check := public.rr_outreach_copy_check(me.tenant_id, jsonb_build_object(
    'footer', concat_ws(chr(10), p_legal_name, p_address, p_opt_out_text)), false);
  if jsonb_array_length(v_check -> 'blocks') > 0 then
    raise exception '%', v_check -> 'blocks' ->> 0;
  end if;
  update public.outreach_settings
  set daily_cap = p_daily_cap,
      company_legal_name = btrim(coalesce(p_legal_name, '')),
      company_address = btrim(coalesce(p_address, '')),
      opt_out_text = btrim(p_opt_out_text),
      updated_by = coalesce(public.rr_current_email(), ''),
      updated_at = now()
  where id = s.id
  returning * into s;
  return s;
end $$;
revoke all on function public.rr_outreach_save_settings(integer, text, text, text) from public, anon;
grant execute on function public.rr_outreach_save_settings(integer, text, text, text) to authenticated;

create or replace function public.rr_outreach_save_sender(p_id uuid, p_display_name text, p_signature text, p_active boolean default true)
returns public.outreach_senders
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me public.app_users := public.rr_outreach_require_human();
  r public.outreach_senders%rowtype;
  v_check jsonb;
begin
  select * into r from public.outreach_senders
  where id = p_id and tenant_id = me.tenant_id and deleted_at is null for update;
  if r.id is null then
    raise exception 'That sender was not found.';
  end if;
  if r.email <> lower(me.email) and me.role <> 'admin' then
    raise exception 'You can only change your own signature.';
  end if;
  if btrim(coalesce(p_signature, '')) = '' then
    raise exception 'A signature is needed: it says who is writing.';
  end if;
  v_check := public.rr_outreach_copy_check(me.tenant_id, jsonb_build_object('signature', p_signature), false);
  if jsonb_array_length(v_check -> 'blocks') > 0 then
    raise exception '%', v_check -> 'blocks' ->> 0;
  end if;
  update public.outreach_senders
  set display_name = left(btrim(coalesce(p_display_name, '')), 120),
      signature = left(btrim(p_signature), 2000),
      active = coalesce(p_active, true),
      updated_at = now()
  where id = r.id
  returning * into r;
  return r;
end $$;
revoke all on function public.rr_outreach_save_sender(uuid, text, text, boolean) from public, anon;
grant execute on function public.rr_outreach_save_sender(uuid, text, text, boolean) to authenticated;

------------------------------------------------------------
-- 5. Approve and send: a blocked phrase stops both
------------------------------------------------------------
-- Same checks as before, plus the copy guard last. Used by rr_outreach_decide
-- (approve) and rr_outreach_claim_send (send), so an email approved before
-- this migration cannot go out with a blocked phrase either.
create or replace function public.rr_outreach_blocker(m public.outreach_messages)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  s public.outreach_settings%rowtype;
  snd public.outreach_senders%rowtype;
  v_check jsonb;
begin
  if not public.rr_outreach_email_ok(m.to_email) then
    return 'No valid email address';
  end if;
  if public.rr_outreach_generic_local(m.to_email) then
    return 'Only a general address: find a named person';
  end if;
  if public.rr_outreach_is_suppressed(m.tenant_id, m.to_email) then
    return 'This address or domain asked not to be emailed';
  end if;
  if btrim(m.subject) = '' or btrim(m.body) = '' then
    return 'Subject and body are both needed';
  end if;
  select * into snd from public.outreach_senders where id = m.sender_id and deleted_at is null;
  if snd.id is null or not snd.active then
    return 'No active sender';
  end if;
  if btrim(snd.signature) = '' then
    return 'The sender has no signature';
  end if;
  select * into s from public.outreach_settings where tenant_id = m.tenant_id and deleted_at is null limit 1;
  if s.id is null or btrim(s.company_address) = '' or btrim(s.company_legal_name) = '' then
    return 'Add the company legal name and postal address in Outreach settings';
  end if;
  v_check := public.rr_outreach_copy_check(m.tenant_id, public.rr_outreach_message_parts(m), false);
  if jsonb_array_length(v_check -> 'blocks') > 0 then
    return v_check -> 'blocks' ->> 0;
  end if;
  return '';
end $$;
revoke all on function public.rr_outreach_blocker(public.outreach_messages) from public, anon, authenticated;

-- rr_outreach_decide gains p_ack_warnings. The 3 argument version goes, so
-- calls by name keep working (the new argument defaults to false).
drop function if exists public.rr_outreach_decide(uuid, text, text);

create or replace function public.rr_outreach_decide(
  p_id uuid,
  p_decision text,
  p_reason text default '',
  p_ack_warnings boolean default false
)
returns public.outreach_messages
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me public.app_users := public.rr_outreach_require_human();
  m public.outreach_messages%rowtype;
  blocker text;
  v_check jsonb;
  v_warnings text[] := '{}';
begin
  select * into m from public.outreach_messages
  where id = p_id and tenant_id = me.tenant_id and deleted_at is null for update;
  if m.id is null then
    raise exception 'That email was not found.';
  end if;
  if m.status in ('sending', 'sent', 'replied', 'bounced', 'unsubscribed') then
    raise exception 'This email has already been sent.';
  end if;

  if p_decision = 'approve' then
    if btrim(m.subject) = '' or btrim(m.body) = '' then
      raise exception 'Write a subject and a body before approving.';
    end if;
    if not public.rr_outreach_email_ok(m.to_email) then
      raise exception 'Add the contact''s email address before approving.';
    end if;
    -- Copy guard: a blocked phrase anywhere in what goes out stops the approval.
    v_check := public.rr_outreach_copy_check(m.tenant_id, public.rr_outreach_message_parts(m), true);
    if jsonb_array_length(v_check -> 'blocks') > 0 then
      raise exception '%', v_check -> 'blocks' ->> 0 using hint = 'copy_blocked';
    end if;
    select coalesce(array_agg(w), '{}') into v_warnings from jsonb_array_elements_text(v_check -> 'warnings') w;
    if cardinality(v_warnings) > 0 and not coalesce(p_ack_warnings, false) then
      raise exception 'Check these claims, then tick "I have checked these claims" and approve: %',
        array_to_string(v_warnings, '; ') using hint = 'copy_warnings';
    end if;
    blocker := public.rr_outreach_blocker(m);
    update public.outreach_messages
    set status = case when blocker = '' then 'ready' else 'approved' end,
        approved_by = me.id,
        approved_at = now(),
        approved_hash = public.rr_outreach_hash(m.to_email, m.subject, m.body),
        blocked_reason = blocker,
        decided_reason = left(coalesce(p_reason, ''), 500),
        copy_warnings = v_warnings,
        last_error = ''
    where id = m.id
    returning * into m;
    insert into public.outreach_events (tenant_id, message_id, event, actor_email, detail)
    values (me.tenant_id, m.id, 'approved', lower(me.email),
      jsonb_build_object('blocked_reason', blocker, 'claims_checked', cardinality(v_warnings)));
  elsif p_decision in ('reject', 'pass') then
    update public.outreach_messages
    set status = case p_decision when 'reject' then 'rejected' else 'passed' end,
        decided_reason = left(coalesce(p_reason, ''), 500),
        blocked_reason = ''
    where id = m.id
    returning * into m;
    insert into public.outreach_events (tenant_id, message_id, event, actor_email, detail)
    values (me.tenant_id, m.id, case p_decision when 'reject' then 'rejected' else 'passed' end, lower(me.email),
      jsonb_build_object('reason', left(coalesce(p_reason, ''), 500)));
  elsif p_decision = 'reopen' then
    update public.outreach_messages
    set status = 'awaiting_approval', blocked_reason = ''
    where id = m.id
    returning * into m;
    insert into public.outreach_events (tenant_id, message_id, event, actor_email)
    values (me.tenant_id, m.id, 'reset', lower(me.email));
  else
    raise exception 'Unknown decision.';
  end if;
  return m;
end $$;
revoke all on function public.rr_outreach_decide(uuid, text, text, boolean) from public, anon;
grant execute on function public.rr_outreach_decide(uuid, text, text, boolean) to authenticated;

-- An approval clears copy_warnings when the text changes (the guard trigger
-- already clears the approval itself).
create or replace function public.rr_outreach_copy_warnings_reset()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.approved_hash is null then
    new.copy_warnings := '{}';
  end if;
  return new;
end $$;
revoke all on function public.rr_outreach_copy_warnings_reset() from public;

-- Runs after rr_outreach_message_guard (triggers fire in name order).
drop trigger if exists rr_outreach_slot_copy_warnings on public.outreach_messages;
create trigger rr_outreach_slot_copy_warnings before update on public.outreach_messages
  for each row execute function public.rr_outreach_copy_warnings_reset();

notify pgrst, 'reload schema';
