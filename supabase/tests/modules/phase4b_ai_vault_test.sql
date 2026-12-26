-- Phase 4B: AI key vault. Sealed keys are never readable by the app, only
-- admins see provider metadata, usage logs are own-or-admin, tenants isolated.
begin;
\ir _fixtures.sql

insert into public.tenant_ai_providers (id, tenant_id, provider, label, encrypted_api_key, key_last4, monthly_token_limit, is_default)
values ('f4b00000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'anthropic', 'Main', 'hmgcm:v1:aXY=:Y3Q=', 'ab12', 100000, true);
insert into public.tenant_ai_usage_logs (tenant_id, user_id, provider, model, feature, prompt_tokens, completion_tokens)
select 'a0000000-0000-4000-8000-000000000001', u.id, 'anthropic', 'claude-haiku-5-5', 'ask', 100, 20 from public.app_users u where u.email = 'mt-staff@redreach.ae';
insert into public.tenant_ai_usage_logs (tenant_id, user_id, provider, model, feature, prompt_tokens, completion_tokens)
select 'a0000000-0000-4000-8000-000000000001', u.id, 'anthropic', 'claude-haiku-5-5', 'briefing', 300, 80 from public.app_users u where u.email = 'mt-manager@redreach.ae';

select pg_temp.expect(pg_temp.fails($q$insert into public.tenant_ai_providers (tenant_id, provider, encrypted_api_key) values ('a0000000-0000-4000-8000-000000000001', 'openai', 'sk-plain-key')$q$),
  'a plain (unsealed) key is refused by the table itself');

select pg_temp.login('admin');
select pg_temp.expect((select key_last4 from public.tenant_ai_providers) = 'ab12', 'admin sees masked metadata');
select pg_temp.expect(pg_temp.fails($q$select encrypted_api_key from public.tenant_ai_providers$q$), 'admin cannot read the sealed key column');
select pg_temp.expect(pg_temp.fails($q$select * from public.tenant_ai_providers$q$), 'select * fails too (no grant on the key column)');
select pg_temp.expect(pg_temp.fails($q$update public.tenant_ai_providers set label = 'x'$q$), 'the app cannot write providers directly (Edge Function only)');
select pg_temp.expect(pg_temp.fails($q$insert into public.tenant_ai_providers (tenant_id, provider, encrypted_api_key) values (public.rr_my_tenant_id(), 'openai', 'hmgcm:v1:a:b')$q$), 'the app cannot insert providers directly');
select pg_temp.expect((select count(*) from public.tenant_ai_usage_logs) = 2, 'admin reads the tenant usage log');
select pg_temp.expect(public.rr_ai_month_tokens() = 500, 'month token total for the cap bar');
reset role;

select pg_temp.login('manager');
select pg_temp.expect((select count(*) from public.tenant_ai_providers) = 0, 'managers do not see AI providers');
select pg_temp.expect((select count(*) from public.tenant_ai_usage_logs) = 1, 'manager sees only own usage');
reset role;

select pg_temp.login('staff');
select pg_temp.expect((select count(*) from public.tenant_ai_providers) = 0, 'staff do not see AI providers');
select pg_temp.expect((select sum(prompt_tokens) from public.tenant_ai_usage_logs) = 100, 'staff see only their own usage');
select pg_temp.expect(pg_temp.fails($q$insert into public.tenant_ai_usage_logs (tenant_id, feature) values (public.rr_my_tenant_id(), 'fake')$q$), 'staff cannot write usage rows');
reset role;

select pg_temp.login('b_admin');
select pg_temp.expect((select count(*) from public.tenant_ai_providers) = 0, 'tenant B sees no tenant A providers');
select pg_temp.expect((select count(*) from public.tenant_ai_usage_logs) = 0, 'tenant B sees no tenant A usage');
select pg_temp.expect(public.rr_ai_month_tokens() = 0, 'tenant B month total is its own');
reset role;
rollback;
