-- Phase 1B part 1: two step roles, signed-in devices, instant offboarding.
begin;
\ir _fixtures.sql

delete from public.tenant_security_settings;

-- Two step roles: default admin, manager (Finance), sales.
select pg_temp.login('staff');
select pg_temp.expect(public.rr_two_step_roles() = array['admin', 'manager', 'sales'], 'default two step roles are admin, manager, sales');
select pg_temp.expect(pg_temp.fails($q$select public.rr_two_step_roles_update(array['admin'])$q$), 'staff cannot change two step roles');
select pg_temp.login_aal1('admin');
select pg_temp.expect(pg_temp.fails($q$select public.rr_two_step_roles_update(array['admin'])$q$), 'admin without two step cannot change them');
select pg_temp.login('admin');
select pg_temp.expect(pg_temp.fails($q$select public.rr_two_step_roles_update(array['admin', 'owner'])$q$), 'unknown role refused');
select pg_temp.expect(public.rr_two_step_roles_update(array['staff', 'admin', 'manager', 'sales', 'staff']) = array['admin', 'manager', 'sales', 'staff'],
  'admin adds staff (deduplicated)');
select pg_temp.login_aal1('staff');
select pg_temp.expect(not public.rr_aal2_ok(), 'staff now need two step for sensitive data');
select pg_temp.login('admin');
select public.rr_two_step_roles_update(array['admin', 'manager', 'sales']);
select pg_temp.login_aal1('staff');
select pg_temp.expect(public.rr_aal2_ok(), 'staff back to no two step');
select pg_temp.login_aal1('manager');
select pg_temp.expect(not public.rr_aal2_ok(), 'manager (Finance) still needs two step');
reset role;
select pg_temp.expect(exists (select 1 from public.audit_log where table_name = 'tenant_security_settings' and 'two_step_roles' = any (changed_fields)),
  'two step role change is in the audit log');
select pg_temp.login('b_admin');
select pg_temp.expect(public.rr_two_step_roles() = array['admin', 'manager', 'sales'], 'other company keeps its own default');

-- Signed-in devices.
reset role;
insert into auth.sessions (id, user_id, user_agent, ip, aal) values
  ('5e550000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-0000000001a4', 'Phone Safari', '10.0.0.1', 'aal1'),
  ('5e550000-0000-4000-8000-000000000002', '00000000-0000-0000-0000-0000000001a4', 'Laptop Chrome', '10.0.0.2', 'aal1'),
  ('5e550000-0000-4000-8000-000000000003', '00000000-0000-0000-0000-0000000001a1', 'Admin Mac', '10.0.0.3', 'aal2'),
  ('5e550000-0000-4000-8000-000000000004', '00000000-0000-0000-0000-0000000001a3', 'Sales phone', '10.0.0.4', 'aal2');
select pg_temp.login('staff');
select set_config('request.jwt.claim.session_id', '5e550000-0000-4000-8000-000000000001', true);
select pg_temp.expect((select count(*) from public.rr_my_sessions()) = 2, 'I see only my own two sessions');
select pg_temp.expect((select is_current from public.rr_my_sessions() where id = '5e550000-0000-4000-8000-000000000001'), 'this device is marked current');
select pg_temp.expect(public.rr_revoke_my_session('5e550000-0000-4000-8000-000000000003') = 0, 'cannot revoke someone else''s session');
select pg_temp.expect(public.rr_revoke_my_session('5e550000-0000-4000-8000-000000000002') = 1, 'revoke my other device');
select pg_temp.expect(pg_temp.fails($q$select public.rr_auth_revoke_sessions('00000000-0000-0000-0000-0000000001a1'::uuid)$q$), 'members cannot call the internal revoke');
select public.rr_security_event('signed_out_other_devices');
select pg_temp.expect(pg_temp.fails($q$select public.rr_security_event('anything')$q$), 'unknown security event refused');
reset role;
select pg_temp.expect(not exists (select 1 from auth.sessions where id = '5e550000-0000-4000-8000-000000000002'), 'revoked session is gone');
select pg_temp.expect(exists (select 1 from auth.sessions where id = '5e550000-0000-4000-8000-000000000003'), 'admin session untouched');
select pg_temp.expect((select count(*) from public.audit_log where operation = 'SECURITY' and changed_fields && array['session_revoked', 'signed_out_other_devices']) = 2,
  'session revoke and sign out of other devices are audited');

