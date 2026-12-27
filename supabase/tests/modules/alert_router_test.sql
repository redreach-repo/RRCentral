-- Phase 1B part 3: alert router (choices, audience, no duplicates, worker claim).
begin;
\ir _fixtures.sql

reset role;
delete from public.alert_deliveries;
-- Only the test members are active, so counts are exact.
update public.app_users set active = false where email not like 'mt-%';
-- Manager wants quote approvals in the app and by email; admin keeps the default (in-app).
select pg_temp.login('manager');
insert into public.alert_preferences (user_id, quote_approved, client_message, invoice_overdue, whatsapp_phone)
values (public.rr_current_user_id(), array['in_app', 'email'], array['telegram'], array['in_app', 'whatsapp'], '+971500000001');
select pg_temp.expect(pg_temp.fails($q$update public.alert_preferences set quote_approved = array['pigeon']$q$), 'unknown channel refused');
select pg_temp.expect(pg_temp.fails(format($q$insert into public.alert_preferences (user_id) values (%L)$q$,
  (select id from public.app_users where email = 'mt-admin@redreach.ae'))), 'cannot save someone else''s choices');
select pg_temp.login('sales');
insert into public.alert_preferences (user_id, invoice_overdue, client_message) values (public.rr_current_user_id(), array['in_app'], array['in_app']);
select pg_temp.expect((select invoice_overdue = '{}' and client_message = '{}' from public.alert_preferences where user_id = public.rr_current_user_id()),
  'Sales cannot take overdue invoice or client message alerts');
select pg_temp.expect(pg_temp.fails($q$select public.rr_alert_emit('a0000000-0000-4000-8000-000000000001', 'quote_approved', 'x:1', 't', 'b', '/', null)$q$),
  'members cannot emit alerts directly');

-- A quote is approved: in-app for admin, in-app + email for manager, and Sales who made it.
reset role;
insert into public.quotations (id, client, reference_number, tenant_id, status, created_by) values
  ('9a100000-0000-4000-8000-000000000001', 'Alert Client', 'Q-AL-1', 'a0000000-0000-4000-8000-000000000001', 'Sent', 'mt-sales@redreach.ae'),
  ('9a100000-0000-4000-8000-0000000000b1', 'B Client', 'Q-AL-B', 'b0000000-0000-4000-8000-000000000001', 'Sent', '');
update public.quotations set status = 'Accepted' where id = '9a100000-0000-4000-8000-000000000001';
update public.quotations set status = 'Sent' where id = '9a100000-0000-4000-8000-000000000001';
update public.quotations set status = 'Accepted' where id = '9a100000-0000-4000-8000-000000000001';
select pg_temp.expect((select count(*) from public.alert_deliveries where event_key = 'quote:9a100000-0000-4000-8000-000000000001:accepted') = 4,
  'approved twice still queues each person and channel once (admin, manager x2, sales)');
select pg_temp.expect(not exists (select 1 from public.alert_deliveries d join public.app_users u on u.id = d.user_id
  where d.event_type = 'quote_approved' and u.role in ('staff', 'viewer')), 'staff and viewers get no alerts');
update public.quotations set status = 'Accepted' where id = '9a100000-0000-4000-8000-0000000000b1';
select pg_temp.expect(not exists (select 1 from public.alert_deliveries d join public.app_users u on u.id = d.user_id
  where d.event_key like 'quote:9a100000-0000-4000-8000-0000000000b1%' and u.tenant_id <> 'b0000000-0000-4000-8000-000000000001'),
  'another company''s quote alerts only that company');

-- Client message by WhatsApp.
insert into public.tenant_whatsapp_configs (id, tenant_id, phone_number_id, access_token, app_secret, webhook_verify_token)
values ('aa000000-0000-4000-8000-0000000000a9', 'a0000000-0000-4000-8000-000000000001', '1234567899', 'hmgcm:v1:x', 'hmgcm:v1:y', 'hmgcm:v1:z')
on conflict do nothing;
insert into public.whatsapp_messages (tenant_id, account_id, contact_phone, contact_name, direction, body_text)
values ('a0000000-0000-4000-8000-000000000001', 'aa000000-0000-4000-8000-0000000000a9', '971500000009', 'Ahmed', 'inbound', 'Hello, any news?');
select pg_temp.expect((select count(*) from public.alert_deliveries where event_type = 'client_message') = 2,
  'inbound WhatsApp alerts admin (in-app) and manager (Telegram)');
