-- Phase 4C: WhatsApp Cloud API. Sealed secrets never readable, admins see
-- metadata only, staff log wa.me touchpoints only, messages land on the client
-- timeline, viewers and other tenants see nothing.
begin;
\ir _fixtures.sql

insert into public.accounts (id, type, name, tenant_id)
values ('f4c00000-0000-4000-8000-0000000000a1', 'ai_crm_client', 'WA Client', 'a0000000-0000-4000-8000-000000000001')
on conflict (id) do nothing;
insert into public.clients (id, company_name, account_id, tenant_id)
values ('f4c00000-0000-4000-8000-0000000000c1', 'WA Client LLC', 'f4c00000-0000-4000-8000-0000000000a1', 'a0000000-0000-4000-8000-000000000001')
on conflict (id) do nothing;

insert into public.tenant_whatsapp_configs (tenant_id, phone_number_id, access_token, app_secret, webhook_verify_token, token_last4)
values ('a0000000-0000-4000-8000-000000000001', '1234567890', 'hmgcm:v1:a:b', 'hmgcm:v1:c:d', 'hmgcm:v1:e:f', 'zz99');

select pg_temp.expect(pg_temp.fails($q$insert into public.tenant_whatsapp_configs (tenant_id, phone_number_id, access_token, app_secret, webhook_verify_token) values ('b0000000-0000-4000-8000-000000000001', '999999', 'EAAG-plain', 'x', 'y')$q$),
  'plain (unsealed) tokens are refused by the table itself');

-- Webhook (service role) stores an inbound message: it lands on the timeline.
insert into public.whatsapp_messages (tenant_id, account_id, client_id, contact_phone, direction, wa_message_id, body_text, status)
values ('a0000000-0000-4000-8000-000000000001', (select id from public.tenant_whatsapp_configs where phone_number_id = '1234567890'),
  'f4c00000-0000-4000-8000-0000000000c1', '971501234567', 'inbound', 'wamid.IN1', 'Any update on the quote?', 'delivered');
select pg_temp.expect((select count(*) from public.account_activities where account_id = 'f4c00000-0000-4000-8000-0000000000a1' and body like 'WhatsApp from client: Any update%') = 1,
  'inbound message is on the client timeline');
select pg_temp.expect(pg_temp.fails($q$insert into public.whatsapp_messages (tenant_id, contact_phone, direction, wa_message_id) values ('a0000000-0000-4000-8000-000000000001', '971501234567', 'inbound', 'wamid.IN1')$q$),
  'the same Meta message id is stored once per tenant');

select pg_temp.login('admin');
select pg_temp.expect((select token_last4 from public.tenant_whatsapp_configs) = 'zz99', 'admin sees masked metadata');
select pg_temp.expect(pg_temp.fails($q$select access_token from public.tenant_whatsapp_configs$q$), 'admin cannot read the sealed access token');
select pg_temp.expect(pg_temp.fails($q$select app_secret from public.tenant_whatsapp_configs$q$), 'admin cannot read the sealed app secret');
select pg_temp.expect(pg_temp.fails($q$update public.tenant_whatsapp_configs set is_active = false$q$), 'config changes only through the Edge Function');
reset role;

select pg_temp.login('sales');
-- Multi number (20261370090000): staff see the company numbers they may use, metadata only.
select pg_temp.expect((select count(*) from public.tenant_whatsapp_configs) = 1, 'sales see the shared company number (metadata only)');
select pg_temp.expect(pg_temp.fails($q$select access_token from public.tenant_whatsapp_configs$q$), 'sales cannot read the sealed access token');
select pg_temp.expect((select count(*) from public.whatsapp_messages) = 1, 'sales read conversations');
insert into public.whatsapp_messages (client_id, contact_phone, direction, channel, status, body_text, doc_type, doc_ref, user_id)
values ('f4c00000-0000-4000-8000-0000000000c1', '971501234567', 'outbound', 'wa_me', 'sent', 'Your quote Q-1 is ready', 'quotation', 'Q-1', public.rr_current_user_id());
select pg_temp.expect((select count(*) from public.account_activities where account_id = 'f4c00000-0000-4000-8000-0000000000a1' and body like 'WhatsApp opened to client (quotation Q-1)%') = 1,
  'a wa.me touchpoint is on the client timeline');
select pg_temp.expect(pg_temp.fails($q$insert into public.whatsapp_messages (contact_phone, direction, channel, status, user_id) values ('971501234567', 'outbound', 'cloud_api', 'sent', public.rr_current_user_id())$q$),
  'people cannot fake a Cloud API send');
select pg_temp.expect(pg_temp.fails($q$insert into public.whatsapp_messages (contact_phone, direction, channel, status, user_id) values ('971501234567', 'inbound', 'wa_me', 'sent', public.rr_current_user_id())$q$),
  'people cannot fake an inbound message');
select pg_temp.expect(pg_temp.fails($q$update public.whatsapp_messages set status = 'read'$q$), 'people cannot change status ticks');
select pg_temp.expect(pg_temp.fails($q$delete from public.whatsapp_messages$q$), 'people cannot delete messages');
reset role;

select pg_temp.login('viewer');
select pg_temp.expect((select count(*) from public.tenant_whatsapp_configs) = 0, 'viewers do not see WhatsApp numbers');
select pg_temp.expect((select count(*) from public.whatsapp_messages) = 0, 'viewers do not read conversations');
reset role;

select pg_temp.login('b_admin');
select pg_temp.expect((select count(*) from public.tenant_whatsapp_configs) = 0, 'tenant B sees no tenant A config');
select pg_temp.expect((select count(*) from public.whatsapp_messages) = 0, 'tenant B sees no tenant A messages');
reset role;
rollback;
