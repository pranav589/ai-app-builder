-- Row level security on every platform table, with no policies. Safe to run more than once.
--
-- Supabase serves the public schema over its REST API to anyone holding the project's publishable key;
-- this shuts that door. The backend connects as the tables' owner, which RLS does not restrict.
-- A new table must be added here (db/__tests__/rls.test.ts fails until it is). The "zz-" keeps this
-- file last, after the files that create tables.
alter table if exists public.agent_events enable row level security;
alter table if exists public.agent_runs enable row level security;
alter table if exists public.app_ai_access enable row level security;
alter table if exists public.app_backends enable row level security;
alter table if exists public.app_snapshots enable row level security;
alter table if exists public.builds enable row level security;
alter table if exists public.credit_ledger enable row level security;
alter table if exists public.device_errors enable row level security;
alter table if exists public.expo_connections enable row level security;
alter table if exists public.github_connections enable row level security;
alter table if exists public.image_jobs enable row level security;
alter table if exists public.image_library enable row level security;
alter table if exists public.image_library_misses enable row level security;
alter table if exists public.llm_usage enable row level security;
alter table if exists public.agent_spans enable row level security;
alter table if exists public.trace_blobs enable row level security;
alter table if exists public.messages enable row level security;
alter table if exists public.native_package_requests enable row level security;
alter table if exists public.ota_updates enable row level security;
alter table if exists public.payment_orders enable row level security;
alter table if exists public.project_app_identities enable row level security;
alter table if exists public.project_github_links enable row level security;
alter table if exists public.project_store_settings enable row level security;
alter table if exists public.projects enable row level security;
alter table if exists public.provider_connections enable row level security;
alter table if exists public.store_credentials enable row level security;
alter table if exists public.store_submissions enable row level security;
alter table if exists public.user_sessions enable row level security;
alter table if exists public.users enable row level security;
alter table if exists public.web_deploy_runs enable row level security;
alter table if exists public.web_deployments enable row level security;
