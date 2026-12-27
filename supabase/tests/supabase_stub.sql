-- Minimal stand-in for the Supabase auth schema + roles so migrations and
-- RLS policies can be tested on plain Postgres (CI and local).
create extension if not exists "uuid-ossp";
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
end $$;
create schema auth;
create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz);
-- Supabase keeps two step sign in (TOTP) factors here.
create table auth.mfa_factors (id uuid primary key default uuid_generate_v4(), user_id uuid not null, factor_type text not null default 'totp', status text not null default 'unverified', created_at timestamptz not null default now());
-- Signed-in devices (Supabase keeps one row per sign in; the refresh token goes with it).
create table auth.sessions (id uuid primary key default uuid_generate_v4(), user_id uuid not null, created_at timestamptz default now(),
  updated_at timestamptz default now(), factor_id uuid, aal text, not_after timestamptz, refreshed_at timestamp, user_agent text, ip inet, tag text);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
create function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.role', true),''), current_user) $$;
create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
grant usage on schema auth to anon, authenticated;
grant usage on schema public to anon, authenticated;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant all on sequences to anon, authenticated;
-- Minimal stand-in for Supabase Storage (buckets and objects), for storage policies.
create schema storage;
create table storage.buckets (id text primary key, name text not null, public boolean default false,
  file_size_limit bigint, allowed_mime_types text[], created_at timestamptz default now());
create table storage.objects (id uuid primary key default uuid_generate_v4(), bucket_id text references storage.buckets(id),
  name text not null, owner uuid, metadata jsonb, created_at timestamptz default now(), updated_at timestamptz default now(),
  unique (bucket_id, name));
alter table storage.objects enable row level security;
grant usage on schema storage to anon, authenticated;
grant all on storage.objects to authenticated;
grant select on storage.buckets to anon, authenticated;
