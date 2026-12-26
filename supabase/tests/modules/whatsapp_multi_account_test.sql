-- WhatsApp multi number (20261370090000): several numbers per tenant, company or
-- personal, per number visibility, members on company numbers, sealed columns
-- never readable, one number never in two workspaces, backfill of old rows.
begin;
\ir _fixtures.sql

-- ---------------------------------------------------------------- backfill of an old single number
-- An old style row (only the Phase 4C columns) and an old Cloud API message with no account.
insert into public.tenant_whatsapp_configs (id, tenant_id, phone_number_id, access_token, app_secret, webhook_verify_token, token_last4)
values ('f4d00000-0000-4000-8000-0000000000a1', 'a0000000-0000-4000-8000-000000000001', '5550001', 'hmgcm:v1:a:b', 'hmgcm:v1:c:d', 'hmgcm:v1:e:f', 'aa11');
insert into public.whatsapp_messages (tenant_id, contact_phone, direction, wa_message_id, body_text, status)
values ('a0000000-0000-4000-8000-000000000001', '971500000001', 'inbound', 'wamid.OLD1', 'Old message', 'delivered');
insert into public.whatsapp_messages (tenant_id, contact_phone, direction, channel, body_text, status)
values ('a0000000-0000-4000-8000-000000000001', '971500000001', 'outbound', 'wa_me', 'Opened wa.me', 'sent');

-- Run the migration again inside this transaction: it must be safe and fill the gaps.
\ir ../../migrations/20261370090000_whatsapp_multi_account.sql
set client_min_messages = notice;

select pg_temp.expect((select scope = 'company' and connection_method = 'manual' and onboarding_type = 'cloud_api' and status = 'connected'
  from public.tenant_whatsapp_configs where id = 'f4d00000-0000-4000-8000-0000000000a1'), 'backfill: an old single row is a manual company number, connected');
select pg_temp.expect((select account_id from public.whatsapp_messages where wa_message_id = 'wamid.OLD1') = 'f4d00000-0000-4000-8000-0000000000a1',
  'backfill: old Cloud API messages belong to the old number');
select pg_temp.expect((select account_id is null and source = 'wa_me' from public.whatsapp_messages where body_text = 'Opened wa.me'),
  'backfill: wa.me rows keep no number and are source wa_me');

-- ---------------------------------------------------------------- tenant A: two company numbers and one personal number
-- Company number 2 is assigned to the manager only.
insert into public.tenant_whatsapp_configs (id, tenant_id, phone_number_id, access_token, token_last4, connection_method, scope, label, waba_id)
values ('f4d00000-0000-4000-8000-0000000000a2', 'a0000000-0000-4000-8000-000000000001', '5550002', 'hmgcm:v1:g:h', 'bb22', 'embedded_signup', 'company', 'Support line', '7770001');
insert into public.whatsapp_account_members (account_id, tenant_id, user_id, can_send)
select 'f4d00000-0000-4000-8000-0000000000a2', 'b0000000-0000-4000-8000-000000000001', id, true from public.app_users where email = 'mt-manager@redreach.ae';
select pg_temp.expect((select tenant_id from public.whatsapp_account_members where account_id = 'f4d00000-0000-4000-8000-0000000000a2') = 'a0000000-0000-4000-8000-000000000001',
  'a member row always takes the number''s tenant, never the one sent');
select pg_temp.expect(pg_temp.fails($q$insert into public.whatsapp_account_members (account_id, tenant_id, user_id)
  select 'f4d00000-0000-4000-8000-0000000000a2', 'a0000000-0000-4000-8000-000000000001', id from public.app_users where email = 'mt-admin@demo-b.test'$q$),
  'a person from another workspace cannot be a member');

-- Personal number of the Sales person (owner only by default).
insert into public.tenant_whatsapp_configs (id, tenant_id, phone_number_id, access_token, token_last4, connection_method, onboarding_type, is_on_biz_app, scope, owner_user_id, registration_pin)
select 'f4d00000-0000-4000-8000-0000000000a3', 'a0000000-0000-4000-8000-000000000001', '5550003', 'hmgcm:v1:i:j', 'cc33', 'embedded_signup', 'coexistence', true, 'user', id, 'hmgcm:v1:p:q'
  from public.app_users where email = 'mt-sales@redreach.ae';

select pg_temp.expect(pg_temp.fails($q$insert into public.tenant_whatsapp_configs (tenant_id, phone_number_id, access_token, scope) values ('a0000000-0000-4000-8000-000000000001', '5550009', 'hmgcm:v1:x:y', 'user')$q$),
  'a personal number needs an owner');
