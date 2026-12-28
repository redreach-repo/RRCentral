-- Website enquiry claims (2026-12-28, audit follow-up to PR #791 and
-- RedReach2027 PR #139).
--
-- Found in the independent audit: WordPress trusted a browser-set field
-- (rr_lead_intake=sent) to skip forwarding, and when Turnstile or lead-intake
-- failed it forwarded with the shared secret, going round Turnstile and the
-- rate limits.
--
-- The fix keeps the evidence in HighMast. A website form sends its own random
-- id as client_ref. lead-intake writes the website_inquiries row first, as
-- status 'pending' with that client_ref, right after the form token, CAPTCHA
-- and limits pass and before any CRM write, then marks it 'converted'.
-- WordPress then only asks lead-intake (action "confirm", shared secret)
-- whether that id was taken; confirm never creates a lead.
--
--  * client_ref: the form's id, '' for leads without one (landing page,
--    WhatsApp clicks, staff imports, older website versions).
--  * claimed_at: when a run took the claim; a run that stopped half way can be
--    taken over after two minutes (CLAIM_LEASE_MS in app/src/lib/leadIntake.ts).
--  * One claim per form id per company: a unique index, so a retry, a double
--    click or two runs at once can never make a second row or CRM record.
--
-- Nothing else changes: no policy, grant or trigger is touched, so the
-- PR #790 guard (rr_aa_website_inquiry_anon_guard), the server clock and the
-- anon INSERT revoke stay exactly as they are. Pending rows are not listed as
-- new leads (the app, digest and dashboard read only 'new' and 'converted').
-- Safe to re-run.

alter table public.website_inquiries add column if not exists client_ref text not null default '';
alter table public.website_inquiries add column if not exists claimed_at timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'website_inquiries_client_ref_len'
                 and conrelid = 'public.website_inquiries'::regclass) then
    alter table public.website_inquiries
      add constraint website_inquiries_client_ref_len check (char_length(client_ref) <= 80);
  end if;
end $$;

create unique index if not exists website_inquiries_tenant_client_ref_key
  on public.website_inquiries (tenant_id, client_ref)
  where client_ref <> '';
