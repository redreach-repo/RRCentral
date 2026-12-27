-- Phase 1B part 2: project room links and files, one-link client portal links.
begin;
\ir _fixtures.sql

reset role;
insert into public.clients (id, company_name, tenant_id) values
  ('c1b00000-0000-4000-8000-000000000001', 'Site Client LLC', 'a0000000-0000-4000-8000-000000000001'),
  ('c1b00000-0000-4000-8000-000000000002', 'Other Client LLC', 'a0000000-0000-4000-8000-000000000001'),
  ('c1b00000-0000-4000-8000-0000000000b1', 'Tenant B Client', 'b0000000-0000-4000-8000-000000000001');
insert into public.quotations (id, client, reference_number, tenant_id, client_id, status, amount) values
  ('91b00000-0000-4000-8000-000000000001', 'Site Client LLC', 'Q-1B-1', 'a0000000-0000-4000-8000-000000000001', 'c1b00000-0000-4000-8000-000000000001', 'Sent', 1000),
  ('91b00000-0000-4000-8000-0000000000b1', 'Tenant B Client', 'Q-1B-B', 'b0000000-0000-4000-8000-000000000001', 'c1b00000-0000-4000-8000-0000000000b1', 'Sent', 50);
insert into public.invoices (id, client, reference_number, tenant_id, client_id, status, amount) values
  ('a1b00000-0000-4000-8000-0000000000b1', 'Tenant B Client', 'I-1B-B', 'b0000000-0000-4000-8000-000000000001', 'c1b00000-0000-4000-8000-0000000000b1', 'Sent', 50);

select pg_temp.login('manager');
insert into public.delivery_projects (id, code, name, client_id, quotation_id)
values ('d1b00000-0000-4000-8000-000000000001', 'P1B', 'Villa fit-out', 'c1b00000-0000-4000-8000-000000000001', '91b00000-0000-4000-8000-000000000001');
select pg_temp.expect(pg_temp.fails($q$insert into public.delivery_projects (code, name, client_id) values ('PX', 'x', 'c1b00000-0000-4000-8000-0000000000b1')$q$),
  'a project cannot point at another company''s client');
select pg_temp.expect(pg_temp.fails($q$insert into public.project_billing_schedules (project_id, milestone_label, invoice_id) values ('d1b00000-0000-4000-8000-000000000001', 'x', 'a1b00000-0000-4000-8000-0000000000b1')$q$),
  'a milestone cannot point at another company''s invoice');
insert into public.project_billing_schedules (project_id, milestone_label, pct, amount_aed, quotation_id)
values ('d1b00000-0000-4000-8000-000000000001', 'Mobilisation', 30, 300, '91b00000-0000-4000-8000-000000000001');

-- Files must live under the project's own folder.
select pg_temp.expect(pg_temp.fails($q$insert into public.project_room_files (project_id, kind, storage_path) values ('d1b00000-0000-4000-8000-000000000001', 'drawing', 'b0000000-0000-4000-8000-000000000001/d1b00000-0000-4000-8000-000000000001/x.pdf')$q$),
  'file path under another company is refused');
select pg_temp.expect(pg_temp.fails($q$insert into public.project_room_files (project_id, kind, storage_path) values ('d1b00000-0000-4000-8000-000000000001', 'photo', 'a0000000-0000-4000-8000-000000000001/d1b00000-0000-4000-8000-000000000001/p.jpg')$q$),
  'a site photo needs its date');
insert into public.project_room_files (project_id, kind, title, storage_path, taken_on)
values ('d1b00000-0000-4000-8000-000000000001', 'photo', 'Slab poured', 'a0000000-0000-4000-8000-000000000001/d1b00000-0000-4000-8000-000000000001/p.jpg', '2026-12-20');
insert into public.project_updates (project_id, title, body) values ('d1b00000-0000-4000-8000-000000000001', 'Week 1', 'Site set up');
select pg_temp.expect((select tenant_id = 'a0000000-0000-4000-8000-000000000001' from public.project_updates where title = 'Week 1'), 'update takes the project''s company');

select pg_temp.login('viewer');
select pg_temp.expect(not exists (select 1 from public.project_room_files), 'viewers do not see project room files');
select pg_temp.login('b_admin');
select pg_temp.expect(not exists (select 1 from public.project_room_files) and not exists (select 1 from public.project_updates),
  'another company sees no project room rows');

-- Client links.
select pg_temp.login('staff');
select pg_temp.expect(pg_temp.fails($q$select public.rr_client_link_create('c1b00000-0000-4000-8000-000000000001')$q$), 'staff cannot share a client');
select pg_temp.login('b_admin');
select pg_temp.expect(pg_temp.fails($q$select public.rr_client_link_create('c1b00000-0000-4000-8000-000000000001')$q$), 'another company cannot share our client');
select pg_temp.login('manager');
select pg_temp.expect(pg_temp.fails($q$select public.rr_client_link_create('c1b00000-0000-4000-8000-000000000001', null, 365)$q$), 'links last at most 180 days');
select pg_temp.expect(pg_temp.fails($q$select public.rr_client_link_create('c1b00000-0000-4000-8000-000000000002', 'd1b00000-0000-4000-8000-000000000001')$q$),
  'a link cannot pair a client with another client''s project');
select pg_temp.expect(pg_temp.fails($q$insert into public.client_portal_links (client_id, expires_at) values ('c1b00000-0000-4000-8000-000000000001', now() + interval '1 day')$q$),
  'no direct inserts into links');
create temp table l1 on commit drop as
  select * from public.rr_client_link_create('c1b00000-0000-4000-8000-000000000001', 'd1b00000-0000-4000-8000-000000000001', 14, 'Villa');
select pg_temp.expect((select tenant_id = 'a0000000-0000-4000-8000-000000000001' and expires_at > now() + interval '13 days' from l1), 'link made for 14 days');
select pg_temp.expect((select revoked_at is not null from public.rr_client_link_revoke((select id from l1))), 'link revoked');
select pg_temp.login('b_admin');
select pg_temp.expect(not exists (select 1 from public.client_portal_links), 'another company sees no links');
select pg_temp.expect(pg_temp.fails(format($q$select public.rr_client_link_revoke(%L)$q$, (select id from l1))), 'another company cannot revoke our link');
reset role;
select pg_temp.expect((select count(*) from public.audit_log where operation = 'PORTAL' and row_id = (select id::text from l1)) = 2,
  'link made and revoked are audited');
select pg_temp.expect(pg_temp.fails($q$update public.audit_log set actor_email = 'x' where operation = 'PORTAL'$q$), 'audit rows stay append-only');

rollback;