select pg_temp.expect(pg_temp.fails($q$insert into public.tenant_whatsapp_configs (tenant_id, phone_number_id, access_token, connection_method) values ('a0000000-0000-4000-8000-000000000001', '5550010', 'hmgcm:v1:x:y', 'manual')$q$),
  'an active manual number needs its own app secret and verify token');
select pg_temp.expect(pg_temp.fails($q$insert into public.tenant_whatsapp_configs (tenant_id, phone_number_id, access_token, connection_method, registration_pin) values ('a0000000-0000-4000-8000-000000000001', '5550011', 'hmgcm:v1:x:y', 'embedded_signup', '123456')$q$),
  'a plain registration PIN is refused');

-- ---------------------------------------------------------------- tenant B: one number
insert into public.tenant_whatsapp_configs (id, tenant_id, phone_number_id, access_token, token_last4, connection_method)
values ('f4d00000-0000-4000-8000-0000000000b1', 'b0000000-0000-4000-8000-000000000001', '5550004', 'hmgcm:v1:k:l', 'dd44', 'embedded_signup');
select pg_temp.expect(pg_temp.fails($q$insert into public.tenant_whatsapp_configs (tenant_id, phone_number_id, access_token, connection_method) values ('b0000000-0000-4000-8000-000000000001', '5550002', 'hmgcm:v1:m:n', 'embedded_signup')$q$),
  'the same phone number ID cannot be connected to two workspaces');

-- Messages on each number (written by the webhook, service role).
insert into public.whatsapp_messages (tenant_id, account_id, contact_phone, direction, wa_message_id, body_text, status) values
  ('a0000000-0000-4000-8000-000000000001', 'f4d00000-0000-4000-8000-0000000000a2', '971500000002', 'inbound', 'wamid.C2', 'Company two', 'delivered'),
  ('a0000000-0000-4000-8000-000000000001', 'f4d00000-0000-4000-8000-0000000000a3', '971500000003', 'inbound', 'wamid.U3', 'Personal chat', 'delivered'),
  ('b0000000-0000-4000-8000-000000000001', 'f4d00000-0000-4000-8000-0000000000b1', '971500000004', 'inbound', 'wamid.B4', 'Tenant B chat', 'delivered');
-- A BSUID only contact (no phone) is allowed; no phone and no BSUID is not.
insert into public.whatsapp_messages (tenant_id, account_id, contact_phone, contact_user_id, direction, wa_message_id, body_text, status, source)
values ('a0000000-0000-4000-8000-000000000001', 'f4d00000-0000-4000-8000-0000000000a3', '', 'AE.123456789', 'outbound', 'wamid.E1', 'From the phone', 'sent', 'business_app');
select pg_temp.expect(pg_temp.fails($q$insert into public.whatsapp_messages (tenant_id, contact_phone, direction) values ('a0000000-0000-4000-8000-000000000001', '', 'inbound')$q$),
  'a message needs a phone number or a WhatsApp user ID');

-- Duplicate Meta ids: refused by the index, and ignored by an upsert.
select pg_temp.expect(pg_temp.fails($q$insert into public.whatsapp_messages (tenant_id, account_id, contact_phone, direction, wa_message_id) values ('a0000000-0000-4000-8000-000000000001', 'f4d00000-0000-4000-8000-0000000000a2', '971500000002', 'inbound', 'wamid.C2')$q$),
  'a duplicate (tenant, Meta message id) is refused');
insert into public.whatsapp_messages (tenant_id, account_id, contact_phone, direction, wa_message_id, body_text, source, is_history)
values ('a0000000-0000-4000-8000-000000000001', 'f4d00000-0000-4000-8000-0000000000a2', '971500000002', 'inbound', 'wamid.C2', 'History copy', 'history', true)
on conflict (tenant_id, wa_message_id) do nothing;
select pg_temp.expect((select count(*) from public.whatsapp_messages where wa_message_id = 'wamid.C2') = 1, 'an upsert of a duplicate is ignored');

