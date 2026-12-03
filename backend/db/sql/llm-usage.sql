-- One row per model call: tokens and what the gateway charged, tagged with the run and build step that made it.
-- No foreign keys on purpose: spend history must outlive a deleted project or user. Safe to run more than once.
create table if not exists llm_usage (
  id bigserial primary key,
  run_id text,
  project_id text,
  step text,
  screen_id text,
  agent text not null,
  model text not null,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  cached_tokens integer not null default 0,
  reasoning_tokens integer not null default 0,
  cost_inr double precision,
  prompt_cost_inr double precision,
  completion_cost_inr double precision,
  ms integer,
  created_at timestamptz not null default now()
);
create index if not exists llm_usage_project_created on llm_usage (project_id, created_at);
create index if not exists llm_usage_run on llm_usage (run_id);

-- The table first shipped without the split of cost_inr into its input and output parts.
alter table llm_usage add column if not exists prompt_cost_inr double precision;
alter table llm_usage add column if not exists completion_cost_inr double precision;

-- Calls that only fix our own failed drafts are recorded but never billed (services/credits).
alter table llm_usage add column if not exists is_repair boolean not null default false;
