-- Outreach copy guard (20261376090000_outreach_copy_guard.sql).
-- "CTRM Next" in any spelling stops approve and send for the platform tenant;
-- claim warnings need an explicit tick; signatures and the footer cannot be
-- saved with a blocked phrase; one access check per role and per tenant.
-- Fictional companies and people only.
begin;
\ir _fixtures.sql

create or replace function pg_temp.human(who text) returns void language plpgsql as $$
begin
  perform pg_temp.login(who);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.session_id', 'sess-' || who, true);
end $$;

create or replace function pg_temp.ai_admin() returns void language plpgsql as $$
begin
  perform pg_temp.login('admin');
  perform set_config('request.jwt.claim.session_id', '', true);
  perform set_config('request.jwt.claims',
    '{"sub":"00000000-0000-0000-0000-0000000001a1","role":"authenticated","iss":"highmast-mcp","hm_mcp_key":"11111111-1111-4111-8111-111111111111"}', true);
end $$;

-- Number of blocks / warnings the admin's live check gives for a subject and body.
create or replace function pg_temp.blocks(subj text, bod text) returns int language sql as $$
  select jsonb_array_length(public.rr_outreach_check_copy(subj, bod) -> 'blocks')
$$;
create or replace function pg_temp.warns(subj text, bod text) returns int language sql as $$
  select jsonb_array_length(public.rr_outreach_check_copy(subj, bod) -> 'warnings')
$$;
grant execute on all functions in schema pg_temp to anon, authenticated;

delete from public.outreach_events;
delete from public.outreach_messages;
delete from public.outreach_import_rows;
delete from public.outreach_import_batches;
delete from public.outreach_senders;
delete from public.outreach_settings;

------------------------------------------------------------
-- Built-in rule for the platform tenant only
------------------------------------------------------------
select pg_temp.expect(
  'CTRM Next' = any (public.rr_outreach_banned_phrases('a0000000-0000-4000-8000-000000000001')),
  'Red Reach (platform tenant) always blocks CTRM Next');
select pg_temp.expect(
  cardinality(public.rr_outreach_banned_phrases('b0000000-0000-4000-8000-000000000001')) = 0,
  'another company has no built-in blocked phrase');
select pg_temp.expect(
  public.rr_outreach_default_signature('Test Person', 'Example Reach FZE', 'a@b.example') not ilike '%ctrm%',
  'the default signature no longer names CTRM Next');

------------------------------------------------------------
-- Every spelling is caught, ordinary words are not
------------------------------------------------------------
select pg_temp.human('admin');
select public.rr_outreach_save_settings(10, 'Example Reach FZE', 'PO Box 0000, Test Free Zone, Example City', 'Opt out here:');
select public.rr_outreach_my_sender();

select pg_temp.expect(pg_temp.blocks('Intro', 'We work with CTRM Next.') = 1, 'CTRM Next in the body is blocked');
select pg_temp.expect(pg_temp.blocks('About CTRM NEXT', 'Hello') = 1, 'upper case in the subject is blocked');
select pg_temp.expect(pg_temp.blocks('Intro', 'see ctrm-next for more') = 1, 'ctrm-next is blocked');
select pg_temp.expect(pg_temp.blocks('Intro', 'CTRMNext') = 1, 'CTRMNext is blocked');
select pg_temp.expect(pg_temp.blocks('Intro', 'C.T.R.M. Next') = 1, 'C.T.R.M. Next is blocked');
select pg_temp.expect(pg_temp.blocks('Intro', E'ctrm\u200Bnext') = 1, 'a zero width space does not hide it');
select pg_temp.expect(pg_temp.blocks('Intro', 'CTRM   Next') = 1, 'extra spaces do not hide it');
select pg_temp.expect(
  pg_temp.blocks('Trade capture at Falcon Bay', 'How does your team handle trade capture, positions and settlement today? If your CTRM system and next steps are on the table, happy to talk.') = 0,
  'consultative copy that says "CTRM system and next steps" is not blocked');
select pg_temp.expect(
  pg_temp.warns('Trade capture at Falcon Bay', 'How does your team reconcile physical and paper trades today?') = 0,
  'consultative copy has no claim warnings');
select pg_temp.expect(pg_temp.warns('Intro', 'We resell ETRM software in the region.') >= 1, 'resale of ETRM software is a warning');
select pg_temp.expect(pg_temp.warns('Intro', 'Our clients include two majors.') >= 1, '"our clients include" is a warning');
select pg_temp.expect(pg_temp.warns('Intro', 'Close the books 40% faster.') >= 1, 'a percentage result is a warning');
select pg_temp.expect(pg_temp.warns('Intro', 'Our CTRM platform does this.') >= 1, '"our CTRM platform" is a warning');
select pg_temp.expect(pg_temp.warns('Intro', 'We are an official partner of a vendor.') >= 1, 'a partner claim is a warning');
reset role;