-- History rows never land on the client timeline.
insert into public.accounts (id, type, name, tenant_id)
values ('f4d00000-0000-4000-8000-0000000000e1', 'ai_crm_client', 'Hist Client', 'a0000000-0000-4000-8000-000000000001') on conflict (id) do nothing;
insert into public.clients (id, company_name, account_id, tenant_id)
values ('f4d00000-0000-4000-8000-0000000000e2', 'Hist Client LLC', 'f4d00000-0000-4000-8000-0000000000e1', 'a0000000-0000-4000-8000-000000000001') on conflict (id) do nothing;
insert into public.whatsapp_messages (tenant_id, account_id, client_id, contact_phone, direction, wa_message_id, body_text, source, is_history, status)
values ('a0000000-0000-4000-8000-000000000001', 'f4d00000-0000-4000-8000-0000000000a2', 'f4d00000-0000-4000-8000-0000000000e2', '971500000005', 'inbound', 'wamid.H1', 'Old history', 'history', true, 'read');
select pg_temp.expect((select count(*) from public.account_activities where account_id = 'f4d00000-0000-4000-8000-0000000000e1') = 0, 'history imports do not flood the timeline');

-- Phone app contacts through the webhook helper.
select public.rr_wa_apply_contacts('f4d00000-0000-4000-8000-0000000000a3',
  '[{"phone_number":"+971 50 000 0003","full_name":"Sara K","first_name":"Sara"},{"user_id":"AE.99","username":"omar"},{"full_name":"no id"}]'::jsonb);
select public.rr_wa_apply_contacts('f4d00000-0000-4000-8000-0000000000a3', '[{"phone_number":"971500000003","removed":true}]'::jsonb);
select pg_temp.expect((select count(*) from public.whatsapp_app_contacts where account_id = 'f4d00000-0000-4000-8000-0000000000a3') = 2, 'contacts sync stores contacts with a phone or BSUID only');
select pg_temp.expect((select removed and full_name = 'Sara K' from public.whatsapp_app_contacts where phone_number = '971500000003'), 'a removed contact is kept and marked removed');

-- Signup sessions are for Edge Functions only.
insert into public.whatsapp_signup_sessions (tenant_id, user_id, scope, nonce_hash)
select 'a0000000-0000-4000-8000-000000000001', id, 'company', repeat('a', 64) from public.app_users where email = 'mt-admin@redreach.ae';

-- ---------------------------------------------------------------- admin of tenant A
select pg_temp.login('admin');
select pg_temp.expect((select count(*) from public.tenant_whatsapp_configs) = 2, 'admin sees the company numbers, not an owner only personal number');
select pg_temp.expect((select count(*) from public.whatsapp_messages where account_id = 'f4d00000-0000-4000-8000-0000000000a3') = 0, 'admin does not read owner only personal chats');
select pg_temp.expect((select count(*) from public.whatsapp_messages where wa_message_id = 'wamid.C2') = 1, 'admin reads company chats, even with members assigned');
select pg_temp.expect(pg_temp.fails($q$select registration_pin from public.tenant_whatsapp_configs$q$), 'admin cannot read the registration PIN');
select pg_temp.expect(pg_temp.fails($q$select access_token from public.tenant_whatsapp_configs$q$), 'admin cannot read the access token');
select pg_temp.expect(pg_temp.fails($q$select webhook_verify_token from public.tenant_whatsapp_configs$q$), 'admin cannot read the verify token');
select pg_temp.expect(pg_temp.fails($q$select app_secret from public.tenant_whatsapp_configs$q$), 'admin cannot read the app secret');
select pg_temp.expect(pg_temp.fails($q$select * from public.whatsapp_signup_sessions$q$), 'nobody signed in reads signup sessions');
select pg_temp.expect(pg_temp.fails($q$insert into public.whatsapp_account_members (account_id, tenant_id, user_id) select 'f4d00000-0000-4000-8000-0000000000a1', 'a0000000-0000-4000-8000-000000000001', id from public.app_users limit 1$q$),
  'members are set through the Edge Function only');
select pg_temp.expect(pg_temp.fails($q$select public.rr_wa_apply_contacts('f4d00000-0000-4000-8000-0000000000a3', '[]'::jsonb)$q$), 'people cannot call the contacts sync helper');
select pg_temp.expect(public.rr_wa_can_use_account('f4d00000-0000-4000-8000-0000000000a2'), 'admin may send on a company number');
select pg_temp.expect(not public.rr_wa_can_use_account('f4d00000-0000-4000-8000-0000000000a3'), 'admin may not send on someone''s personal number');
reset role;

