-- Website enquiries from signed-out visitors always belong to Red Reach.
--
-- Found 2026-12-28 (live read-only check): anon may INSERT into
-- website_inquiries; the "Public submit inquiry" policy pins the form fields
-- but not tenant_id, and the restrictive "Tenant isolation" policy covers
-- authenticated only. A crafted anon insert could store an enquiry under
-- another company's tenant_id (or NULL), and rr_client_link_stamp would then
-- match it against that company's clients.
--
-- Fix: a BEFORE INSERT guard that, for the anon API role only, refuses
--   * a tenant_id other than Red Reach's (a0000000-0000-4000-8000-000000000001),
--     including an explicit NULL. A form that leaves tenant_id out gets the
--     column default, which for this table is that same id;
--   * a client_id. The website form never sends one; rr_client_link_stamp
--     still fills it in by matching the company name or email.
-- The trigger is named so it fires before rr_client_link_stamp and
-- rr_website_inquiry_rate_limit (same-event triggers fire in name order),
-- so a forged row is refused before any client lookup runs. That also stops
-- the stamp trigger's two different errors acting as a "does this client id
-- exist in another company" probe.
--
-- Signed-in users, service_role (lead-intake, teetribe-order-sync) and SQL run
-- by the owner are not affected. No policy, grant or existing row changes.
-- Safe to re-run.

create or replace function public.rr_website_inquiry_anon_guard()
returns trigger
language plpgsql
-- Runs as the caller (security invoker) so current_user is the API role.
set search_path = public
as $$
begin
  if current_user = 'anon' then
    if new.tenant_id is distinct from 'a0000000-0000-4000-8000-000000000001'::uuid then
      raise exception 'Website enquiries cannot choose a company' using errcode = '42501';
    end if;
    if new.client_id is not null then
      raise exception 'Website enquiries cannot choose a client' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.rr_website_inquiry_anon_guard() from public, anon, authenticated;

drop trigger if exists rr_aa_website_inquiry_anon_guard on public.website_inquiries;
create trigger rr_aa_website_inquiry_anon_guard
  before insert on public.website_inquiries
  for each row execute function public.rr_website_inquiry_anon_guard();

notify pgrst, 'reload schema';
