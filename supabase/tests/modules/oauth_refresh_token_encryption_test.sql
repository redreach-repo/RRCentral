-- Phase 1A: OAuth refresh tokens in gmail_connection, m365_connection and
-- drive_connection get an encrypted copy, enforcement blanks the plain one,
-- Edge Functions read through rr_oauth_refresh_token(), backfill has a dry run
-- and a reverse, and signed-in users can never read the tables.
-- Supabase Vault is stubbed inside the transaction.
begin;
\ir _fixtures.sql

create schema if not exists vault;
create table if not exists vault.decrypted_secrets (name text primary key, decrypted_secret text);
insert into vault.decrypted_secrets values ('hm_fle_key_v1', 'oauth-test-key-0123456789abcdef0123456789abcdef')
on conflict (name) do update set decrypted_secret = excluded.decrypted_secret;
delete from public.app_settings where key = 'fle.enforce.oauth';

-- Rows saved before the key existed stay plain
update vault.decrypted_secrets set name = 'parked' where name = 'hm_fle_key_v1';
delete from public.gmail_connection; delete from public.m365_connection; delete from public.drive_connection;
insert into public.gmail_connection (id, refresh_token, account_email) values (1, 'gmail-SECRET-1', 'a@example.com');
insert into public.m365_connection (id, refresh_token, account_email) values (1, 'm365-SECRET-2', 'b@example.com');
insert into public.drive_connection (id, refresh_token, account_email) values (1, 'drive-SECRET-3', 'c@example.com');
update vault.decrypted_secrets set name = 'hm_fle_key_v1' where name = 'parked';
select pg_temp.expect((select refresh_token_enc is null from public.gmail_connection), 'row saved without the key starts unencrypted');

-- Signed-in users cannot read the tables or the reader function
select pg_temp.login('admin');
select pg_temp.expect(pg_temp.fails($q$select refresh_token from public.gmail_connection$q$), 'admin cannot select gmail_connection');
select pg_temp.expect(pg_temp.fails($q$select refresh_token_enc from public.drive_connection$q$), 'admin cannot select drive_connection');
select pg_temp.expect(pg_temp.fails($q$select public.rr_oauth_refresh_token('gmail_connection')$q$), 'admin cannot call rr_oauth_refresh_token');
select pg_temp.expect((select rows_needing_encryption = 3 and rows_changed = 0 from public.rr_fle_backfill('oauth')), 'admin dry run counts 3 tokens');
select pg_temp.expect(pg_temp.fails($q$select * from public.rr_fle_backfill('oauth', false)$q$), 'real oauth backfill is service role only');
select pg_temp.login('manager');
select pg_temp.expect(pg_temp.fails($q$select * from public.rr_fle_backfill('oauth')$q$), 'manager cannot run the oauth dry run');
reset role;
set local request.jwt.claim.sub = '';

-- Dry run changes nothing; real run encrypts and keeps the plain copy (not enforced)
select pg_temp.expect((select rows_total = 3 and rows_needing_encryption = 3 and rows_changed = 0 from public.rr_fle_backfill('oauth')), 'service role dry run counts only');
select pg_temp.expect((select refresh_token_enc is null from public.m365_connection), 'dry run left the row alone');
select pg_temp.expect((select rows_changed = 3 from public.rr_fle_backfill('oauth', false)), 'oauth backfill encrypts 3 rows');
select pg_temp.expect((select refresh_token = 'gmail-SECRET-1' and refresh_token_enc like 'fle:v1:%' from public.gmail_connection), 'gmail encrypted, plain kept while not enforced');
select pg_temp.expect(public.rr_fle_decrypt((select refresh_token_enc from public.drive_connection)) = 'drive-SECRET-3', 'drive round trip');
select pg_temp.expect((select rows_needing_encryption = 0 from public.rr_fle_backfill('oauth')), 'second dry run finds nothing left');
select pg_temp.expect(public.rr_oauth_refresh_token('m365_connection') = 'm365-SECRET-2', 'reader returns the plain token before enforcement');
select pg_temp.expect(pg_temp.fails($q$select public.rr_oauth_refresh_token('app_settings')$q$), 'reader refuses other tables');

-- A new connection is encrypted on save
update public.gmail_connection set refresh_token = 'gmail-SECRET-NEW' where id = 1;
select pg_temp.expect(public.rr_fle_decrypt((select refresh_token_enc from public.gmail_connection)) = 'gmail-SECRET-NEW', 'reconnect re-encrypts the new token');

