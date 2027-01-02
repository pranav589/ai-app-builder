// What the generated SQL finds in a Supabase project, for tests that run it on an in-process Postgres.

export const ALICE = "11111111-1111-4111-8111-111111111111"
export const BOB = "22222222-2222-4222-8222-222222222222"

/** The parts of a Supabase database the generated SQL relies on, including its habit of granting clients everything on new tables. */
export const SUPABASE = `
create role anon;
create role authenticated;
grant usage on schema public to anon, authenticated;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant all on functions to anon, authenticated;
create schema auth;
create table auth.users (id uuid primary key, raw_user_meta_data jsonb, email text);
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt() ->> 'sub')::uuid $$;
grant usage on schema auth to anon, authenticated;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id serial primary key, bucket_id text, name text);
create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
alter table storage.objects enable row level security;
grant usage on schema storage to anon, authenticated;
grant insert on storage.objects to anon, authenticated;
grant usage on sequence storage.objects_id_seq to anon, authenticated;
insert into auth.users values ('${ALICE}', '{"name": "Alice"}', 'alice@example.com'), ('${BOB}', '{"name": "Bob"}', 'bob@example.com');
`