-- Instant offboarding.
do $$
begin
  if to_regclass('public.whatsapp_account_members') is not null then
    insert into public.tenant_whatsapp_configs (id, tenant_id, phone_number_id, access_token, app_secret, webhook_verify_token)
    values ('aa000000-0000-4000-8000-0000000000f1', 'a0000000-0000-4000-8000-000000000001', '1234567890', 'hmgcm:v1:x', 'hmgcm:v1:y', 'hmgcm:v1:z')
    on conflict do nothing;
    insert into public.whatsapp_account_members (account_id, tenant_id, user_id, can_send)
    select 'aa000000-0000-4000-8000-0000000000f1', 'a0000000-0000-4000-8000-000000000001', id, true from public.app_users where email = 'mt-sales@redreach.ae';
  end if;
end $$;
insert into public.telegram_user_links (tenant_id, user_id, auth_user_id, telegram_user_id, telegram_chat_id)
select 'a0000000-0000-4000-8000-000000000001', id, '00000000-0000-0000-0000-0000000001a3', 777001, 777001 from public.app_users where email = 'mt-sales@redreach.ae';

select pg_temp.login('manager');
select pg_temp.expect(pg_temp.fails(format($q$select public.rr_offboard_member(%L, 'left')$q$,
  (select id from public.app_users where email = 'mt-sales@redreach.ae'))), 'manager cannot offboard');
select pg_temp.login_aal1('admin');
select pg_temp.expect(pg_temp.fails(format($q$select public.rr_offboard_member(%L, 'left')$q$,
  (select id from public.app_users where email = 'mt-sales@redreach.ae'))), 'admin without two step cannot offboard');
select pg_temp.login('b_admin');
select pg_temp.expect(pg_temp.fails(format($q$select public.rr_offboard_member(%L, 'left')$q$,
  (select id from public.app_users where email = 'mt-sales@redreach.ae'))), 'another company''s admin cannot offboard our member');
select pg_temp.login('admin');
select pg_temp.expect(pg_temp.fails(format($q$select public.rr_offboard_member(%L, 'me')$q$,
  (select id from public.app_users where email = 'mt-admin@redreach.ae'))), 'admin cannot offboard themselves');
select pg_temp.expect(pg_temp.fails(format($q$select public.rr_offboard_member(%L, '')$q$,
  (select id from public.app_users where email = 'mt-sales@redreach.ae'))), 'a reason is needed');
create temp table off_result on commit drop as
  select public.rr_offboard_member((select id from public.app_users where email = 'mt-sales@redreach.ae'), 'Left the company') as r;
grant select on off_result to authenticated;
select pg_temp.expect((select (r->>'sessions_revoked')::int = 1 and (r->>'telegram_unlinked')::int = 1 from off_result), 'sessions revoked and Telegram unlinked');

reset role;
select pg_temp.expect((select not active and offboarded_at is not null and offboard_reason = 'Left the company' from public.app_users where email = 'mt-sales@redreach.ae'),
  'member is turned off with the reason');
select pg_temp.expect(not exists (select 1 from auth.sessions where user_id = '00000000-0000-0000-0000-0000000001a3'), 'no sessions left for the member');
select pg_temp.expect(not exists (select 1 from public.telegram_user_links where telegram_user_id = 777001), 'Telegram link removed');
select pg_temp.expect(not exists (select 1 from public.whatsapp_account_members m join public.app_users u on u.id = m.user_id
  where u.email = 'mt-sales@redreach.ae' and m.can_send), 'no WhatsApp send rights left');
select pg_temp.expect(exists (select 1 from public.audit_log where operation = 'OFFBOARD' and new_data->>'email' = 'mt-sales@redreach.ae'),
  'offboarding is one OFFBOARD audit row');
select pg_temp.login('sales');
select pg_temp.expect(public.rr_current_role() is null, 'offboarded member has no role at once');
select pg_temp.expect(not exists (select 1 from public.quotations), 'offboarded member reads nothing');

select pg_temp.login('admin');
select public.rr_restore_member((select id from public.app_users where email = 'mt-sales@redreach.ae'));
reset role;
select pg_temp.expect((select active and offboarded_at is null from public.app_users where email = 'mt-sales@redreach.ae'), 'admin can restore a member');

-- With a hand over: the leaver steps run too.
select pg_temp.login('admin');
create temp table off2 on commit drop as
  select public.rr_offboard_member((select id from public.app_users where email = 'mt-viewer@redreach.ae'), 'Contract ended',
    (select id from public.app_users where email = 'mt-manager@redreach.ae')) as r;
select pg_temp.expect((select r->'handover'->>'handed_to' = 'MT Manager' from off2), 'hand over to a colleague is included');
reset role;
select pg_temp.expect((select not active from public.app_users where email = 'mt-viewer@redreach.ae'), 'viewer is off after hand over');

rollback;
