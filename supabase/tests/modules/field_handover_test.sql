-- HighMast Field Handover: samples, status rollups, drop-off tokens, alerts.
begin;
\ir _fixtures.sql

insert into public.clients (id, company_name, tenant_id) values
  ('f1e1d000-0000-4000-8000-000000000001', 'Field Hotel LLC', 'a0000000-0000-4000-8000-000000000001'),
  ('f1e1d000-0000-4000-8000-000000000002', 'Other Tenant Client', 'b0000000-0000-4000-8000-000000000001')
on conflict (id) do nothing;

-- Admin logs a sample: code and maker are stamped.
select pg_temp.login('admin');
insert into public.sample_loans (id, client_id, contact_name, site_location, estimated_value_aed, return_due_date)
values ('5a000000-0000-4000-8000-000000000001', 'f1e1d000-0000-4000-8000-000000000001', 'Rana', 'Receiving bay', 240, current_date - 3);
insert into public.sample_loan_items (id, sample_loan_id, item_name, qty_given, unit_value_aed) values
  ('5a100000-0000-4000-8000-000000000001', '5a000000-0000-4000-8000-000000000001', 'Chef jacket XL', 3, 60),
  ('5a100000-0000-4000-8000-000000000002', '5a000000-0000-4000-8000-000000000001', 'Black polo M', 2, 30);
select pg_temp.expect((select sample_code ~ '^SMP-[0-9]{4}$' from public.sample_loans where id = '5a000000-0000-4000-8000-000000000001'), 'sample code SMP-0001 style');
select pg_temp.expect((select status from public.sample_loans where id = '5a000000-0000-4000-8000-000000000001') = 'out', 'new sample is out');
select pg_temp.expect((select handed_over_by from public.sample_loans where id = '5a000000-0000-4000-8000-000000000001') = 'MT Admin', 'handed over by defaults to me');

-- Partial return.
update public.sample_loan_items set qty_returned = 1 where id = '5a100000-0000-4000-8000-000000000001';
select pg_temp.expect((select status from public.sample_loans where id = '5a000000-0000-4000-8000-000000000001') = 'partially_returned', 'one returned: partially returned');
select pg_temp.expect(pg_temp.fails($q$update public.sample_loan_items set qty_lost = 5 where id = '5a100000-0000-4000-8000-000000000001'$q$), 'cannot settle more than given');

-- Overdue alert only while out / partly returned.
reset role;
select pg_temp.expect(public.rr_alert_scan_samples() > 0, 'overdue sample queues an alert');
select pg_temp.expect(public.rr_alert_scan_samples() = 0, 'same overdue sample alerts only once');

-- Rest held for order: no nagging.
select pg_temp.login('admin');
update public.sample_loan_items set qty_held_for_order = 2 where id = '5a100000-0000-4000-8000-000000000001';
update public.sample_loan_items set qty_held_for_order = 2 where id = '5a100000-0000-4000-8000-000000000002';
select pg_temp.expect((select status from public.sample_loans where id = '5a000000-0000-4000-8000-000000000001') = 'held_for_order', 'all settled with some held: held for order');
select pg_temp.expect((select returned_at is null from public.sample_loans where id = '5a000000-0000-4000-8000-000000000001'), 'held sample is still open');
reset role;
update public.sample_loans set return_due_date = current_date - 5 where id = '5a000000-0000-4000-8000-000000000001';
select pg_temp.expect(public.rr_alert_scan_samples() = 0, 'held for order does not nag as overdue');

-- Held moves into an order.
select pg_temp.login('admin');
select pg_temp.expect(public.rr_sample_adjust_in_order(
  '[{"item_id":"5a100000-0000-4000-8000-000000000001","qty":2},{"item_id":"5a100000-0000-4000-8000-000000000002","qty":2}]'::jsonb,
  'delivery_note', 'DN-01-26001') = 2, 'two held lines adjusted in the order');
select pg_temp.expect((select status from public.sample_loans where id = '5a000000-0000-4000-8000-000000000001') = 'adjusted_in_order', 'held to adjusted in order');
select pg_temp.expect((select adjusted_document_type = 'delivery_note' and adjusted_document_id = 'DN-01-26001' and returned_at is not null
  from public.sample_loans where id = '5a000000-0000-4000-8000-000000000001'), 'order linked and sample closed');

-- Row level security.
select pg_temp.login('staff');
select pg_temp.expect((select count(*) from public.sample_loans) = 0, 'staff do not see samples');
select pg_temp.login('viewer');
select pg_temp.expect((select count(*) from public.sample_loan_items) = 0, 'viewers do not see sample items');
select pg_temp.login('b_admin');
select pg_temp.expect((select count(*) from public.sample_loans where id = '5a000000-0000-4000-8000-000000000001') = 0, 'other company cannot see the sample');
select pg_temp.expect(pg_temp.fails($q$insert into public.sample_loans (client_id) values ('f1e1d000-0000-4000-8000-000000000001')$q$), 'other company cannot log a sample for our client');
select pg_temp.login('admin');
select pg_temp.expect(pg_temp.fails($q$insert into public.sample_loans (client_id) values ('f1e1d000-0000-4000-8000-000000000002')$q$), 'cannot log a sample for another company''s client');

-- Sales under lockdown: only their own samples and clients.
reset role;
delete from public.user_permissions where permission = 'finance.company'
  and user_id = (select id from public.app_users where email = 'mt-sales@redreach.ae');