insert into public.whatsapp_messages (tenant_id, account_id, contact_phone, direction, body_text)
values ('a0000000-0000-4000-8000-000000000001', 'aa000000-0000-4000-8000-0000000000a9', '971500000009', 'outbound', 'Reply');
select pg_temp.expect((select count(*) from public.alert_deliveries where event_type = 'client_message') = 2, 'outbound messages do not alert');

-- Overdue invoices: once per invoice, however often the scan runs.
insert into public.invoices (id, client, reference_number, tenant_id, status, payment_status, date, payment_terms, amount) values
  ('a1a00000-0000-4000-8000-000000000001', 'Late Co', 'INV-LATE', 'a0000000-0000-4000-8000-000000000001', 'Sent', 'Pending', current_date - 40, 'Net 30', 100),
  ('a1a00000-0000-4000-8000-000000000002', 'Fine Co', 'INV-OK', 'a0000000-0000-4000-8000-000000000001', 'Sent', 'Pending', current_date - 10, 'Net 30', 100),
  ('a1a00000-0000-4000-8000-000000000003', 'Paid Co', 'INV-PAID', 'a0000000-0000-4000-8000-000000000001', 'Sent', 'Paid', current_date - 40, 'Net 30', 100);
select public.rr_alert_scan_overdue();
select public.rr_alert_scan_overdue();
select pg_temp.expect((select count(*) from public.alert_deliveries where event_type = 'invoice_overdue' and event_key like 'invoice:a1a00000%') = 3,
  'only the overdue unpaid invoice alerts, once: admin in-app, manager in-app + WhatsApp');
select pg_temp.expect(not exists (select 1 from public.alert_deliveries d join public.app_users u on u.id = d.user_id
  where d.event_type = 'invoice_overdue' and u.role = 'sales'), 'Sales get no overdue invoice alerts');

-- Worker: claims each pending row once; in-app rows are never claimed.
create temp table c1 on commit drop as select * from public.rr_alert_claim(100);
create temp table c2 on commit drop as select * from public.rr_alert_claim(100);
select pg_temp.expect((select count(*) from c1) = 3 and (select count(*) from c2) = 0, 'pending rows are claimed once (email, Telegram, WhatsApp)');
select pg_temp.expect(not exists (select 1 from c1 where channel = 'in_app'), 'in-app alerts are not sent by the worker');
select public.rr_alert_finish(id, true) from c1 where channel = 'email';
select public.rr_alert_finish(id, true) from c1 where channel = 'email';
select pg_temp.expect((select count(*) from public.alert_deliveries where channel = 'email' and status = 'sent') = 1, 'sent stays sent');
update public.alert_deliveries set claimed_at = now() - interval '11 minutes' where status = 'sending';
select count(*) from public.rr_alert_claim(100);
select pg_temp.expect(not exists (select 1 from public.alert_deliveries where status in ('sending', 'pending') and channel <> 'in_app'),
  'stuck rows fail instead of being sent a second time');

-- Inbox: own only.
select pg_temp.login('admin');
select pg_temp.expect((select count(*) from public.alert_deliveries where user_id = public.rr_current_user_id()) = 3, 'admin sees own in-app alerts');
select pg_temp.expect(public.rr_alert_mark_read() = 3, 'admin marks their alerts read');
select pg_temp.login('manager');
select pg_temp.expect(not exists (select 1 from public.alert_deliveries where user_id <> public.rr_current_user_id()), 'manager sees only their own alerts');
select pg_temp.login('b_admin');
select pg_temp.expect(not exists (select 1 from public.alert_deliveries where tenant_id <> 'b0000000-0000-4000-8000-000000000001'), 'no alerts from another company');

rollback;