------------------------------------------------------------
-- Approve and send
------------------------------------------------------------
create temp table m as
with s as (select id from public.outreach_senders where email = 'mt-admin@redreach.ae')
select
  (select id from s) as sender,
  gen_random_uuid() as banned,
  gen_random_uuid() as claims,
  gen_random_uuid() as clean;
grant select on m to authenticated, service_role;

insert into public.outreach_messages (id, tenant_id, sender_id, company, to_name, to_email, subject, body, status)
select banned, 'a0000000-0000-4000-8000-000000000001'::uuid, sender, 'Falcon Bay Trading', 'Layla Test', 'layla@falconbay.example',
  'Trading risk at Falcon Bay', 'Hi Layla, a short note about CTRM Next.', 'draft' from m
union all
select claims, 'a0000000-0000-4000-8000-000000000001'::uuid, sender, 'Dune Metals', 'Ravi Test', 'ravi@dunemetals.example',
  'Settlement at Dune Metals', 'Hi Ravi, our clients include several metals traders.', 'draft' from m
union all
select clean, 'a0000000-0000-4000-8000-000000000001'::uuid, sender, 'Coral Petroleum', 'Priya Test', 'priya@coral.example',
  'Freight workflows at Coral', 'Hi Priya, how does your team consolidate freight and cargo data today?', 'draft' from m;

select pg_temp.human('admin');
select pg_temp.expect(
  pg_temp.fails($$select public.rr_outreach_decide((select banned from m), 'approve')$$),
  'an email that mentions CTRM Next cannot be approved');
select pg_temp.expect(
  pg_temp.fails($$select public.rr_outreach_decide((select banned from m), 'approve', '', true)$$),
  'ticking the claims box does not unblock CTRM Next');
select pg_temp.expect(
  pg_temp.fails($$select public.rr_outreach_decide((select claims from m), 'approve')$$),
  'an email with a claim warning needs the tick');
select pg_temp.expect(
  (select status from public.rr_outreach_decide((select claims from m), 'approve', '', true)) = 'ready',
  'with the tick it is approved');
select pg_temp.expect(
  (select cardinality(copy_warnings) from public.outreach_messages where id = (select claims from m)) >= 1,
  'the checked warnings are stored on the email');
select public.rr_outreach_edit((select claims from m), 'ravi@dunemetals.example', 'Settlement at Dune Metals', 'Hi Ravi, how do you reconcile settlements today?');
select pg_temp.expect(
  (select status = 'awaiting_approval' and cardinality(copy_warnings) = 0 from public.outreach_messages where id = (select claims from m)),
  'an edit clears the approval and the stored warnings');
select pg_temp.expect(
  (select status from public.rr_outreach_decide((select clean from m), 'approve')) = 'ready',
  'clean consultative copy is approved without a tick');
reset role;

-- A signature changed behind the app's back (or written before this ran) stops the send.
update public.outreach_senders set signature = signature || E'\nOn behalf of CTRM Next' where id = (select sender from m);
select pg_temp.human('admin');
select pg_temp.expect(
  pg_temp.fails($$select public.rr_outreach_claim_send((select clean from m))$$),
  'an approved email cannot be sent while the signature mentions CTRM Next');
select pg_temp.expect(
  (select count(*) from jsonb_array_elements(public.rr_outreach_copy_problems()) p where p ->> 'kind' = 'sender') = 1,
  'the signature is listed as a problem');
select pg_temp.expect(
  (select count(*) from jsonb_array_elements(public.rr_outreach_copy_problems()) p
   where p ->> 'kind' = 'message' and (p ->> 'id')::uuid = (select banned from m)) = 1,
  'the blocked draft is listed as a problem');
select pg_temp.expect(
  pg_temp.fails($$select public.rr_outreach_save_sender((select sender from m), 'MT Admin', E'MT Admin\nOn behalf of CTRM-Next')$$),
  'a signature with CTRM Next cannot be saved');
select public.rr_outreach_save_sender((select sender from m), 'MT Admin', E'MT Admin\nExample Reach FZE\nmt-admin@redreach.ae');
select pg_temp.expect(
  (select count(*) from jsonb_array_elements(public.rr_outreach_copy_problems()) p where p ->> 'kind' = 'sender') = 0,
  'a rewritten signature is no longer a problem');
select pg_temp.expect(
  pg_temp.fails($$select public.rr_outreach_save_settings(10, 'CTRM Next partner FZE', 'PO Box 0000', 'Opt out here:')$$),
  'the company footer cannot be saved with CTRM Next');
reset role;

-- The footer changed behind the app's back also stops the send.
update public.outreach_settings set opt_out_text = 'Not for you? CTRM Next will stop:' where tenant_id = 'a0000000-0000-4000-8000-000000000001';
select pg_temp.human('admin');
select pg_temp.expect(
  pg_temp.fails($$select public.rr_outreach_claim_send((select clean from m))$$),
  'an approved email cannot be sent while the footer mentions CTRM Next');
