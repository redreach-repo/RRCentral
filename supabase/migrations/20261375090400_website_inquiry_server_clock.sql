-- Website enquiries get created_at from the server clock (2026-12-28).
--
-- Found 2026-12-28: rr_website_inquiry_rate_limit counted every company's
-- enquiries in the last minute for anon (limit 20), so one caller could
-- block the contact form for everyone, and it counted the caller-supplied
-- created_at, so backdated rows dodged it.
--
-- This migration stamps created_at with now() on every insert from anon,
-- service_role (lead-intake, teetribe-order-sync) and signed-in users who
-- are not staff. Staff keep their dates (the CSV import of old enquiries);
-- SQL run by the owner is not touched. A submitted timestamp is never kept,
-- so backdated rows cannot slip past any limit that counts by time.
--
-- The anon INSERT revoke, and dropping the old global anon trigger with it,
-- is the next migration (20261375090500), to run once the new lead-intake is
-- deployed. The PR #790 guard (rr_aa_website_inquiry_anon_guard) is not
-- touched. Safe to re-run.

------------------------------------------------------------
-- 1. Server clock for created_at
------------------------------------------------------------
create or replace function public.rr_website_inquiry_created_at()
returns trigger
language plpgsql
-- Runs as the caller (security invoker) so current_user is the API role.
set search_path = public
as $$
begin
  -- Separate branches: SQL does not promise to short-circuit OR, and anon
  -- may not execute rr_is_staff().
  if current_user in ('anon', 'service_role') then
    new.created_at := now();
  elsif current_user = 'authenticated' then
    if not coalesce(public.rr_is_staff(), false) then
      new.created_at := now();
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.rr_website_inquiry_created_at() from public, anon, authenticated;

-- Named to fire right after the anon guard and before rr_client_link_stamp
-- (same-event triggers fire in name order).
drop trigger if exists rr_ab_website_inquiry_created_at on public.website_inquiries;
create trigger rr_ab_website_inquiry_created_at
  before insert on public.website_inquiries
  for each row execute function public.rr_website_inquiry_created_at();

notify pgrst, 'reload schema';
