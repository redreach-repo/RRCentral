-- Phase 4D: Telegram bot. Sealed tokens never readable, pairing codes hashed and
-- short-lived, links readable by the owner and admins only, tasks are personal,
-- tenants isolated.
begin;
\ir _fixtures.sql

insert into public.tenant_telegram_bots (tenant_id, bot_username, bot_token, webhook_secret_token, token_last4)
values ('a0000000-0000-4000-8000-000000000001', 'HighMastTestBot', 'hmgcm:v1:a:b', 'hmgcm:v1:c:d', 'x9y8');
select pg_temp.expect(pg_temp.fails($q$insert into public.tenant_telegram_bots (tenant_id, bot_token, webhook_secret_token) values ('b0000000-0000-4000-8000-000000000001', '123456789:AAplaintoken', 'x')$q$),
  'a plain (unsealed) bot token is refused by the table itself');

select pg_temp.login('staff');
create temp table pc as select * from public.rr_telegram_pair_code();
select pg_temp.expect((select code ~ '^[0-9]{6}$' from pc), 'pairing code is 6 digits');
select pg_temp.expect((select bot_username from pc) = 'HighMastTestBot', 'pairing tells the bot username');
select pg_temp.expect((select expires_at <= now() + interval '10 minutes' and expires_at > now() from pc), 'pairing code lasts 10 minutes');
select pg_temp.expect(pg_temp.fails($q$select * from public.rr_telegram_pair_code()$q$), 'one new code a minute at most');
select pg_temp.expect(pg_temp.fails($q$select * from public.telegram_pair_codes$q$), 'staff cannot read pairing codes');
reset role;
select pg_temp.expect((select count(*) from public.telegram_pair_codes where code_hash = encode(sha256(convert_to('a0000000-0000-4000-8000-000000000001:' || (select code from pc), 'UTF8')), 'hex')) = 1,
  'only the hash of the code is stored');
select pg_temp.expect((select count(*) from public.telegram_pair_codes where code_hash = (select code from pc)) = 0, 'the plain code is not stored');

-- The webhook (service role) links staff after /start <code>.
insert into public.telegram_user_links (tenant_id, user_id, auth_user_id, telegram_user_id, telegram_chat_id)
select 'a0000000-0000-4000-8000-000000000001', u.id, '00000000-0000-0000-0000-0000000001a4', 555001, 555001 from public.app_users u where u.email = 'mt-staff@redreach.ae';
insert into public.telegram_action_log (tenant_id, user_id, telegram_user_id, action, target_kind, target_id)
select 'a0000000-0000-4000-8000-000000000001', u.id, 555001, 'approve', 'leave', 'x' from public.app_users u where u.email = 'mt-manager@redreach.ae';

select pg_temp.login('admin');
select pg_temp.expect((select token_last4 from public.tenant_telegram_bots) = 'x9y8', 'admin sees masked bot metadata');
select pg_temp.expect(pg_temp.fails($q$select bot_token from public.tenant_telegram_bots$q$), 'admin cannot read the sealed bot token');
select pg_temp.expect(pg_temp.fails($q$select webhook_secret_token from public.tenant_telegram_bots$q$), 'admin cannot read the sealed webhook secret');
select pg_temp.expect((select count(*) from public.telegram_user_links) = 1, 'admin sees the links');
select pg_temp.expect((select count(*) from public.telegram_action_log) = 1, 'admin reads the audit log');
reset role;

select pg_temp.login('manager');
select pg_temp.expect((select count(*) from public.telegram_user_links) = 0, 'a manager does not see other people''s links');
select pg_temp.expect((select count(*) from public.telegram_action_log) = 1, 'the approver reads their own audit rows');
select pg_temp.expect(pg_temp.fails($q$insert into public.telegram_user_links (tenant_id, user_id, auth_user_id, telegram_user_id, telegram_chat_id) values (public.rr_my_tenant_id(), public.rr_current_user_id(), '00000000-0000-0000-0000-0000000001a2', 1, 1)$q$),
  'nobody links an account without pairing (no insert from the app)');
insert into public.hm_tasks (title, source) values ('Call ACME back', 'telegram');
select pg_temp.expect((select count(*) from public.hm_tasks) = 1, 'a person adds their own task');
reset role;

select pg_temp.login('staff');
select pg_temp.expect((select count(*) from public.telegram_user_links) = 1, 'staff see their own link');
select pg_temp.expect((select count(*) from public.hm_tasks) = 0, 'tasks are personal');
select pg_temp.expect(pg_temp.fails($q$insert into public.hm_tasks (title, user_id) values ('x', (select id from public.app_users where email = 'mt-manager@redreach.ae'))$q$),
  'nobody adds tasks for someone else');
delete from public.telegram_user_links;
select pg_temp.expect((select count(*) from public.telegram_user_links) = 0, 'staff can unlink themselves');
reset role;

select pg_temp.login('b_admin');
select pg_temp.expect((select count(*) from public.tenant_telegram_bots) = 0, 'tenant B sees no tenant A bot');
select pg_temp.expect((select count(*) from public.telegram_action_log) = 0, 'tenant B sees no tenant A audit rows');
reset role;
rollback;
