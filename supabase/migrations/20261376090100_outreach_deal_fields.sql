-- Outreach upgrade PR 2 of 9: outreach trigger and notes on CTRM deals (2026-12-28).
--
-- Spec: "HighMast outreach upgrade: spec and build plan", item 1, approved by
-- Alfred on 28 Dec 2026. Migrations run in PR merge order: 20261376090000
-- (copy guard) came first; 20261376090200 (queue outreach from deals) is next.
--
-- Adds two plain text columns to public.ctrm_deals, edited on the deal form
-- (Notes tab, "Outreach" box):
--   outreach_trigger  why now: the event or reason to write to this company
--                     (for example a new trading desk or a job advert). PR 3
--                     copies it into outreach_messages.signal_used.
--   outreach_notes    what the person writing the email should know.
--
-- Relationship facts only, never trade data (Wave 5 rule). The columns are
-- covered by the existing ctrm_deals policies (rr_can_read_account /
-- rr_can_write_account, tenant isolation, soft delete); no policy, grant or
-- function changes. Existing rows get '' and nothing else changes.
-- Safe to re-run.

do $$
begin
  if to_regclass('public.ctrm_deals') is null then
    raise exception 'public.ctrm_deals is missing: run the CTRM pipeline migration (20261026090000) first';
  end if;
end $$;

alter table public.ctrm_deals
  add column if not exists outreach_trigger text not null default ''
    constraint ctrm_deals_outreach_trigger_len check (char_length(outreach_trigger) <= 1000),
  add column if not exists outreach_notes text not null default ''
    constraint ctrm_deals_outreach_notes_len check (char_length(outreach_notes) <= 4000);

comment on column public.ctrm_deals.outreach_trigger is
  'Why write to this company now (relationship fact, never trade data). Copied into outreach_messages.signal_used when outreach is queued from the deal. Max 1000 characters.';
comment on column public.ctrm_deals.outreach_notes is
  'Notes for whoever writes the outreach email (relationship facts, never trade data). Max 4000 characters.';

notify pgrst, 'reload schema';