-- Enforce: the plain column is blanked, the reader still works, other updates keep the token
insert into public.app_settings (key, value) values ('fle.enforce.oauth', 'true') on conflict (tenant_id, key) do update set value = 'true';
select public.rr_fle_backfill('oauth', false);
select pg_temp.expect(
  (select string_agg(row_to_json(t)::text, ' ') from (
     select * from public.gmail_connection union all select * from public.m365_connection) t) !~ 'SECRET',
  'raw dump of gmail and m365 connections has no token');
select pg_temp.expect((select row_to_json(t)::text from public.drive_connection t) !~ 'SECRET', 'raw dump of drive_connection has no token');
select pg_temp.expect(public.rr_oauth_refresh_token('gmail_connection') = 'gmail-SECRET-NEW', 'reader decrypts after enforcement');
select pg_temp.expect(public.rr_oauth_refresh_token('drive_connection') = 'drive-SECRET-3', 'drive reader decrypts after enforcement');
update public.drive_connection set account_email = 'c2@example.com' where id = 1;
select pg_temp.expect(public.rr_oauth_refresh_token('drive_connection') = 'drive-SECRET-3', 'a non-token update keeps the encrypted token');
insert into public.m365_connection (id, refresh_token, account_email) values (1, 'm365-SECRET-UPSERT', 'b@example.com')
on conflict (id) do update set refresh_token = excluded.refresh_token;
select pg_temp.expect((select refresh_token = '' from public.m365_connection), 'upsert under enforcement stores no plain token');
select pg_temp.expect(public.rr_oauth_refresh_token('m365_connection') = 'm365-SECRET-UPSERT', 'upserted token readable through the reader');
delete from public.gmail_connection;
insert into public.gmail_connection (id, refresh_token, account_email) values (1, 'gmail-SECRET-NEW', 'a@example.com')
on conflict (id) do update set refresh_token = excluded.refresh_token;
select pg_temp.expect((select refresh_token = '' and refresh_token_enc like 'fle:v1:%' from public.gmail_connection), 'first connect under enforcement stores only the encrypted token');
select pg_temp.expect(public.rr_oauth_refresh_token('gmail_connection') = 'gmail-SECRET-NEW', 'first connect readable through the reader');
select pg_temp.expect(
  coalesce((select string_agg(coalesce(old_data::text, '') || coalesce(new_data::text, ''), ' ') from public.audit_log
            where table_name in ('gmail_connection', 'm365_connection', 'drive_connection')), '') !~ 'SECRET-NEW|SECRET-UPSERT',
  'audit log holds no plain token written under enforcement');

-- Missing key under enforcement refuses a plain save instead of storing it
update vault.decrypted_secrets set name = 'parked' where name = 'hm_fle_key_v1';
select pg_temp.expect(pg_temp.fails($q$update public.gmail_connection set refresh_token = 'gmail-SECRET-NOKEY' where id = 1$q$), 'no key + enforcement refuses a plain token');
update vault.decrypted_secrets set name = 'hm_fle_key_v1' where name = 'parked';

-- Reverse: refused while enforced, dry run counts, real run restores
select pg_temp.expect(pg_temp.fails($q$select * from public.rr_fle_backfill_reverse('oauth', false)$q$), 'oauth reverse refused while enforcement is on');
update public.app_settings set value = 'false' where key = 'fle.enforce.oauth';
select pg_temp.expect((select rows_to_restore = 3 and rows_changed = 0 from public.rr_fle_backfill_reverse('oauth')), 'oauth reverse dry run counts 3');
select pg_temp.expect((select rows_changed = 3 from public.rr_fle_backfill_reverse('oauth', false)), 'oauth reverse restores 3');
select pg_temp.expect((select refresh_token = 'gmail-SECRET-NEW' from public.gmail_connection), 'gmail plain token restored');
select pg_temp.expect((select refresh_token = 'm365-SECRET-UPSERT' from public.m365_connection), 'm365 plain token restored');
select pg_temp.expect((select refresh_token = 'drive-SECRET-3' from public.drive_connection), 'drive plain token restored');
select pg_temp.login('admin');
select pg_temp.expect(pg_temp.fails($q$select * from public.rr_fle_backfill_reverse('oauth', false)$q$), 'admin cannot run the oauth reverse');

rollback;