-- ---------------------------------------------------------------- the owner (Sales)
select pg_temp.login('sales');
select pg_temp.expect((select count(*) from public.tenant_whatsapp_configs where scope = 'user') = 1, 'the owner sees their own number');
select pg_temp.expect((select count(*) from public.whatsapp_messages where account_id = 'f4d00000-0000-4000-8000-0000000000a3') = 2, 'the owner reads their own chats');
select pg_temp.expect((select count(*) from public.whatsapp_messages where wa_message_id = 'wamid.C2') = 0, 'a non member does not read an assigned company number');
select pg_temp.expect((select count(*) from public.whatsapp_messages where wa_message_id = 'wamid.OLD1') = 1, 'staff read an open company number (no members)');
select pg_temp.expect((select count(*) from public.whatsapp_app_contacts) = 2, 'the owner reads their phone contacts');
select pg_temp.expect(public.rr_wa_can_use_account('f4d00000-0000-4000-8000-0000000000a3'), 'the owner may send on their number');
select pg_temp.expect(not public.rr_wa_can_use_account('f4d00000-0000-4000-8000-0000000000a2'), 'a non member may not send on an assigned company number');
select pg_temp.expect(pg_temp.fails($q$update public.tenant_whatsapp_configs set admin_visibility = 'admins_read'$q$), 'privacy changes only through the Edge Function');
reset role;

-- ---------------------------------------------------------------- another staff member (manager)
select pg_temp.login('manager');
select pg_temp.expect((select count(*) from public.whatsapp_messages where account_id = 'f4d00000-0000-4000-8000-0000000000a3') = 0, 'another staff member never reads an owner only personal number');
select pg_temp.expect((select count(*) from public.whatsapp_messages where wa_message_id = 'wamid.C2') = 1, 'a member reads the assigned company number');
select pg_temp.expect((select count(*) from public.whatsapp_app_contacts) = 0, 'another staff member does not see someone''s phone contacts');
select pg_temp.expect((select count(*) from public.whatsapp_account_members) = 1, 'a member sees their own member row');
reset role;

-- The owner lets admins read.
update public.tenant_whatsapp_configs set admin_visibility = 'admins_read' where id = 'f4d00000-0000-4000-8000-0000000000a3';
select pg_temp.login('admin');
select pg_temp.expect((select count(*) from public.whatsapp_messages where account_id = 'f4d00000-0000-4000-8000-0000000000a3') = 2, 'admins read personal chats once the owner allows it');
select pg_temp.expect(not public.rr_wa_can_use_account('f4d00000-0000-4000-8000-0000000000a3'), 'reading is not sending: admins still cannot send from a personal number');
reset role;
select pg_temp.login('manager');
select pg_temp.expect((select count(*) from public.whatsapp_messages where account_id = 'f4d00000-0000-4000-8000-0000000000a3') = 0, 'admins_read does not open personal chats to other staff');
reset role;

-- ---------------------------------------------------------------- viewer, other tenant
select pg_temp.login('viewer');
select pg_temp.expect((select count(*) from public.tenant_whatsapp_configs) = 0, 'viewers see no numbers');
select pg_temp.expect((select count(*) from public.whatsapp_messages) = 0, 'viewers read no chats');
select pg_temp.expect(not public.rr_wa_can_use_account('f4d00000-0000-4000-8000-0000000000a1'), 'viewers may not send');
reset role;

select pg_temp.login('b_admin');
select pg_temp.expect((select count(*) from public.tenant_whatsapp_configs) = 1, 'tenant B sees only its own number');
select pg_temp.expect((select count(*) from public.whatsapp_messages) = 1, 'tenant B reads only its own chats');
select pg_temp.expect((select count(*) from public.whatsapp_app_contacts) = 0, 'tenant B sees no tenant A contacts');
select pg_temp.expect((select count(*) from public.whatsapp_account_members) = 0, 'tenant B sees no tenant A members');
select pg_temp.expect(not public.rr_wa_can_read_account('f4d00000-0000-4000-8000-0000000000a1'), 'tenant B cannot read a tenant A number');
reset role;

-- Removing the owner removes the personal number; its chats stay, readable by admins only.
delete from public.app_users where email = 'mt-sales@redreach.ae';
select pg_temp.expect(not exists (select 1 from public.tenant_whatsapp_configs where id = 'f4d00000-0000-4000-8000-0000000000a3'), 'a personal number goes with its owner');
select pg_temp.expect((select count(*) from public.whatsapp_messages where wa_message_id in ('wamid.U3', 'wamid.E1') and account_id is null) = 2, 'its conversations are kept');
select pg_temp.login('manager');
select pg_temp.expect((select count(*) from public.whatsapp_messages where wa_message_id in ('wamid.U3', 'wamid.E1')) = 0, 'and other staff still cannot read them');
reset role;
rollback;
