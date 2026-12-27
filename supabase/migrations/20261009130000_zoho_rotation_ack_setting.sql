-- Reminder flag: admins confirm Zoho client secret + refresh token were rotated after RLS hardening.
insert into public.app_settings (key, value)
values ('zohoPostHardeningRotationAck', 'no')
on conflict do nothing; -- any key: app_settings is unique per (tenant_id, key) since 20261375090000

notify pgrst, 'reload schema';
