-- The few parts of a Supabase project that the migrations lean on, for a plain local Postgres.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
grant usage on schema public to anon, authenticated;
-- As in a real project, where new tables and functions are open until something closes them.
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant all on functions to anon, authenticated;

create schema auth;
grant usage on schema auth to anon, authenticated;
create table auth.users (id uuid primary key default gen_random_uuid(), is_anonymous boolean not null default true, created_at timestamptz not null default now());
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;

create schema realtime;
grant usage on schema realtime to authenticated;
create table realtime.messages (id bigint generated always as identity, topic text, extension text, payload jsonb);
alter table realtime.messages enable row level security;
grant select, insert on realtime.messages to authenticated;
create function realtime.topic() returns text language sql stable as $$ select nullif(current_setting('realtime.topic', true), '') $$;

create schema cron;
create table cron.job (jobname text primary key, schedule text, command text);
create function cron.schedule(name text, at text, command text) returns void language sql as $$
  insert into cron.job values (name, at, command) on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command $$;