select pg_temp.login('sales');
select pg_temp.expect((select count(*) from public.sample_loans where id = '5a000000-0000-4000-8000-000000000001') = 0, 'locked Sales do not see someone else''s sample');
insert into public.sample_loans (id, contact_name) values ('5a000000-0000-4000-8000-000000000002', 'Walk in');
select pg_temp.expect((select count(*) from public.sample_loans where id = '5a000000-0000-4000-8000-000000000002') = 1, 'locked Sales see a sample they logged');

-- Drop-off tokens.
select pg_temp.login('admin');
insert into public.handover_tokens (token_hash, purpose, target_type, target_id, expires_at)
values (repeat('a', 64), 'driver_dropoff', 'sample_loan', '5a000000-0000-4000-8000-000000000001', now() + interval '48 hours');
select pg_temp.expect(pg_temp.fails($q$insert into public.handover_tokens (token_hash, purpose, target_type, target_id, expires_at)
  values (repeat('b', 64), 'driver_dropoff', 'sample_loan', '5a000000-0000-4000-8000-000000000001', now() + interval '10 days')$q$), 'driver link lasts at most 48 hours');
select pg_temp.expect(pg_temp.fails($q$update public.handover_tokens set used_at = null$q$), 'team cannot reopen a used link');
select pg_temp.login('staff');
select pg_temp.expect(pg_temp.fails($q$insert into public.handover_tokens (token_hash, purpose, target_type, target_id, expires_at)
  values (repeat('c', 64), 'driver_dropoff', 'sample_loan', '5a000000-0000-4000-8000-000000000001', now() + interval '1 hour')$q$), 'staff cannot make drop-off links');
select pg_temp.expect(pg_temp.fails($q$select * from public.rr_handover_dropoff_complete(repeat('a', 64), 'Rana', '{}', 'x', null)$q$), 'only the server completes a drop-off');

reset role;
select pg_temp.expect(pg_temp.fails($q$select * from public.rr_handover_dropoff_complete(repeat('a', 64), 'Rana', '{}',
  'b0000000-0000-4000-8000-000000000001/sample_loan/5a000000-0000-4000-8000-000000000001/sig.png', null)$q$), 'signature outside the record folder refused');
select pg_temp.expect((select used_at is null from public.handover_tokens where token_hash = repeat('a', 64)), 'a refused submit does not use the link');
select pg_temp.expect((select count(*) from public.rr_handover_dropoff_complete(repeat('a', 64), 'Rana Driver', array[
  'a0000000-0000-4000-8000-000000000001/sample_loan/5a000000-0000-4000-8000-000000000001/p1.webp'],
  'a0000000-0000-4000-8000-000000000001/sample_loan/5a000000-0000-4000-8000-000000000001/sig.png', '{"lat":25.2,"lng":55.3}'::jsonb)) = 1, 'drop-off completes once');
select pg_temp.expect((select handover_signed_at is not null and recipient_name = 'Rana Driver' from public.sample_loans where id = '5a000000-0000-4000-8000-000000000001'), 'sample is signed');
select pg_temp.expect(pg_temp.fails($q$select * from public.rr_handover_dropoff_complete(repeat('a', 64), 'Rana', '{}',
  'a0000000-0000-4000-8000-000000000001/sample_loan/5a000000-0000-4000-8000-000000000001/sig2.png', null)$q$), 'the same link cannot be used twice');
select pg_temp.expect(exists (select 1 from public.alert_deliveries where event_type = 'handover_signed'), 'signed drop-off alerts the team');

insert into public.handover_tokens (token_hash, purpose, target_type, target_id, expires_at, created_at)
values (repeat('d', 64), 'driver_dropoff', 'sample_loan', '5a000000-0000-4000-8000-000000000002', now() - interval '1 hour', now() - interval '2 hours');
select pg_temp.expect(pg_temp.fails($q$select * from public.rr_handover_dropoff_complete(repeat('d', 64), 'Rana', '{}',
  'a0000000-0000-4000-8000-000000000001/sample_loan/5a000000-0000-4000-8000-000000000002/sig.png', null)$q$), 'expired link refused');

-- Client actions on the Magic Receipt.
insert into public.handover_tokens (token_hash, purpose, target_type, target_id, expires_at)
values (repeat('e', 64), 'client_receipt', 'sample_loan', '5a000000-0000-4000-8000-000000000002', now() + interval '90 days');
select pg_temp.expect((select count(*) from public.rr_sample_client_action(repeat('e', 64), 'ready_for_pickup')) = 1, 'client marks ready for pickup');
select pg_temp.expect((select client_action_status = 'ready_for_pickup' from public.sample_loans where id = '5a000000-0000-4000-8000-000000000002'), 'client action saved');
select pg_temp.expect(exists (select 1 from public.alert_deliveries d join public.app_users u on u.id = d.user_id
  where d.event_type = 'sample_client_action' and u.email = 'mt-sales@redreach.ae'), 'the Sales person who logged it is told');
select pg_temp.expect(pg_temp.fails($q$select * from public.rr_sample_client_action(repeat('a', 64), 'ready_for_pickup')$q$), 'a drop-off token is not a receipt token');
select pg_temp.expect(exists (select 1 from public.audit_log where table_name = 'sample_loans' and row_id = '5a000000-0000-4000-8000-000000000002'
  and 'client_action_status' = any (changed_fields)), 'client action is in the audit log');

-- Delivery note columns exist.
select pg_temp.expect((select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'delivery_notes'
  and column_name in ('delivered_signature_path', 'delivered_signed_at', 'delivered_gps', 'delivery_photo_paths', 'receipt_emailed_at', 'source_quote_id')) = 6,
  'delivery note handover columns added');

rollback;
\echo 'Module test field_handover_test passed'
