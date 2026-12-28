-- Signed-out visitors can no longer insert website enquiries directly (2026-12-28).
--
-- Run AFTER the lead-intake function from the same PR is deployed and the
-- contact form build without the direct-insert fallback is live.
--
-- Verified before this change:
--   * The contact form (app/src/site/components/ContactForm.tsx) posts only to
--     lead-intake; its direct anon insert fallback is removed. No other public
--     code inserts into website_inquiries: the staff CSV import and New leads
--     card run signed in, lead-intake and teetribe-order-sync use service_role.
--   * Live, read-only (2026-12-28): every stored enquiry has ip_hash set, so
--     each came through lead-intake; none came through the anon insert.
--
-- Changes: revoke INSERT on website_inquiries from anon, take anon off the
-- "Public submit inquiry" policy (signed-in users keep it exactly as it
-- was), and drop rr_website_inquiry_rate_limit, the global anon trigger that
-- let one caller block the form for everyone (it only ever acted on anon,
-- which can no longer insert). The per-sender limit and global breaker live
-- in lead-intake, on the atomic rr_rate_limit_hit buckets keyed by the
-- hashed sender IP. With no visitor path left, tenant_id defaults to
-- rr_default_tenant_id() like every other table (20261375090000): server jobs
-- still get Red Reach, a signed-in member gets their own company. Staff policies, tenant isolation and service_role are unchanged.
-- The PR #790 guard (rr_aa_website_inquiry_anon_guard) stays in place, as
-- defence in depth should anon INSERT ever be granted again.
-- Safe to re-run.

revoke insert on public.website_inquiries from anon;

do $$
begin
  if exists (select 1 from pg_policies
             where schemaname = 'public' and tablename = 'website_inquiries'
               and policyname = 'Public submit inquiry') then
    alter policy "Public submit inquiry" on public.website_inquiries to authenticated;
  end if;
end $$;

alter table public.website_inquiries alter column tenant_id set default public.rr_default_tenant_id();

drop trigger if exists rr_website_inquiry_rate_limit on public.website_inquiries;
drop function if exists public.rr_website_inquiry_rate_limit();

notify pgrst, 'reload schema';
