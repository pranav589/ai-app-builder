# Agent tracing (admin only): plan

Status: built on `feature/agent-tracing` (2026-12-29), tried in dev with one small app; not deployed. The open questions were settled as proposed: a session is a project, all content is kept 14 days, and the reviewers' calls are recorded in `llm_usage` (never billed).

**To deploy:** run `npm run db:push`, then `npm run db:sql` (row level security for the two new tables), then restart the backend.

## Goal

See what the builder agent did for any project: every step, what it did, which model, input,
output, tokens, cost, latency, retries and errors. Admin only. Recording must never slow down
or fail a build.

Out of scope: the AI that generated apps call (`services/app-ai`).

## What we already have

- `llm_usage`: model, tokens, cost and `ms` per call, tagged with run, step and screen. No
  input or output, no tree, no non-model steps.
- `services/usage/context.ts`: `AsyncLocalStorage` already carries run, project and step
  through the whole pipeline.
- `logTiming`: step durations, but only in the server log.
- Gap: the loss reviewer, reply checker and design reviewers (`services/verify/loss-review.ts`,
  `reply-check.ts`, `visual-review.ts`) never call `recordModelCall`, so their tokens and cost
  appear nowhere today.

## How it is organised

```
Session = one project
  Turn = one agent run (or a repair, canvas edit, prebuild, design pick)
    Step            router, planning, generation, edit, ...
      Screen        one per screen in a build
        Model call  agent, model, tokens, latency, input, output
        Check       parse, policy, tsc, render, responsive
        Browser     Chromium: launch, page load, measure, flow step, screenshot
        Database    project, chat and version reads and writes
        Photo       one generated photo
```

Every row in that tree is a **span** with a parent.

## Capture

1. **Model calls, at the one place they all pass through.** `createClient` in
   `services/agent/config.ts` builds the only `fetch` the gateway client uses. A `traceFetch`
   wrapper there (`limitFetch(modelCalls, traceFetch(messagesFetch()), …)`) sees the exact
   messages, tools and settings sent, and the reply with usage, cost, tool calls and finish
   reason, streamed or not. SDK retries and failed attempts show up as their own spans.
   - Recorded: time waiting for a model slot, time to first token, total time.
   - Agent names are not in the HTTP request, so the `runAgent` call sites go through one small
     helper that puts the name in the context.
2. **Steps and checks.** A `span(name, fn)` helper, used by `step()` in `execute.ts`, the
   screen builder and the other entry points (repair, canvas edit, fix device error, prebuild,
   design pick). Gate timings and diagnostics come from the verdict `runChange` already has.
3. **What each step does.** A static map of span name to one plain sentence, plus a recorded
   result where there is one (router's decision, files changed, why a check failed, the person's
   message on the turn).

## Queue

In process, not Redis and not a database queue: enqueueing must not itself need a round trip.

- The pipeline only pushes an object onto an array. No `await`, no serialising.
- One background writer flushes every 2 s or 200 spans: serialise, gzip (async), batch insert.
- Capped by size (about 50 MB, the VPS has 4 GB). Over the cap the oldest entries are dropped
  and counted; the count is shown in the admin page.
- Every tracing call is wrapped so an error in it is logged and swallowed.
- Flushed on SIGTERM, with a short time limit. A crash loses the last few seconds.
- `AGENT_TRACING=off` turns it all off.

Billing stays on `llm_usage` and does not read traces, so a dropped span never affects credits.

## Storage

New Drizzle migration; both tables also go in `db/sql/zz-row-level-security.sql`.

- `agent_spans`: id, project_id, turn_id, parent_id, kind, name, status, error, started_at,
  duration_ms, queue_ms, first_token_ms, model, input / output / cached / reasoning tokens,
  cost_inr, attempt, finish_reason, attrs (jsonb), content hashes.
- `trace_blobs`: hash, gzipped content, last_used_at. Instructions, tool schemas and each message
  are stored once by hash. The coder's instructions alone are about 100,000 characters, and
  repair rounds resend the whole conversation.
- No foreign key to `agent_runs`: runs are deleted after 2 days.
- Kept: content 14 days, span rows 90 days.
- Content includes what people typed and their app code. Strings that look like API keys are
  masked before storing.

## Admin API and pages

Behind `requireUser` + `requireAdmin` (`ADMIN_EMAILS`), like native packages.

| Route | Returns |
|---|---|
| `GET /api/admin/traces/sessions` | Projects with traces: owner, turns, tokens, cost, errors, last activity (paged, searchable) |
| `GET /api/admin/traces/sessions/:projectId` | Turns and their span trees, without content |
| `GET /api/admin/traces/spans/:spanId` | One span's input, output and tool calls |
| `GET /api/admin/traces/stats` | By agent and model: calls, p50 / p95 latency, tokens, cost, cache hit rate, retries, failures |

- `/admin/traces`: session list and the stats table.
- `/admin/traces/[projectId]`: turns on the left, the span tree with a time waterfall in the
  middle, the selected span's input, output and metadata on the right. Each turn shows total
  time, tokens, cost and its slowest step.

## Phases

| Phase | Work | Done when |
|---|---|---|
| 1 | Tables, queue, `traceFetch`, agent names | A local build's model spans match its `llm_usage` rows in count and tokens (reviewer calls extra) |
| 2 | Step, screen and check spans; prebuild, repair, canvas edit | One build and one edit each form a complete tree |
| 3 | Admin API and the two pages | Both can be read end to end in the browser |
| 4 | Stats, retention, docs (architecture, walkthrough, API reference) | Old content is pruned; `test`, `lint`, `build` pass |

Tests: the queue (cap, drop, failing database), `traceFetch` (streamed, non-streamed, error;
the response reaches the caller unchanged), context nesting with parallel screens, admin routes
refusing non-admins.

## Not chosen

- **Langfuse or a similar product:** self-hosting adds several services to a 4 GB VPS, and the
  hosted version sends people's prompts to a third party.
- **The Agents SDK's own tracing** (turned off in `config.ts`): it would miss the steps and
  checks that are not SDK calls.
