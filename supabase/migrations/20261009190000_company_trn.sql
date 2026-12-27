-- Company TRN from FTA VAT Registration Certificate (Red Reach Middle East FZE).
-- Tax Registration Number: 104605407600003
-- Red Reach (platform tenant) only. Written without ON CONFLICT so it still runs
-- once app_settings is unique per (tenant_id, key) (20261375090000), and never
-- touches another workspace's TRN.
do $$
declare
  scoped boolean := exists (select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'app_settings' and column_name = 'tenant_id');
  rr text := 'a0000000-0000-4000-8000-000000000001';
begin
  if scoped then
    execute format($q$update public.app_settings set value = '104605407600003'
      where key = 'trn' and btrim(coalesce(value, '')) = '' and tenant_id = %L::uuid$q$, rr);
    execute format($q$insert into public.app_settings (tenant_id, key, value)
      select %L::uuid, 'trn', '104605407600003'
      where not exists (select 1 from public.app_settings where key = 'trn' and tenant_id = %L::uuid)$q$, rr, rr);
  else
    update public.app_settings set value = '104605407600003' where key = 'trn' and btrim(coalesce(value, '')) = '';
    insert into public.app_settings (key, value)
    select 'trn', '104605407600003' where not exists (select 1 from public.app_settings where key = 'trn');
  end if;
end $$;

notify pgrst, 'reload schema';