reset role;
update public.outreach_settings set opt_out_text = 'Opt out here:' where tenant_id = 'a0000000-0000-4000-8000-000000000001';
select pg_temp.human('admin');
select pg_temp.expect(
  (select j ->> 'subject' from (select public.rr_outreach_claim_send((select clean from m)) as j) x) = 'Freight workflows at Coral',
  'with a clean signature and footer the approved email can be sent');
reset role;

------------------------------------------------------------
-- Copy rules: admin only, built-in rule cannot be removed
------------------------------------------------------------
select pg_temp.human('manager');
select pg_temp.expect(
  pg_temp.fails($$select public.rr_outreach_save_copy_rules(array['Acme Secret'], '{}', '')$$),
  'a manager cannot change the copy rules');
select pg_temp.expect(pg_temp.blocks('Intro', 'CTRM Next') = 1, 'a manager''s live check uses the same rules');
reset role;

select pg_temp.human('admin');
select public.rr_outreach_save_copy_rules(array['Acme Secret'], array['\mguarantee(d|s)?\M'], 'We review trading workflows and introduce specialist providers.');
select pg_temp.expect(pg_temp.blocks('Intro', 'about acme-secret') = 1, 'an added phrase is blocked');
select pg_temp.expect(pg_temp.blocks('Intro', 'CTRM Next') = 1, 'CTRM Next stays blocked when the own list changes');
select public.rr_outreach_save_copy_rules('{}', '{}', '');
select pg_temp.expect(pg_temp.blocks('Intro', 'CTRM Next') = 1, 'CTRM Next stays blocked with an empty own list');
select pg_temp.expect(
  (public.rr_outreach_copy_rules() -> 'built_in') ? 'CTRM Next',
  'the page is told CTRM Next is built in');
select pg_temp.expect(
  pg_temp.fails($$select public.rr_outreach_save_copy_rules('{}', array['(unclosed'], '')$$),
  'an invalid claim pattern is refused');
select pg_temp.expect(
  pg_temp.fails($$select public.rr_outreach_save_copy_rules('{}', '{}', 'We are the CTRM Next people.')$$),
  'positioning with CTRM Next is refused');
reset role;

------------------------------------------------------------
-- Who can use the guard functions
------------------------------------------------------------
select pg_temp.ai_admin();
select pg_temp.expect(pg_temp.fails($$select public.rr_outreach_check_copy('a', 'b')$$), 'an AI connector key cannot run the copy check');
select pg_temp.expect(pg_temp.fails($$select public.rr_outreach_copy_rules()$$), 'an AI connector key cannot read the copy rules');
select pg_temp.expect(pg_temp.fails($$select public.rr_outreach_copy_problems()$$), 'an AI connector key cannot list problems');
select pg_temp.expect(pg_temp.fails($$select public.rr_outreach_save_copy_rules('{}', '{}', '')$$), 'an AI connector key cannot change the rules');
reset role;

select pg_temp.human('sales');
select pg_temp.expect(pg_temp.fails($$select public.rr_outreach_check_copy('a', 'b')$$), 'sales cannot run the copy check');
select pg_temp.expect(pg_temp.fails($$select public.rr_outreach_copy_problems()$$), 'sales cannot list problems');
reset role;

select pg_temp.human('viewer');
select pg_temp.expect(pg_temp.fails($$select public.rr_outreach_copy_rules()$$), 'a viewer cannot read the copy rules');
reset role;

set local role authenticated;
select pg_temp.expect(
  pg_temp.fails($$select public.rr_outreach_copy_check('a0000000-0000-4000-8000-000000000001', '{"body":"x"}'::jsonb, true)$$),
  'the inner check (any tenant) cannot be called directly');
select pg_temp.expect(
  pg_temp.fails($$select public.rr_outreach_banned_phrases('a0000000-0000-4000-8000-000000000001')$$),
  'another tenant''s phrase list cannot be read directly');
reset role;

insert into public.view_as_sessions (admin_email, target_email, auth_session_id, expires_at)
values ('mt-admin@redreach.ae', 'mt-manager@redreach.ae', 'sess-manager', now() + interval '20 minutes');
select pg_temp.human('manager');
select pg_temp.expect(pg_temp.fails($$select public.rr_outreach_copy_problems()$$), 'a View as session cannot list problems');
reset role;
delete from public.view_as_sessions where auth_session_id = 'sess-manager';

select pg_temp.human('b_admin');
select pg_temp.expect(pg_temp.blocks('Intro', 'CTRM Next') = 0, 'another company is not bound by Red Reach''s built-in rule');
select pg_temp.expect(jsonb_array_length(public.rr_outreach_copy_problems()) = 0, 'another company sees none of Red Reach''s problems');
select pg_temp.expect(
  pg_temp.fails($$select public.rr_outreach_decide((select banned from m), 'approve')$$),
  'another company''s admin cannot approve a Red Reach email');
reset role;

rollback;
