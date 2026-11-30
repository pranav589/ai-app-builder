-- Backend providers: one account link per user and provider, one backend per app. Safe to run more than once.
-- Tokens and project credentials are stored encrypted (lib/crypto/secret-box.ts), never in plain text.
--
-- `create table if not exists` only creates the table the first time; it never alters one that
-- already exists under an older version of this file. Every column below also gets an explicit
-- `add column if not exists`, so a table created before a column existed here still catches up.
create table if not exists provider_connections (
  user_id text not null references users(id) on delete cascade,
  provider text not null,
  access_token_enc text not null,
  refresh_token_enc text,
  expires_at timestamptz,
  meta jsonb not null default '{}'::jsonb,
  status text not null default 'active',
  connected_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, provider)
);

-- Move the links that predate provider_connections (CloudHike's own table), then drop it.
do $$
begin
  if to_regclass('public.cloudhike_connections') is not null then
    insert into provider_connections (user_id, provider, access_token_enc, meta, status, connected_at, created_at, updated_at)
    select user_id, 'cloudhike', access_token_enc,
           jsonb_build_object('mcpUrl', mcp_url, 'apiUrl', api_url),
           status, connected_at, created_at, updated_at
    from cloudhike_connections
    on conflict (user_id, provider) do nothing;
    drop table cloudhike_connections;
  end if;
end $$;

create table if not exists app_backends (
  project_id text primary key references projects(id) on delete cascade,
  provider text not null default 'cloudhike',
  status text not null default 'provisioning',
  external_project_id text,
  external_project_name text,
  services jsonb not null default '[]'::jsonb,
  env_enc text,
  schema_hash text,
  error text,
  connected_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table app_backends add column if not exists provider text not null default 'cloudhike';
alter table app_backends add column if not exists status text not null default 'provisioning';
alter table app_backends add column if not exists external_project_id text;
alter table app_backends add column if not exists external_project_name text;
alter table app_backends add column if not exists services jsonb not null default '[]'::jsonb;
alter table app_backends add column if not exists env_enc text;
alter table app_backends add column if not exists schema_hash text;
alter table app_backends add column if not exists error text;
alter table app_backends add column if not exists connected_at timestamptz;
alter table app_backends add column if not exists created_at timestamptz not null default now();
alter table app_backends add column if not exists updated_at timestamptz not null default now();
