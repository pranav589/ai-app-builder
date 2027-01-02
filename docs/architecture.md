# Architecture

This document describes the system architecture of **Tendril** — a Lovable/v0-style
builder that turns a text prompt into a real Expo/React Native mobile app, with live
browser preview, canvas-based visual editing, QR-to-phone preview via Expo Go, a
Code tab with diffs/versions, and an optional "Connect Backend" step that provisions
a real Postgres/Auth/Storage backend via **Supabase** project of their own (the platform's database, object storage and sign-in are on
Supabase too).

A companion document, [`codebase-walkthrough.md`](./codebase-walkthrough.md), is a
file-by-file, flow-by-flow tour intended for someone who hasn't read this codebase
before. This document instead focuses on the *shape* of the system: the major
subsystems, how they fit together, and the design decisions behind them.

**Path shorthand used in these docs.** The repo is an npm-workspaces monorepo (`frontend/`, `backend/`,
`shared/`), but this document and the walkthrough often write paths the way the code imports them:

| Written as | Means |
|---|---|
| `lib/<x>` (backend context) | `backend/src/services/<x>`: the `@/lib/*` TypeScript alias in `backend/tsconfig.json` points at `src/services/*`. So `lib/agent/execute.ts` is `backend/src/services/agent/execute.ts`. |
| `@app/shared/<x>`, or `shared/<x>` | The `shared/` workspace (pure TypeScript: manifest, verify types, app-runtime data model, design presets, preview protocol). Some modules that older text calls `lib/manifest/**`, `lib/app-runtime/**`, `lib/preview/**` or `shared/image-library/categories.ts` now live here. |
| `frontend/lib/*`, `frontend/components/*` | Frontend only. Never imported by the backend. |
| `scripts/<x>`, `vendor/type-bundle`, `eval/` | `backend/scripts/`, `backend/vendor/type-bundle/`, `backend/eval/` (the preview-runtime build script is `frontend/scripts/build-preview.mjs`). |
| `app/api/**/route.ts` | Historical: the HTTP routes used to be Next.js route handlers. They are now Express routes in `backend/src/routes/*.routes.ts` and controllers in `backend/src/controllers/*.controller.ts`, at the same `/api/...` URLs. |

An interactive version of this document (with rendered diagrams) was also published
as a Claude Artifact.

---

## 1. System overview

```mermaid
flowchart LR
    subgraph Frontend["Frontend (frontend/ :3000)"]
        UI["Workspace UI\n(components/workspace/**)"]
        Runtime["AppRuntimeProvider\n(Sucrase compile + iframes)"]
        ServerAPI["SSR Server Fetch\n(lib/server-api.ts)"]
    end

    subgraph Backend["Backend Express Service (backend/ :4000)"]
        Router["Express Routers\n(src/routes/**)"]
        Controller["Controllers\n(src/controllers/**)"]
        Services["Domain Services\n(src/services/**)"]
        Verify["Verified-code gateway\n(src/services/verify/**)"]
    end

    subgraph Shared["Shared Pure TS (@app/shared)"]
        Types["API & App Types\n(shared/api-types.ts, manifest, verify)"]
    end

    subgraph External
        AIModel["AI model\n(OpenAI-compatible gateway)"]
        Creator["Creators' Supabase projects\n(app backends)"]
        SupaAuth["Supabase Auth\n(password check)"]
        ImageKit["ImageKit + Cloudflare Workers AI\n(image library, AI images,\ntransforms, uploads)"]
    end

    DB[("Platform Postgres (Supabase)\nbackend/db/schema.ts")]
    Storage[("Object storage (Supabase)\nS3-compatible")]

    UI -- "HTTP / SSE" --> Router
    ServerAPI -- "HTTP (forwarding cookies)" --> Router
    Router --> Controller
    Controller --> Services
    Services --> Verify
    Verify -- "parse/policy/typecheck/render gates" --> Verify
    Services <--> AIModel
    Services <--> Creator
    Services --> SupaAuth
    Services <--> ImageKit
    Services <--> DB
    Services <--> Storage
    UI --> Runtime
    Runtime -- "postMessage" --> Frames["Sandboxed iframes\nrunning preview-runtime/"]
```

The core idea: **the AI never writes code directly into the project.** Every change —
whether from a chat message, a plan approval, or a tap-to-edit on the canvas — is
expressed as a `ChangeSet` and pushed through a verification pipeline (parse → policy
→ typecheck → render) with bounded automatic repair before it is committed as a new
version.

The architecture is cleanly separated into three npm workspaces:
- `frontend`: Pure Next.js UI layer (App Router), zero direct DB access. Client components communicate via `apiClient` (`NEXT_PUBLIC_API_URL`), and SSR pages fetch via `lib/server-api.ts`. `frontend/next.config.ts` also rewrites same-origin `/api/*` to the backend (`BACKEND_INTERNAL_URL`), so OAuth callbacks, webhooks, app-files URLs and the ZIP download keep working at the frontend's address.
- `backend`: Standalone Express 5 REST API running on port 4000 with a strict layered structure: `routes` → `controllers` → `services` → `db`.
- `shared`: Pure TypeScript code shared between frontend and backend without Node, React, or database dependencies.

---

## 2. Major subsystems

| Subsystem | Location | Responsibility |
|---|---|---|
| Pages (Next.js, SSR) | `frontend/app/page.tsx`, `app/workspace/[projectId]/page.tsx`, `app/p/[slug]/page.tsx` | Three routes. `/` is the marketing home with the prompt box (and the design picker popover) and the creator's project cards or the public gallery. `/workspace/:id` is `force-dynamic`: it fetches `GET /api/projects/:id/workspace` through `serverFetch` (forwarding the session cookie; a 401 redirects home, a miss is a 404) and hands `{ project, messages }` to `WorkspaceShell`. `/p/:slug` loads the public preview payload and runs the app in `PublicAppPlayer`. |
| Workspace UI | `frontend/components/workspace/**` | Chat, Canvas, Preview, Code, Changes, Versions panes, plus the dialogs (backend connect, GitHub push, publish, design, Expo connect) and the canvas element editor (`element-editor/`, including its image section) |
| Live status in the browser | `frontend/hooks/use-project-status-stream.ts` | One `EventSource` on `status-stream`, mounted once per workspace, so the build and web-deploy queries use `staleTime: Infinity` and refetch only on a change. A `{table}` event invalidates that table's query key, a `{resync}` event (and every reconnect after the first open) invalidates all three. Notifications are debounced: it waits for 300 ms of quiet, never more than 1 s, so one change that touches several rows refetches once |
| Client API & Query Layer | `frontend/lib/api-client.ts`, `frontend/components/query-provider.tsx` | React Query + Axios client for all client component data queries and mutations |
| Express API & Routing | `backend/src/routes/**`, `backend/src/controllers/**` | REST endpoints, authentication middleware, request validation, error formatting |
| Agent orchestrator | `backend/src/services/agent/**` | `execute.ts` (one run end to end), `router.ts` (fast classify), `api-gate.ts`, `planning.ts`, `generation.ts` (foundation + shell + per-screen build), `verified-edit.ts`, `repair.ts`, `backend-conversion.ts`, `run-store.ts` (DB mutex + SSE event log). The agents themselves are defined in `agents.ts` (§3a) |
| Agent plumbing | `agent/config.ts`, `agent/agents.ts`, `agent/tool-call-stream.ts`, `agent/protocol.ts` | Three model tiers from env, per-call retry, the tool-call stream accumulator, and the tagged-text parsers kept only as a fallback |
| API probe | `backend/src/services/api-probe/` | `safeGet` (SSRF-safe GET), `safeFeed` (the same for a WebSocket) and response sampling for the "use this public API" flow (§6) |
| Live feed module | `backend/src/services/app-project/live-feed.ts` | `@/live-feed`: `useLiveFeed` reads a public feed that keeps sending (WebSocket or server-sent events) |
| Map module | `backend/src/services/app-project/map.ts` | `@/map`: `MapView` with markers and a route, without a key: MapLibre on Android and in the preview, Apple Maps on iPhone |
| Design language | `shared/agent/default-design.ts`, `shared/agent/design-presets/`, `agent/design-pick.ts` | Default `design.md`, ten presets, and the one-shot preset picker run at project creation (§11) |
| Images | `backend/src/services/image-library/`, `backend/src/services/imagekit/`, `agent/seed-images.ts`, `/api/imagekit/*` | Curated seed-image library (Postgres full-text search over photos hosted on ImageKit) used when a build fills data, plus AI image generation, URL transforms and uploads for the canvas image editor (§9a) |
| Credits | `backend/src/services/credits/` | Prepaid credits: a minimum balance is checked before a run starts, and a successful run is charged its `llm_usage` cost × `CREDIT_MARGIN` (default 4), with repair calls and failed work (a screen that didn't build, an edit that never passed the checks) free, and a chat edit not billed for our own instructions having left the prompt cache. AI photos the gateway renders are charged too, a flat 1 credit each (`CREDITS_PER_IMAGE`): a build's seed photos as one `images` entry once none is left to render (the image worker adds them up), an editor image when it is made; Cloudflare's free allowance costs nothing. A generated app's Tendril AI is charged per call by cost × margin, whole credits at a time (`app_ai` entries, §Server side). Every change is a `credit_ledger` row; `users.credits` is the running balance (§9). Top-ups: `services/payments/` (Razorpay order, signed confirmation or webhook, one credit per payment id) |
| Usage metering | `backend/src/services/usage/` | One `llm_usage` row per model call: tokens, gateway cost, latency, tagged with run, step and screen (§9) |
| Live status | `backend/src/services/http/` | `sse.ts` framing and `project-events.ts`: one Postgres `LISTEN` connection fanned out to `status-stream` SSE clients (§8) |
| Verified-code gateway | `backend/src/services/verify/**` | `ChangeSet` application, gates, bounded repair, commit |
| App manifest | `shared/manifest/**` | Zod-validated structural model (screens/nav/collections) compiled deterministically into layout/nav/type files |
| Platform kit | `backend/src/services/app-project/kit.ts`, `kit-media.ts`, `kit-signature.ts`, `kit-tokens.ts` | Typed component vocabulary (`@/kit`) the AI is restricted to: primitives, image-led components, the focal patterns a home screen is built around (`kit/signature.tsx`), and design tokens (type scale, shadows, gradients). The one slice a project owns is `kit/style.ts` (type scale, radii, control heights): per-app restyling without touching the shared kit |
| Fonts | `shared/app-project/fonts.ts`, generated `fonts/index.ts` | Eight curated font pairings (`@expo-google-fonts/*`), chosen by the planner by app category and shown on the plan card, loaded by the kit's type scale on device and via `@font-face` in the preview |
| Motion kit | `backend/src/services/app-project/motion.ts`, `platform-kits.ts` | Animation primitives (`@/motion`) on Reanimated 4 + gesture-handler 3, scaled to a per-app motion level |
| Animation module | `shared/animation/catalog.ts`, `backend/src/services/app-project/animation.ts` | Curated Lottie illustrations (`@/animation`), picked by name from a catalog the prompts list and the typechecker enforces |
| Reminders module | `backend/src/services/app-project/notifications.ts`, `notification-config.ts` | Local notifications (`@/notifications`): the root layout schedules each collection with a `reminder` rule and the module keeps the phone matching |
| Formatting module | `backend/src/services/app-project/format.ts` | Shared date, money and name helpers (`@/format`), so every screen formats the same way |
| Preview runtime | `frontend/preview-runtime/` + `shared/preview/**` | Sandboxed iframe runtime: expo-router over the compiled files, RN/Expo shims, element inspector |
| Device preview | `backend/src/services/device/**` | One shared phone runtime per platform, the project's code compiled per file and pushed to open phones, QR-to-Expo-Go or the Tendril app |
| Project Export (ZIP & GitHub) | `backend/src/services/github/**`, `backend/src/services/app-project/zip-export.ts` | Exports runnable Expo project as ZIP or pushes directly to GitHub with real-time SSE progress |
| Backend integration | `backend/src/services/app-backend/**` (neutral core + one folder per provider), `shared/app-backend/providers.ts`, `frontend/lib/backend/**` | Connects a project to a real Postgres/Auth/Storage backend on a pluggable provider (Supabase today) |
| Integrations | `backend/src/services/integrations/`, `/api/integrations`, `frontend/app/integrations` | One account-level view over the existing connections (GitHub, Expo, Supabase): which are linked, to which account, and which projects use each, plus disconnect. It owns no tables; connecting still runs through each service's own flow, which returns to `/integrations` when started there (`connectReturnUrl` in `services/frontend-url.ts`) |
| Platform identity | `backend/src/services/identity/**` | The builder's own sign-in behind an `IdentityProvider` interface (Supabase Auth password check + our own session table) |
| Versioning | `backend/src/services/versions/**` | Snapshot store, diffing, restore |
| Persistence | `backend/db/**` | Drizzle schema + hand-applied SQL for non-drizzle-managed tables; the platform database is Supabase Postgres (see §9) |

---

## 3. Request flow: "build an app from a prompt"

```mermaid
sequenceDiagram
    participant U as User (browser)
    participant W as Workspace UI
    participant API as Agent endpoint (POST /api/projects/ID/agent)
    participant Run as run-store (DB mutex + agent_events)
    participant Ex as execute.ts
    participant R as Router agent
    participant P as Planner agent
    participant G as generation.ts
    participant C as Verified coder
    participant V as verify/run.ts (gates)
    participant S as versions/store.ts

    Note over U,W: Project creation: prompt + files saved, Design picker agent<br/>chooses a design preset (or the upload is used)
    U->>W: submit prompt (or chat message)
    W->>API: {action: "start" | "message"}
    API->>Run: openRun(projectId), fails with 409 if one is live
    API->>Ex: queued run, dispatcher starts executeRun() when a slot is free; response streams the run's events
    opt app already has built screens
        Ex->>R: classify(message, manifest, chat)
        R-->>Ex: question / theme / edit = handled (answer, theme tokens, or one verified edit)
    end
    Ex->>Ex: API gate: probe API URLs in the message (not handled only)
    Ex->>P: planning prompt (+ real API samples)
    P-->>W: streamed plan text + propose_plan tool call (SSE)
    opt new app: plan waits for approval
        Ex-)G: prebuild: foundation + shell start in the background (prebuild.ts)
    end
    U->>W: approve plan
    W->>API: {action: "approve"}
    API->>Ex: executeRun(task = generate)
    par foundation, shell (parallel)
        Ex->>G: Foundation agent: themes, schema, seeds (3 calls)
    and
        Ex->>G: App shell agent: layouts + shared components
    end
    G->>C: lead screen first (sets the visual reference)
    loop remaining screens, up to AI_SCREEN_CONCURRENCY (default 3) at a time
        G->>V: runChange(ChangeSet from coder)
        V->>V: gates: parse > policy > typecheck > render
        alt a gate fails
            V->>C: repair prompt with diagnostics (<=3 rounds)
        end
        V-->>G: committed workspace
    end
    G->>S: commitSnapshot() + syncBackendSchema()
    S-->>W: SSE: done, new preview_screens
    W->>W: AppRuntimeProvider recompiles + re-renders iframes
    Ex->>Ex: updatePhones() sends the edit to open phones
```

The `task` an agent run executes is one of `plan` (router, API gate, planner, then a targeted edit or an approval), `generate` (build from the approved plan) or `backend` (provision and convert). `agent.service.ts` picks it from the action and the project's phase (see `docs/api-reference.md`, "Agent").

### 3a. The agents

A one-page picture of the whole flow (intake, pre-flight, the agents, the gates, results) is in [`agent-architecture.png`](./agent-architecture.png); its editable source is [`agent-architecture.excalidraw`](./agent-architecture.excalidraw) (open it at excalidraw.com or in the Excalidraw VS Code extension).

Every model-backed step is an `@openai/agents` `Agent` configured in `backend/src/services/agent/agents.ts` (plus `verify/coder.ts` and `verify/conversion-coder.ts`). They talk to one OpenAI-compatible gateway (`AI_BASE_URL`, `AI_API_KEY`) in chat-completions form, so there is no Responses API. **Prompt caching:** the gateway caches only on its Anthropic-native `/messages` endpoint (its `/chat/completions` ignores `cache_control`, and drops a system prompt sent as content parts). So the OpenAI client gets a custom `fetch` (`agent/messages-api.ts`) that sends every Claude (`anthropic/*`) chat call to `/messages` instead, with cache breakpoints on the last tool, the instructions, the head of a first message sent in parts, and the last message, and turns the reply (plain or streamed) back into chat-completions form, keeping the gateway's INR `cost` fields. The agents, `ToolCallStreamAccumulator` and usage recording don't know the difference. Measured: the coder's ~31k-token instructions and tools cost ~12x less from the second call on (`llm_usage.cached_tokens`). A new screen's prompt (`verifiedNewScreenPrompt`) is sent in two parts: a head every screen of the build shares (screen list, hooks, components, the ~30k-character design document, flows) and the screen's own brief (data model with its seed examples, style reference, layout, exemplar), so screens after the first read the head from the cache too. The data model sits in the brief because its seed records land mid-build. `AI_MESSAGES_API=off` goes back to `/chat/completions`. Three model tiers are chosen by env (`agent/config.ts`):

| Tier | Env | Falls back to | Used by |
|---|---|---|---|
| main | `AI_MODEL` (required) | none | Planner, App shell |
| fast | `AI_MODEL_FAST` | main | Router, Design picker, Plan fixer, Foundation, Code fixer, Backend conversion coder |
| coder | `AI_MODEL_CODER` | main | Verified coder |
| strong | `AI_MODEL_STRONG` | coder | Verified coder, once a change has failed two attempts, and from the second fix round of a broken feature |

`AI_REASONING_EFFORT` (`none` … `high`, default `low`) caps hidden reasoning, which was the largest share of time-to-first-token; `AI_REASONING_EFFORT_PLANNER` and `AI_REASONING_EFFORT_CODER` set it for one of them alone. `AI_TOOL_CALLING=off` attaches no tools at all and is a debugging kill switch only, not a working fallback. `AI_SCREEN_CONCURRENCY` (1 to 6, default 3) sets how many screens of one build are written at once; builds share the model-call and check capacity with everyone else's edits on a lower priority (see the run queue below).

| Agent | Tier, max tokens | Tools (what each does) | Job, and where it runs |
|---|---|---|---|
| **Router** | fast, 800 | `classify` (picks one route: `question`, `edit`, `theme`, `add_screen`, `structure`, `integration`, `unsupported`) | First step of a `plan` run, only when the app already has built screens. A selected screen/element or an answer to a pending edit question skips it. `edit` runs one verified edit (a change to who may see or change records is one too: the planner has nothing to add to it and costs more), `theme` applies tokens with no screen rebuilt, `question`/`integration`/`unsupported` answer in chat, `add_screen`/`structure`/unsure fall through to the planner. `router.ts` |
| **Planner** | main, 16000 | `propose_plan` (the `AppPlan`: screens, nav, data, design direction, user flows), `request_edit` (`targets` + `instruction`, for a small change), `approve_build` | Talks with the user, streaming prose and tool calls together (via `ToolCallStreamAccumulator`). May ask once whether the person has a public API. `planning.ts` |
| **Plan fixer** | fast, 16000 | `submit_fix` (the corrected plan) | Only when the Planner's plan fails validation, or its `server` part (AI, keyed APIs) is malformed beyond unclosed brackets (`serverIssues`), which used to be dropped in silence. Hands a corrected `AppPlan` back to the planning flow. It gets the planner's flow rules (`FLOW_RULES`), so it keeps the plan's user flows, or writes them when they were cut off. `planning.ts` |
| **Design picker** | fast, 300 | `pick_design` (one of ten presets) | Once, at project creation (`projects/create-project.ts`), not inside a run. Skipped when the creator uploaded a `design.md`. A failed call falls back to the default design. |
| **Design system (foundation)** | fast, 12000 | `set_foundation` (themes, motion level, data model) | For a new app, as soon as its plan card is shown (the prebuild, below); otherwise after approval. In three calls (`themes`, `schema`, `seeds`) that run in parallel with the shell. Images for seed records are then filled from the image library. `generation.ts` |
| **App shell** | main, 24000 | `write_file` | After approval, in parallel with foundation: the app's shared components only. Layouts are compiled from the manifest, so a navigation change with the same design makes no shell call. `generation.ts` |
| **Verified coder** | coder, 12000 for a new screen, 24000 for an edit | `write_file`, `edit_file` (hunks), `delete_file`, `patch_manifest` (JSON patch to the manifest), `ask_question` | Writes every screen, every edit and add_screen, every runtime-crash repair, and every repair round after a gate failure. Called non-streaming and stopped after its first tool batch; its output is a `ChangeSet`, never written to the project directly. It has two prompts (`verify/prompts.ts`): a new screen (`screenCoderAdapter`) gets one about a third shorter, without how to change the data model or the manifest, with only `write_file`, `edit_file` and `report_change`, and with the rules for reminders, payments, animations and the like only when the plan or data model calls for them (`appFeatureRules`); everything else gets the full one (`coderAdapter`). A repair stays in its run's conversation, so it keeps that run's prompt and cache. `verify/coder.ts` |
| **Code fixer** | fast, 16000 | `write_file`, `edit_file` | Only fixes problems found in the AI-written shell files (the `shell-fix` step), returning changed lines as hunks. Screens are not repaired by it. Once the data model exists, newly written shared components are also type-checked (`typecheckComponents`); one whose type errors the fixer can't clear is dropped before any screen is built on it. `generation.ts` |
| **Backend conversion coder** | fast, 12000 | same tools as the Verified coder | On Connect and Disconnect backend: rewrites data-layer files (stores to Axios + React Query, or back) through the same change gateway, with an extra `uiFreezeGate` (§6). |

Not agents, but part of the same flow: the **API gate** (`api-gate.ts`, no model call), the **theme edit** (`theme-edit.ts`) and **canvas edits** (`canvas-edit.ts` + the codemod engine, which change code with AST transforms and no model call at all).

**Calling convention.** Agents that only need tool calls use `runWithTools` (non-streaming; the `ToolCallLog` is whatever each inert tool recorded). The Planner uses `streamTextWithTools`, because its prose streams to the chat while its tool call arrives in the same reply; the gateway resends a tool's full name on every streamed chunk, which corrupts the SDK's own accumulator, so `ToolCallStreamAccumulator` rebuilds the calls from the raw chunks. Every call retries up to 3 times: a failure before any output waits `1.5 s × attempt`, and a reply cut off by the output budget (`finish_reason=length`) is retried with reasoning off and 1.5× the tokens (capped at 32000). **The gateway is always asked to stream** a Claude call, and `messagesFetch` puts the reply back together (`collectStream`) for a caller that wants it whole: a request that isn't streamed gets an empty 500 after about 30 s of generating, which used to fail every edit of several screens, while a streamed one ran 97 s and 24,000 tokens. A coder reply that hits its own token limit is thrown away (its finished files are only half the change), not billed, and retried with a "compact" nudge (up to 2 times), as is one that looks cut off by the gateway (models other than Claude), and a gateway outage uses longer waits (`verify/retry.ts`). Every successful call is recorded in `llm_usage` (§9).

Key properties of this flow:

- **One run per project at a time.** `lib/agent/run-store.ts` enforces this with a
  DB-level partial unique index, not just in-memory state — so it is safe across
  server instances and restarts.
- **Agent runs wait in a Postgres queue and start while there is memory for them.** `handleAgentAction` opens the
  run as `queued` and wakes the dispatcher (`lib/agent/dispatcher.ts`), which claims waiting runs oldest
  first (`claimQueuedRuns`: `for update skip locked`, so two servers never take the same run) and calls
  `executeRun` for each. A run mostly waits on the model, and the heavy work has fixed pools of its own (the verify
  gates' `VERIFY_CONCURRENCY`, below, and the model-call cap), so free memory decides how many run: `runSlots` lets a
  run start only if `AGENT_MIN_FREE_MB` (default 800) stays free after it, holding 200 MB for each run in its first
  minute (its memory shows up after it starts), up to a ceiling of `AGENT_MAX_RUNS` (default 10) per process. One run
  may always start when none is running. All model calls share one cap, `AI_MAX_CONCURRENT_CALLS` (default 16;
  the gateway answered 12 at once and returned 429s at 24, measured 2026-12-26): `limitFetch` (`lib/limiter.ts`) wraps
  the OpenAI client's fetch in `agent/config.ts` and holds a slot until a streamed reply ends. **Builds yield to people waiting:** a build's calls (the `generation` step, and the early foundation while a plan awaits approval) carry `background` in the usage context (`usage/context.ts`). They may use at most three quarters of the call slots, and a waiting edit, router or planner call is served before them, so a few big builds never hold up someone's quick change. The same way, `verifyChange` lets a build's checks through at most `2 × VERIFY_CONCURRENCY` at a time across all builds, while an edit's check is not held back. A plan builds at most 20 screens (`MAX_SCREENS`), `AI_SCREEN_CONCURRENCY` at a time. The dispatcher is woken when a run opens or
  finishes and polls every 2 s besides. While a run waits, its SSE stream shows how many requests are ahead
  of it. No Redis: the `agent_runs` table is the queue. A restart keeps the runs still waiting (nothing has
  been spent on them) and the next server starts them; runs that were already executing are ended with
  Retry, as before. A queued run older than 15 minutes is not started and expires.
  The `[mem]` line `ops/memory-watch.ts` logs each minute carries the queue (runs running and waiting, and `cap`,
  how many could run now), model calls (running and waiting for the cap) and verify load (running, finished per
  minute, p90 and max time): sustained waiting runs with a low `cap`, waiting model calls or a verify p90 far above
  ~10 s are the signal to raise the caps on a bigger box or add a second worker.
- **A new app's foundation starts before "Approve".** When the planner leaves a new app's plan waiting for
  approval, `prebuildFoundation` (`generation.ts`) starts its themes, data model (with seeds) and shell in the
  background, outside the run queue. Approving the same plan (same plan, design doc and packages) picks them up
  where they are, which takes the foundation's 10-30 s off the wait; any other plan builds as before. The prebuild's
  model calls are recorded under their own id and moved onto the build run, so they are billed with it; a plan that
  is never approved costs the platform those few calls. In memory only (`agent/prebuild.ts`), so a restart loses
  just the head start.
- **Progress streams over SSE**, backed by an `agent_events` table rather than a raw
  in-memory stream, so a client reconnect (or a page it opens from a second tab)
  can resume mid-run. With the inline runner, a flush wakes the SSE follower in-process
  instead of it waiting for its next poll.
- **The phone runs every project on one shared runtime: no Metro, no export per project.**
  `npm run device:runtime` builds one Expo development bundle per platform (`services/device/runtime/build.ts`):
  React Native, Expo, every shared-install package, React Refresh and a small module loader
  (`runtime/entry.ts`). Its version is a hash of its source files, which says when it has to be rebuilt; phones know
  it by a hash of the built bundles (`readyRuntime`), so they download each build once and never run an old bundle with
  a newer build's files. It has to be rebuilt on the server after `device:deps` changes; until it exists the QR dialog says the phone preview isn't
  set up (`reason: "no_runtime"`).
  - **The manifest points at it** (`buildRuntimeDeviceManifest`, launch asset `runtime-<version>-<platform>`), and on
    start it fetches the project's code from `GET /api/device/:id/modules`. Each file is compiled on its own on the
    server (`runtime/compile-core.ts`: React Refresh's signatures first, from the source as written, then babel-preset-expo, the worklets plugin, the React Compiler when app.json turns it on),
    cached by content hash in memory and on disk (`.device/_cache/runtime-modules/`, pruned after 30 days), about 1 ms warm.
    Compiling runs in a worker thread (`compile-worker.ts`, posted to by `compile.ts`; `scripts/build.mjs` emits
    `dist/compile-worker.js`): a project's first compile takes several seconds, which on the main thread stalled every
    request, and the disk cache makes the first catch-up after a restart about 1 s instead of 7-9 s. The loader evaluates the CommonJS modules, builds expo-router's route
    context from `app/`, and renders `ExpoRoot`. Measured on a real phone: about 2 s from scan to app with the runtime
    cached. An import the runtime doesn't hold only logs `device-runtime missing` (a survey of all 94 apps found none).
  - **Each phone is on a revision** (`runtime/live.ts`): the content hash of one platform's modules plus app.json. The
    modules route answers `{rev, modules}`, and the server keeps the last 64 revisions in memory. The phone says
    `{type:"have", rev}` on the `/live` socket after it loads and whenever the socket reopens.
  - **Edits**: anything that changes a project's files (a run, repair, canvas edit, theme switch, version restore,
    backend connect/disconnect, GitHub pull) calls `updatePhones` (`device.service.ts`), debounced 150 ms. For each
    connected phone that has loaded, it sends what takes that phone from its own revision to the current one:
    `{type:"modules", rev, changed, removed}`. The phone re-runs the changed modules up to the nearest module that
    exports only components, then calls React Refresh, so state is kept. A new or removed route, an app.json change or
    a revision the server no longer has (it restarted with different code) sends `{type:"reload"}` instead. Updates to
    one project run one at a time, so a phone can't get older code after newer.
  - **A phone that was away** (backgrounded, offline, the server restarted) reconnects, says its revision, and gets
    the same diff (`catchUpPhone`). Nothing has to stay open: not the project's page, not the dialog.
  - **One runtime for Expo Go and the Tendril app.** It also holds the packages only the Tendril app has native code
    for; its package table requires each one on first use, so Expo Go never loads them, and an app that imports one is
    opened in the Tendril app (whose expo-updates caches the runtime the same way). The manifest then carries the
    Tendril app version and Expo project id; an app opened in the wrong one shows which app to get.
  - **A file that doesn't compile** becomes a module that throws its Babel error when it runs, so the app opens and the
    phone shows and reports that error when the screen is reached.
  - The phone also reports its own errors (`device-errors.js`, from `live-entry.ts`, which the runtime entry inlines):
    uncaught and boundary-caught errors go to `POST /api/device/:id/errors` (public like the manifest, own 16 KB body
    limit, 60 reports a minute per project). They are stored deduped in `device_errors` and shown in the phone
    dialog; "Fix this error" sends one to the same repair path as a preview crash (free, gated), at most twice per error.
  - Phones and revisions live in one process, like agent runs. `expo export` is still used, but only to build the
    runtime itself, the Tendril app's home screen (`tendril-shell.ts`) and the store builds (EAS).
- **Apps Expo Go can't run open in the Tendril app.** Expo Go's native side is fixed: push on Android, audio that plays on in
  the background and similar aren't in it. The Tendril app ("Tendril Preview", Android only for now) is one Expo development build with
  every optional native package built in, shared by all projects; it loads the same manifest and runtime.
  - **One list decides.** `OPTIONAL_PACKAGES` in `shared/app-project/prune.ts` marks the packages that need it, and everything asks
    `needsTendrilApp(files)`. Every other app stays on Expo Go.
  - **Its versions come from that same list** (`services/device/tendril-app.ts`, `backend/scripts/tendril-app.ts`), so the native side
    matches what projects are bundled with. A native change or an Expo upgrade means raising `TENDRIL_APP.version`, building and
    uploading the app, and only then deploying the server, which asks phones for that version.
  - **It carries the native catalog too** (`EXPO_GO_PACKAGES`, since version 2), so catalog packages run for real there. The manifest asks for the oldest app that has what the project uses (`tendrilAppNeeded`: 1, or 2 with a catalog package). The APK is stored through `RELEASES_*` when set, a bucket separate from the app files, since Supabase objects stop at 50 MB.
  - **Its home screen is a JavaScript app too** (version 3): `backend/tendril-shell/` is exported and stored like a project but at a fixed address (`/api/device/tendril-shell/manifest`), and the patched launcher opens it on every start, so scanner, history and settings change without a new APK. It talks to the native side only through the small `TendrilHost` module. A project link that starts the app lands on the home screen first; `app/+native-intent.tsx` opens the project from it instead of letting Expo Router show "Unmatched Route". The old native home stays as the fallback when the address can't be reached.
  - **Community libraries** (version 5): vision-camera, mmkv, ble-plx, image-crop-picker and vector-icons are built in (`COMMUNITY_PACKAGES`), and the release workflow opens a probe project that imports every released package on an emulator before it uploads a build; `/admin/native-packages` is where an admin approves what the gate held back.
  - **It grows by itself** (version 5 and later): a native package asked for in chat that no Tendril app has is queued (`native_package_requests`) and checked against a gate (downloads, age, licence, no config plugin, not deprecated); a package that passes is approved, any other waits for an admin. Approved packages are batched into one build a day: the server sends a `repository_dispatch` to GitHub, `.github/workflows/tendril-app.yml` builds the app on Expo (the same signing key), starts it on an emulator, uploads it and calls `/api/native-releases/callback`, which marks the packages `released`. A build that never reports back times out after 3 hours, and the projects using a released package are told in their chat. Released packages extend the native catalog from the database (`services/native-releases/catalog.ts`), and phones update themselves to the new app.
  - **It updates itself** (version 4): the shell asks `/api/device/tendril-app/latest` and `TendrilHost.installUpdate` downloads the APK, checks its SHA-256 and passes it to Android's `PackageInstaller`; the person confirms once. Apps older than 4 are reinstalled from the link in the QR dialog.
  - **The QR code is a web page** (`GET /api/device/:id/open`), so one scan works whether or not the app is installed.
  - **Wrong or old app**: the manifest carries the version needed, and the device entry shows a message instead of loading code whose native
    parts are missing.
  - **Expo's launcher is patched** (`backend/tendril-app/patches/`): it opened a stored build before expo-updates was ready, lost a tapped
    notification when Android had closed the app, and had a home screen for developers. Check the patch on every Expo upgrade.
  - **Notifications carry their project** (`extra.deviceProject`), so a tap opens the project it came from (`backend/tendril-app/plugin.js`).

---

## 4. The verified-code pipeline

```mermaid
flowchart TD
    Start["Model proposes a ChangeSet\n(lib/verify/coder.ts)"] --> Parse
    Parse["Parse gate\n(syntax, file shape)"] -->|pass| Rules
    Parse -->|fail| Repair
    Rules["Policy and typecheck gates, reported together\n(ownership, allowed imports, line-count rules;\nreal tsc LanguageService vs vendor/type-bundle)"] -->|pass| Render
    Rules -->|fail| Repair
    Render["Render gate\n(headless jsdom mount of the actual preview bundle)"] -->|pass| Responsive
    Render -->|fail| Repair
    Responsive["Responsive gate\n(layout in Chromium at three phone setups)"] -->|pass| Commit
    Responsive -->|fail| Repair
    Repair["Repair prompt\n(<=3 rounds, feeds diagnostics back to model)"] -->|retry| Parse
    Repair -->|exhausted| Fail["Run fails / falls back\n(generation-guard keeps last good screen)"]
    Commit["commitSnapshot()\nlib/versions/store.ts\n(also prunes package.json/app.json\nto packages actually imported)"] --> Done["New app_snapshots row,\nprojects.preview_screens updated"]
```

Why this exists: earlier versions of this product let the model write files directly
into the project. That produced apps that looked right in the chat transcript but
crashed in the actual preview (bad imports, type errors, or runtime exceptions in
React Native-specific code the model doesn't reliably know). The verified-code engine
closes that gap by gating every change against the *real* toolchain — a real
TypeScript compiler, and a real mount of the real preview bundle — before it's ever
shown to the user as "done."

How the gates actually run (`verify/pipeline.ts`, `verify/run.ts`):

- **Fixed order, first failing step stops.** `STEPS = [[parse], [policy, typecheck], [render], [responsive]]`; a failing step ends the attempt and its diagnostics go into the repair prompt. Policy and typecheck are cheap and find different things, so both report before a repair is spent. A caller can append `extraGates` (the backend conversion adds `uiFreezeGate`). Before any gate, `applyChangeSet` can itself reject the change (a bad patch, a path the AI doesn't own), reported under gate `manifest` or `policy`.
- **Scoped to what changed.** Gates receive `changed` and a `base` workspace, so a project with older files that predate a rule isn't blocked by problems an edit didn't cause. Several rules only block a file for *adding* a violation (`data_layer_boundary`, `missing_loading_state`).
- **Policy gate rules** (`gates/policy.ts`, `data-boundary.ts`, `loading-state.ts`): `import_not_allowed` / `import_not_resolved` (only `ALLOWED_PACKAGES`, `@/kit`, `@/motion` and the project's own files), `missing_default_export`, `network` (`fetch` only inside `hooks/`; `XMLHttpRequest` and `WebSocket` nowhere), `eval`, `literal_color` (hard-coded colors instead of theme tokens: an error only when the edit *adds* one, otherwise a warning), `animated_layout_prop` (a warning), `reanimated_deps` (see below), `data_layer_boundary` (screens and components import hooks, never stores, `seed.json`, `@/lib/api`, `axios` or React Query) `dead_control` (`dead-control.ts`: a switch, choice or field whose local state nothing reads but the control itself, so using it changes nothing), `identity_by_name` and `record_id_case` (`record-identity.ts`: a record taken as the signed-in person's own because the names match, or an id whose case is changed) and `missing_loading_state` (a screen that reads a data hook's `items`/`item` must also read its `isLoading`, so only the records' area shows a skeleton; the plain case, one hook and one `ListScreen`, is filled in without the model by `withListLoading`, and a further hook in a file that already shows a loading state is only a warning), and the screen-anatomy rules of `gates/layout.ts` (`layout_list`, `layout_scroll`, `layout_map`, `layout_absolute`, `layout_root`, `layout_footer`, `layout_backdrop`, `layout_keyboard`: a TypeScript-AST check that a screen is a fixed header, one scrolling body, a fixed footer and floating controls built from `Screen`/`ListScreen`; see the walkthrough, §8 rule 9). The jsdom render gate does no layout, so these structural rules are what keep a title from scrolling away with its list; the render gate also turns React Native's nested-VirtualizedList warning into an error as a backstop.
- **Typecheck** uses a warm TypeScript `LanguageService` per project key against `backend/vendor/type-bundle` (the exact package versions an export ships). It runs in a `worker_threads` worker (`typecheck-worker.ts`, logic in `typecheck-core.ts`; `scripts/build.mjs` emits `dist/typecheck-worker.js`, deploy it beside `dist/index.js`), because a check is synchronous and a project's first one takes over a second: on the API's main thread it froze every user's requests and streams meanwhile. **Render** mounts the real preview bundle in a shared headless jsdom window, in a separate worker process (below); a run that made server calls drops the window afterwards so React Query's cache can't leak between apps. A screen that reads its route params is opened with the first sample record of every collection (collections its code names first), then with an id that doesn't exist, so a detail screen is checked in its found state and not only as "not found". Besides crashes (`render_error`, and `press_error` when a simulated tap throws) it reports `blank_screen` (a screen that rendered nothing visible) and `bundle_load` (the preview bundle itself failed to load).
- **Checks overlap, bounded per gate.** `verifyChange` takes no lock: each heavy gate bounds itself, so one change can be type-checked while another renders. Inside each gate, `VERIFY_CONCURRENCY` (default 2, `gates/concurrency.ts`) sets the width: that many type-check worker threads (a project always uses the same one, so its warm LanguageService is reused), render worker processes (a check goes to the one with the shortest line) and responsive checks in the shared browser. Each slot costs memory (another checker thread, render process and browser page), so 2 fits the 3.7 GB VPS. Measured with `scripts/verify-load.ts` (8 projects at once, 12-core dev machine): 14.6 checks a minute at width 1, 22.9 at width 2; the old single lock did ~9.6 with 4 projects. Width 3 added nothing on that machine.
- **The responsive gate looks at the layout in a real browser** (`gates/responsive.ts`, after the render gate). jsdom has no layout, so an overflowing card, a clipped title or a button under the status bar passes the render gate. This gate opens the changed screens in Chromium (`playwright-core`, one warm browser, one build at a time) on the same preview bundle, at three phone setups (360 Android, iPhone SE, and iPhone 16 at a large text size; there is no plain iPhone 16, since the large-text one finds everything it would and the time budget used to run out before it), with the preview bridge answered by the same in-memory backend as the render gate (`render-host.ts`, shared by both). An in-page script (`responsive-measure.ts`) reports `responsive_overflow` (reaches past the screen edge, outside a horizontal scroller), `responsive_clipped` (text cut by an ancestor with hidden overflow, not `numberOfLines`), `responsive_overlap` (text mostly hidden behind a box in the same scroller; content on a pager's off-screen, `aria-hidden` page, such as another top tab, is not measured), `responsive_broken_word` (a word split across two lines) `responsive_under_bar` (something that cannot scroll away inside the status bar or home indicator area) and `responsive_under_fab` (a row's own control mostly under the floating add button). Text cut by 6 points or less, and only at the large text size, is a warning (`isMinor`). Only a problem the edit added blocks: when the workspace has problems, the same check runs on the base workspace (cached by a hash of `app/`, `components/`, `kit/`, `theme/`) and what was already there is let through. The page gets no network (every request but its own is aborted) and Chromium is its own sandboxed process, so no AI-written code runs in Node. The gate steps aside with a warning, never a failure, when no browser can be started (`CHROMIUM_PATH` or Playwright's own Chromium, or an installed Chrome on a dev machine) or the 8 s budget (`RESPONSIVE_BUDGET_MS`) runs out. It is off in tests and with `RESPONSIVE_GATE=off`.
- **The render gate runs in its own child process, because a jsdom window is not a security boundary.** The screens it mounts are AI-written code, and anything jsdom hands the page leads back to the host's `Function` constructor, and from there to `process.env` and the disk. So `gates/render.ts` (the `renderGate` the pipeline calls) only manages a worker: `render-worker.ts` is its entry and `render-core.ts` holds the window, the in-memory backend and the mount loop. The worker is started and its window loaded when the server begins listening (`warmRenderGate`, so the first build does not pay the ~2.4 s startup), is reused until it sits idle for 5 minutes, and is replaced after a check that hangs (90 s) or kills it; that check fails with a `render_error`, and the next gets a fresh worker. Each worker runs one check at a time; up to `VERIFY_CONCURRENCY` workers run side by side. It is started with only `PREVIEW_RUNTIME_JS_PATH` in its environment (none of the API's keys or URLs). In production, where `scripts/build.mjs` emits `dist/render-worker.js` beside `dist/index.js` (deploy both), it also runs under Node's permission model (`--permission`, or `--experimental-permission` on older Node 20/22): it may read only its own file, `backend/package.json`, `node_modules` and the preview bundle, and may not start processes. A Node without a permission model logs a warning and runs with the empty environment only; dev and tests run the TypeScript source through tsx and so skip the file restrictions. **The permission model has no network switch**, so the worker can still make outbound requests; run it where egress is restricted if that matters. Two inner layers remain as defence in depth: the gate builds everything the page can reach inside the window's own realm, and the policy gate rejects `.constructor` chains and `__proto__`.
- **The checks avoid repeated work, and give memory back when idle** (measured 2026-12-26 in a 4-core, 3.8 GB copy of the VPS, per check: render 924 → 590 ms of CPU, responsive 2,247 → 1,027 ms, same verdicts). The render gate presses one button per distinct handler: a button's key is the source of every `onPress` up its React fibers, so 15 rows of one list are pressed once, while two rows of one component given different handlers are both pressed (each press is a full remount). `compileWorkspace` (`render-host.ts`) caches each compiled file by path, source and the project's exports (20 MB, per process). The responsive gate opens one page per check and switches it between the three phones with a `device` host message (the preview runtime's shims recompute their device values through `onDevice` in `preview-runtime/bridge.ts`, and the app's modules load again) instead of loading the 2.3 MB bundle three times. Each heavy helper starts on first use and is stopped after a quiet spell (`services/idle-release.ts`): a type-check thread after 3 minutes with no checks (its warm services are gone by then, but its parse of the type bundle was not), a render child and the browser (with no page open) after 5, and the phone runtime's compile thread after 5. The first check after that pays a cold start of a second or two.
- **An edit is checked against the flows too.** After a committed edit that touched screens, components or hooks (and after the reply is posted, so it adds no wait), `reportFlowRegressions` replays the flows; only those failing are replayed on the app before the edit, and a flow that worked before and fails after is reported in chat ("Say "fix it" ..."). It is never repaired automatically: the person may have changed that part on purpose.
- **A build's features are tried out.** An app connected straight to its own backend is left out: the preview's in-memory backend can't answer for it, so every flow would look broken. After the screens are committed, `agent/flow-check.ts` plays the plan's user flows (`AppPlan.flows`, written by the planner) in the preview browser through `verify/flows.ts`, on the in-memory seeded backend. **Nothing in a flow depends on wording.** The plan is written before the screens, so it names each control by a testID and the screen it is on; `verify/gates/flow-controls.ts` rejects a new screen that lacks one of its own, like a type error. The result is read from what the app stored (`verify/saved-data.ts`: the in-memory collections, and the AsyncStorage of a local app): `expect: "saved"` means the data differs from before (and newly holds what was entered into `field`), `expect: "screen"` that what is shown differs. After a flow with one save, some screen that opens without an id must also look different from before it, or nobody can see the change. An alert the app opens is agreed to. Flows from plans made before this (`tap`, `see`) are never played after a build, since their failure may only mean other wording and would be paid for as a repair. Failed flows get up to 2 fix rounds through the normal edit path, aimed at the screens the flow went through; the chat then says what works now or plainly what still doesn't. It shares the responsive gate's browser and page limit, is skipped without a browser, and never fails or bills the build. A public API the app's hooks read answers for real there (`verify/live-answers.ts`, through `safeGet`; a live feed replays the first messages `safeFeed` heard); a flow that fails while one doesn't answer is left out, not reported.
- **A first build can get one design check (off by default; `DESIGN_POLISH=on`).** In the 2026-12-23 eval the fix pass made two of five apps worse, so it stays off until the reviewer is more reliable. When on, after the screens are built, `agent/design-polish.ts` screenshots the tab screens and the first screen (with the preview's fonts and icons), a vision reviewer on the fast model flags visible problems (no focal point, flat type, colour misuse, crowded spacing, generic structure, broken text), and one fix pass goes through the normal edit path and its gates. It is skipped without a browser, and never fails or bills the build.
- **Each screen gets a hand-made example of the quality bar.** `agent/exemplars/` holds about ten complete screens (three dashboards, one per focal pattern; hero feed, photo grid, rich list, detail, profile, form, settings, welcome). `exemplarFor(layout, signature, screenId)` picks the one matching the screen's layout (a dashboard by the plan's focal pattern, a sign-in screen always the welcome one) and `verifiedNewScreenPrompt` includes it as a style example. Their test type-checks, policy-checks and renders each one, so the example can never teach code the gates reject.
- **The editor can see what a screen shows, and checks its own work.** Before an edit, `verified-edit.ts` asks the render worker for a layout outline of the target screen (`describeScreenLayout` -> `outlineInWindow` in `render-core.ts`): each piece of visible text or image with the space left, right, above and below it summed from the margins and padding around it, its font size, whether it is centered sideways, an image's size and the `file:line` that wrote it (flex `gap` is not visible in jsdom) (a `kit/` file means a kit component drew it). jsdom has no layout, so this is not a screenshot: it cannot show overlap, wrapping or animation. The outline goes into the edit prompt with the source of the kit components named in it (`kitPartsBehind`), and the coder is told to write its own version in `components/` when a kit part's props cannot do what was asked. After the change the outline is taken again (line numbers ignored); a change that changes no file, or leaves the layout identical when the request is about how something looks (`asksAboutLook`), gets one retry, unbilled, with that fact added to the prompt. Only one kit component's source is included, and the reply check (`reply-check.ts`, unbilled, fast model) runs only when the layout can't confirm the change. The coder's `report_change` also carries an `outcome` (`done`, `partly`, `cannot`); `cannot` with no file changes is quoted as the reply, while a no-op that claims success is not believed. The comparison is skipped when the outline was taken without the records the screen lists (`recordsHidden`: nobody is signed in there, so "my" lists are empty), or when the change is to live data, which the render has no network for (`liveDataHidden`). Every screen the change touched is compared, not only the first one named. A still-identical screen is reported as such in the reply, and a change with no file changes is not committed, so the person is never told a no-op was done. The coder's `report_change` sentence is the reply text.
- **An edit may not quietly take things away.** When a change removes lines from the app's own code, `verify/loss-review.ts` (fast model, unbilled) reads the diff next to the request and names anything people could see or do before and can't now, unless the request asks for it. The coder then gets one go at putting that back; what is still missing is said in the reply, or in the question when the change waits for approval. It reads the code rather than comparing screens because connected apps are drawn without their records, so a list that lost half its rows looks the same. A failed review never blocks an edit, and a retry that would undo the whole edit is dropped: the edit stands and the reply says what it cost.

Supporting pieces:

- **`lib/manifest/**`** — screens, navigation, and data collections are modeled as a
  Zod-validated manifest, not free-form files. Layout/nav/type files are compiled
  *deterministically* from the manifest (`shared/manifest/compile.ts`), so the AI cannot
  break routing or navigation — it only edits manifest-owned content and screen bodies.
  The look of the bottom tab bar is the one exception: when `components/AppTabBar.tsx` exists
  the compiled tabs layout draws it in place of the native bar, passing it the tabs and their
  press handlers, and gives the screens its measured height as their bottom safe area
  (`shared/manifest/tab-bar.ts`). The render gate checks that every tab is there.
  Navigation (manifest version 2) can nest: the main destinations are a tab bar or, with
  `navigation.drawer`, a side drawer (up to 8 items); a "stack" screen with `within: [<tab>, ...]`
  is pushed inside the stack of the tab it was opened from, so the tab bar stays under it
  (several tabs share it through an array group, `app/(tabs)/(browse,saved)/recipe.tsx`,
  which expo-router copies into each tab's stack; a link that launches the app would open the
  copy whose group sorts last, so the compiler then also writes `app/+native-intent.tsx`, whose
  `redirectSystemPath` names the first listed tab's copy); one with
  `group: <name>` lives in a route group with its own stack (a sign-in flow); one with
  `top: <tab>` is a swipeable top tab beside that tab's own screen (up to 4), all in
  `app/(tabs)/(<tab>)/(top)/` with a top-tabs layout (`expo-router/js-top-tabs`, which loads
  `react-native-tab-view` and `react-native-pager-view`), inside the tab's stack, which opens on `(top)`.
  `shared/manifest/routes.ts` decides each screen's file (`app/(tabs)/(home)/detail.tsx`
  and so on); every folder is a route group, so a screen's URL stays `/<id>` and
  `lib/nav.ts`, `app/index.tsx` and notification taps never see the nesting. A patch that
  changes where a screen sits moves its file (`applyChangeSet`), and layouts the compiler
  no longer writes are deleted. A version 1 manifest is a valid version 2 one with nothing
  nested, so the upgrade (`upgradeManifest`) only changes the number.
- **`lib/app-project/kit.ts`** (`@/kit`) — a constrained, typed component vocabulary
  (Screen/Stack/Text/Button/Card/etc.) the model is steered toward, instead of raw
  React Native primitives, to reduce the space of mistakes it can make.
- **`lib/app-project/motion.ts`** (`@/motion`) — the motion kit: `Reveal`, `Stagger`,
  `PressableScale`, `AnimatedNumber`, `Skeleton`, `ParallaxScroll`, `SwipeRow`, `Sheet`,
  `SegmentedTabs` and `useMotion()`, built on Reanimated 4 and gesture-handler 3. Its
  springs, distances and timing come from the app's **motion level** (`subtle` /
  `expressive` / `bold`), which the foundation step picks into `ThemePackage.motion`
  and `platformFiles` writes to `motion/level.ts`; everything honours the system
  reduce-motion setting. `@/kit`'s `Button`, `Card` and `ProgressBar` are built on it.
  `lib/app-project/platform-kits.ts` is the one place both kits are added to a build
  and resynced into older projects on every edit (`platformKitUpdates`).
- **`lib/app-project/animation.ts`** (`@/animation`) — curated animated illustrations (weather,
  celebration, fitness, ...) as Lottie, for screens that want a rain cloud on a weather app or a
  flame on a streak. `shared/animation/catalog.ts` is the one list: each entry has a name, a
  "use" line, a Lottie file under `ANIMATION_BASE_URL` (ImageKit, uploaded by
  `npm run upload:animations`), a fallback Ionicon, its source and licence. The module source is
  generated from it, so `AnimationName` is a closed union and the typecheck gate rejects an
  invented name; the planner and coder prompts list the same names and `use` lines
  (`animationCatalogDoc`). `weatherAnimation(condition, { night })` maps weather text or a WMO
  code to a name. The catalog (about 110 files, 12 categories) mixes Meteocons (MIT) weather
  animations with Google's animated Noto emoji (CC BY 4.0); the latter require attribution, so
  the module also exports `AnimationCredits` and the prompts require an app that shows an
  animation to render it on exactly one screen, as the last item of its scrolling content (settings, profile or about), never in a pinned footer. Unlike the other kits it is optional: it lives in `PLATFORM_KIT_FILES` so an
  import always resolves while the model works, but `prune.ts` drops the module and the
  `lottie-react-native` / `@lottiefiles/dotlottie-react` packages from any project no app file
  imports it in, and adds the packages when one first does. The preview has no native Lottie:
  `frontend/preview-runtime/shims/lottie.tsx` renders the same props with lottie-web's SVG
  player, loaded only after the file has downloaded (it needs a canvas to initialize, which the
  headless render gate lacks).

- **`lib/app-project/notifications.ts`** (`@/notifications`) — reminders that fire on the phone
  with no server. `useReminders(group, reminders, options)` is declarative: the app passes what it
  wants scheduled, and the module adds, replaces and cancels notifications to match, so no record
  stores a notification id. It keeps at most 60 pending (iOS allows 64), cancels nothing while
  records are loading or only partly loaded, and asks for permission itself, once per run, when the
  person adds or changes a reminder (never for records that were already there).
  When the phone has notifications blocked it refuses without a prompt; the module then says so and
  offers to open Settings.
  The Android channel is best effort: its calls crash natively in Expo Go, so scheduling and the
  permission prompt never wait on them (Android then uses expo-notifications' fallback channel).
  Reminders are inexact alarms, so Android may deliver them late to save battery.
  `scheduleNotice`/`cancelNotice` cover timers and one-off messages.
  - **Records are scheduled by the compiler, not by screens.** A collection's `reminder` rule
    (`shared/app-runtime/reminder-rule.ts`) names the fields that hold the schedule: `time` (several
    allowed) with optional `days`, or `date` with optional `minutesBefore`; plus `on`, `skip`,
    `title`, `body` and `opens`. Without a declared rule, one is inferred from a reminder switch next
    to a time or a date. `shared/manifest/reminders.ts` compiles each rule into a component in the
    root layout, because generated screens often left the call out. In an app with sign-in only the
    person's own records count, and signing out clears them. A file that already calls `useReminders`
    for the collection keeps doing so instead.
  - The policy gate rejects new direct imports of `expo-notifications`, and (`gates/reminders.ts`) a
    screen that adds a reminder control in an app where nothing schedules, or a reminder that is always on
    (a list written out in the `useReminders` call): the module asks for permission only when a reminder
    appears after the screen opened, so such a reminder never asks and never fires. A setting reminder
    sits behind a stored switch that starts off.
  - Optional like `@/animation`. On export, `notification-config.ts` gives the config plugin the
    status bar icon and theme colour, and turns off the iOS push entitlement (reminders are local).
  - In the preview, `shims/notifications.ts` keeps the scheduled list and reports it to the
    workspace, which shows a bell in the toolbar under the phone for any app that uses notifications: what is
    scheduled with "Show now", or "Allow in preview" while the app isn't allowed. What was allowed is
    remembered per app in the browser (`preview-permissions.ts`) until "Reset app data". Tapping the
    banner posts `open-notification` back to the frame.

  There is no push (server-sent) notification support yet.

- **`lib/app-project/format.ts`** (`@/format`) — dates, money and names formatted the same way on every
  screen: `dayKey`, `startOfDay`, `startOfWeek`, `sameDay`, `daysBetween`, `timeAgo`, `formatDate`,
  `formatTime`, `formatMoney` (ISO currency code), `formatNumber`, `pluralize` (both words are required: code never works a plural out), `initialsOf`. Screens are
  written in parallel, so before it each wrote its own helpers (27 of 98 dev apps repeated one). Always
  present, like `@/toast`, so it isn't pruned. The coder gets only its doc comments and signatures
  (`FORMAT_REFERENCE`), and `FORMAT_RULES` tells it to use them instead of its own.
- **`shared/app-project/prune.ts`** — the generated `package.json`/`app.json` template
  (`lib/app-project/templates.ts`) lists every optional capability an app could need
  (camera roll, location, biometrics, notifications, clipboard, sharing, linking, blur,
  gradients, glass, symbols). `pruneProject` drops whichever of those nothing in the
  project imports, plus the matching `app.json` plugin. `commitSnapshot`
  (`lib/versions/store.ts`) calls it on every new version — build, edit, repair, or
  restore — so the code tab and every export (ZIP, GitHub, device build, web deploy)
  always see the same, already-pruned files. Core packages the platform modules always
  need (`@/kit`'s `Button`/`Card` use `@/motion`'s `PressableScale` unconditionally, so
  Reanimated, worklets, gesture-handler, vector-icons and safe-area-context are needed
  by nearly every app) are left alone rather than pruned per-screen-import, since that
  would rarely fire for a real app and risks a false removal that breaks the build.
  The `@/animation` module and its two Lottie packages are pruned (or added) by whether any
  app file imports `@/animation`; `@/notifications` and `expo-notifications` work the same way, and so do `@/map` and `@/live-feed`, which has no package.
  A package that an earlier save dropped is added back when an edit first imports it.
- **Reanimated in the preview** — device builds get the worklets Babel plugin from
  `babel-preset-expo` automatically; the preview compiles with Sucrase instead, where
  Reanimated only subscribes to the shared values listed in a hook's dependency array.
  So the policy gate rejects `useAnimatedStyle` / `useDerivedValue` /
  `useAnimatedProps` / `useAnimatedReaction` calls without one (`reanimated_deps`):
  otherwise the animation would freeze silently in the preview, past every other gate.
- **`lib/verify/router.ts`** — a fast classifier that skips full planning for small
  edits (e.g. "make the button blue"), routing straight to a targeted `ChangeSet`, and
  for look-only requests (`theme` route) returns the color / corner-style change itself,
  which `lib/agent/theme-edit.ts` applies to the theme package with no screen rebuilt.
  It is told whether a backend is connected, so "real accounts" or "save it" isn't taken for
  an integration. An edit that stopped to ask a question saves `{ instruction, targets }` as
  `pendingEdit` on that message; the person's next message resumes that edit directly (no
  classification), with the original request, the question and the answer as its instruction
  (`pendingEditOf`, `resumedInstruction`).
- **`@/lib/nav` import fix-up** — `applyChangeSet` rewrites an unresolved `@/X` import to
  `@/lib/X` when that exists (`fixLibImports`, `shared/app-project/project.ts`) before the
  gates run, alongside `autoImport`, so a dropped `lib/` segment never costs a model round.
- **`lib/verify/codemod.ts`, `lib/verify/codemod-structure.ts`** — canvas edits (styles, text,
  sizes, spacing, free placement, and moving, duplicating or deleting elements) apply AST-level
  codemods with *no model call at all*, then still run through the gates (`verifyHandEdit`). What a
  person chose by hand isn't judged by the rules about the AI's taste: literal colors, a `style` on a
  kit component and layout advice are only warnings there, and the responsive gate doesn't run. The
  code must still parse, type-check and render.
- **Styles on kit components** — every kit component takes a `style` (`kit-tokens.ts` `own`), for
  what a person sets on the canvas. It's left out of the props the AI is shown, and the `kit_style`
  rule (`gates/kit-style.ts`) refuses a change where the AI adds one; those already there stay.
- **Phase status**: this is the only pipeline in the app as of 2026-11-18 (the legacy
  non-verified engine was fully removed, not just flagged off). See
  [`verified-code-plan.md`](./verified-code-plan.md) and
  [`verified-code-pending.md`](./verified-code-pending.md) for the phase-by-phase plan
  and open items. Both are dated 2026-11-18 and have not been revised since, so treat the code (and this
  document) as current where they disagree: the hosted device preview they list as not started (Phase 10b)
  has shipped, see §5 and §3.

---

## 5. Preview system: three ways to see the app

```mermaid
flowchart LR
    Doc["AppDoc\n(files + manifest + theme + data)"] --> Compile["compileForPreview()\nlib/app-project/project.ts\n(Sucrase, browser-side)"]
    Compile --> Canvas["Canvas thumbnails\n(components/workspace/canvas-panel.tsx)"]
    Compile --> Preview["Interactive Preview pane\n(components/workspace/preview-panel.tsx)"]
    Canvas --> Frame1["iframe running preview-runtime/\n(sandboxed, postMessage protocol)"]
    Preview --> Frame1
    Doc --> Modules["Per-file compile\nservices/device/runtime/modules.ts"]
    Modules --> Runtime["Shared phone runtime\n(Expo Go or the Tendril app)"]
    Runtime --> QR["QR code\ncomponents/workspace/expo-qr.tsx"]
```

1. **Canvas / in-browser preview** — every project file is compiled client-side with
   Sucrase and loaded into sandboxed `<iframe sandbox="allow-scripts allow-forms">`
   elements via a `postMessage` protocol (`shared/preview/protocol.ts`). The iframe side
   runs `preview-runtime/`, a single bundled file (`public/preview/runtime.js`, built
   by `scripts/build-preview.mjs`) that includes expo-router itself (SDK 58, over a route context built from the
   compiled `app/` files; see "The preview's router" below), React Native/Expo API shims, the real web builds of `react-native-reanimated`,
   `react-native-worklets` and `react-native-gesture-handler` (resolved with `.web.js`
   first and `react-native` aliased to `react-native-web`), and a dev JSX factory that
   stamps every element with a `data-eid` for the inspector and codemod targeting.
   **The preview's router** (`preview-runtime/router/`, since 2026-12-26; it replaced an 875-line hand-written
   router). `context.tsx` gives `ExpoRoot` a `require.context` over the compiled `app/` files. Each route module is a
   stable wrapper (`screens.tsx` `liveRoute`) that loads the file's current code when it draws, inside an error
   boundary; a screen's content carries `testID="pv-screen-body"`, the marker the render, responsive and flow checks
   read. The context keeps its identity while the set of `app/` files is the same, so an edit leaves navigation alone
   (the edited screens mount again, as before). A file added or removed rebuilds the route tree: `root.tsx` remounts
   `ExpoRoot` at the route that was showing, and `root-frame.tsx` restores the whole navigation state (back stack
   included) with a `RESET`. A route with no file opens the synthetic `+not-found` (`NotFound`: "Building X" for a
   planned screen, else "isn't built yet"); an app without `app/_layout` gets a default Stack. The host's `reset`
   message remounts `ExpoRoot` at the given route (`/x/[id]?id=7` becomes `/x/7`). What app code gets for
   `expo-router` is expo-router with three swaps (`exports.ts`): `Stack` is drawn by expo-router's JS stack with the
   shown phone's transitions (`stack.tsx`: iOS slide and card-sheet modal, Material fade-from-right and bottom sheet;
   the web native stack has none), `Tabs` gets the phone's insets, and `NativeTabs` (`tabs.tsx`) is expo-router's tab
   navigator with the iOS floating glass bar or Material 3 bar drawn by the preview (its web build is a desktop bar).
   As on SDK 58 phones, only routes a layout declares (`NativeTabs.Trigger`, `Tabs.Screen`) are tabs. Build details
   (`build-preview.mjs`): a plugin swaps expo-router's browser-history adapter for the no-op its native build uses
   (the frame is a sandboxed `srcdoc` page, where writing history throws), `react-native-safe-area-context` is aliased
   to the preview's safe-area shim so React Navigation's headers, bars and sheets use the drawn phone's insets
   (`root-frame.tsx` also re-provides them inside expo-router, whose web build sets zero), `process.env` is defined at
   build time (no global `process`, which the render gate's isolation tests check for), and the JS stack runs with
   `headerMode: "float"` so a card scrolls inside the phone instead of letting the page scroll. The bundle grew from
   1.6 MB to 2.3 MB.
2. **Render gate** — the *same* preview bundle is mounted headless in jsdom as part of
   the verified-code pipeline (§4), so "does it render" is checked with the real
   runtime, not a mock.
3. **Real device preview** — the QR code (`GET /api/projects/:id/device-preview`) encodes
   `exp://<host>/api/device/:id/manifest`, a **public** route (`manifest.ts`) whose Expo Updates manifest loads the
   shared phone runtime; the runtime then fetches the project's compiled modules, and edits reach an open phone over
   its `/live` socket (see §3's "The phone runs every project on one shared runtime"). No shared Wi-Fi needed.

   *Note*: `shared/app-project/scaffold.ts` is the shared source for `babel.config.js`,
   `metro.config.js`, and `.gitignore`, consumed by the Expo exports (the Tendril app's home screen, the parity
   scripts) and the standalone project exports (ZIP download and GitHub push).

---

## 6. Backend integration ("Connect Backend")

A connected app talks **directly to the creator's own Supabase project** with `supabase-js` and the project's public
key, the way Supabase's Expo guide does it. Row level security protects the data. Tendril only does setup and schema
changes, so a published app keeps working when this server is down.

```mermaid
flowchart LR
    UI["backend-connect.tsx"] --> Routes["/api/backend-providers/:provider/*"]
    Routes --> Adapter["app-backend/<provider>/\n(BackendProvider: account link, setup, schema sync, export)"]
    Adapter --> Project["creator's Supabase project\n(tables + RLS, bucket, delete-account function)"]
    Adapter --> Conv["agent/backend-conversion.ts\nconvertBackend(run, projectId, previousBackend)"]
    Conv --> Code["app's hooks rewritten by the\nprovider's AppClient"]
    App["built app"] -->|"supabase-js"| Project
```

### Two seams, so providers stay detachable

| Seam | Interface | Listed in | Holds |
|---|---|---|---|
| Server side | `BackendProvider` (`app-backend/types.ts`): `connect`, `provision`, `syncSchema`, `schemaHash`, `publicConfig`, `exportFiles`, optional `server` (deploy the server side, keep its keys), `push` (test-push tokens), `roles` (who has which role) and `proxy` | `app-backend/registry.ts` | Accounts, projects, the database |
| App code | `AppClient` (`app-backend/app-client.ts`): client module and config files, dependencies, hook templates, account hook, conversion guide, and `calls` (its `lib/backend-calls.ts`) | `app-backend/clients.ts` | Everything about the code a built app contains. Pure |

The hook generator, conversion, prompts and gates use only `AppClient`. What a provider can do beyond data, auth and
files is declared once, as `features` in `shared/app-backend/providers.ts` (`push`, `serverApis`, `ai`, `live`, `rooms`, `roles`), next to its
reserved key prefixes and client file paths. Everything else asks `backendFeatures(doc.backend)`, never a provider's
name: the manifest compiler (whether to write push registration and a live API client), the store checklist, the
test push and the Integrations panels. Only an app that talks to its provider directly has features.

Compiled code reaches the server side through one provider-neutral module, `lib/backend-calls.ts`
(`BACKEND_CALLS_MODULE`): `callFunction(name, body)` answers `{ data }` or `{ error: { code, message } }`, and
`callProcedure(name, args)` throws a message fit to show, and `watchCollections(names, onChange, onReady)` tells of
changes to records the person may read. `joinRoom(collection, id, me, room)` passes on what people looking at the same
record tell each other. Each provider writes its own version (`AppClient.calls`;
Supabase: Edge Functions, RPCs and Realtime), and `workspaceFromDoc` always puts the current one in a direct app's files, so an
app connected before it existed has it by the time its next compiled push or API code imports it.

**Adding a provider**: an entry in `shared/app-backend/providers.ts` (with its `features`), a folder implementing both
interfaces (`server` and `push` only for the features it declares, and `calls` when it has any), a line in
`registry.ts` and in `clients.ts`, a mark in `backend-connect.tsx`, and a card in the Integrations catalog
(`frontend/components/integrations/catalog.ts`). The account link, its connect URL and its apps on the Integrations
page come from the registry.

`doc.backend` records the provider and the layout: `direct: true` (the app talks to its project) and, for an app first
connected through this server, `tablePrefix: "app_c_"`.

### What protects the data

`app-backend/supabase/schema-sql.ts` turns the data model into SQL. It is never written by the AI, and the same text is
run by schema sync and shipped in exports.

- **A field added to a collection in use** reaches everything that lists fields. The database gives older records an empty
  value, the sample records get the same one, and `hooksForModel` (`app-project/data-layer.ts`) adds the field to the
  collection's hook, also in a hook the AI edited: a hook names every column it reads and saves. Without a backend, the
  store fills the field in when it loads what the phone had saved.
- **Currency** is decided once, in the plan (`currency`), and kept in the manifest (`app.currency`); payments use the
  provider's. The sample amounts are written in it, and `verify/currency.ts` puts it in every screen a build writes. An edit
  that changes it changes every screen, but not the stored amounts.

- Grants are revoked, then `select`/`delete` and column-level `insert`/`update` are granted, so a client can never set a
  record's `id`, `owner_id` or dates.
- One policy per action from the collection's access rules (`public`, `signedIn`, `owner`, members-only, party, role; `none` means no policy).
- **Members-only rules** (`{ "member": "memberships.group" }`, for group chats and teams): a membership record belongs to
  whoever created it, so people only add themselves to a group. A `security definer` function per membership
  collection (`app_member_<table>_<column>(group)`) answers "has the caller joined this group?", because a policy on the
  memberships table that queried that same table would recurse. So memberships can be members-only themselves, which
  the prompts ask for when a screen shows who is in the group (an opponent); otherwise they are `private`. Policies are emitted after every table and these
  functions. Reading, changing and deleting are also open to the record's creator, so a group's creator can read it back
  before joining; creating always takes membership. The column tying a record to its group gets no `update` grant, so
  nothing can be moved into a group its author hasn't joined. The hosted backend (`app-ops.ts`) applies the same rule
  by looking up the caller's memberships and narrowing the call with a `within` scope. Local mode, like owner rules,
  doesn't emulate it: there is one person, who sees everything. A rule that can't be resolved
  (`shared/app-runtime/access.ts` `memberLink`) is a manifest diagnostic for the AI, and owner-only in a stored model.
- **Party rules** (`{ "party": "book" }`, for requests between two people: a borrow request, a booking, an offer): the
  record's creator, or whoever created the record its relation field points at (the book's owner). So both sides see a
  request and either can change its status, and nobody else sees it. Not allowed for `create`. A `security definer`
  function per parent collection (`app_owns_<table>(id)`) answers "did the caller create that record?", for the same
  recursion reason as above. `app-ops.ts` applies it with the same `within` scope: the ids of the parent records the
  caller owns, plus their own records. An unresolvable rule (`partyLink`: the field isn't a relation) is a
  `party_rule` diagnostic, and owner-only in a stored model (`settleRules`).
- **A request somebody must answer gets the party rule by itself** (`answerableRequests`, in `normalizeDataModel`): when a
  collection has an accept/approve/decline/reject option, only its creator could update it, and exactly one relation
  points at a collection of people's own records, the owner of that record may update (and read) it. Without this the
  Accept button works on sample data and is refused once a real backend is connected.
- `owner_id` is a `uuid` defaulting to `auth.uid()`, cascading from `auth.users`.
- Derived fields (`likeCount`, `liked`) are `security definer` functions selected like columns.
- Uploads go to the public `app-files` bucket (8 MB, listed types), each user directly into their own folder. The app
  uploads only files whose first bytes are a real image or PDF, since a shared record could name any file on the phone.
- When a session ends or the user changes, the app drops everything it had loaded.
- Deleting an account needs the secret key, so it is the one Edge Function (`delete-account`).

### Server side (Phase 5)

What runs in the creator's own backend rather than on the phone is declared in the manifest's `server` section
(`shared/manifest/server.ts`), never written by the AI: Tendril generates and deploys whatever runs from it. The first
part is **keys** (`server.secrets`): names the app's server side reads, such as an API key. The creator pastes each one
into the workspace Integrations panel, and it goes through `PUT /api/projects/:id/server-keys/:name`
(`app-backend/server-keys.ts`) straight into the backend's own secret store, through `BackendProvider.server.keys`
(Supabase: `supabase/server-keys.ts`, Management API `/projects/{ref}/secrets`). Tendril keeps no copy and never reads
one back: the panel only learns which declared names are set. Keys need a ready backend the app talks to directly, on a
provider with `serverApis`.

**APIs that need a key** (`server.apis`) are declared the same way: a base URL, which key and where it goes (a header
or a query parameter), and endpoints with their path, method, allowed query parameters and a trimmed sample answer.
From that one declaration:

- the manifest compiler writes `lib/server.ts` (`shared/manifest/server-client.ts`, compiler-owned): `useApi` /
  `callApi` typed from the samples. When the app's backend has `serverApis` it calls the API function through
  `callFunction` (`lib/backend-calls.ts`); without one, and in the preview while the key is unset, it answers with the samples;
- `syncBackendSchema` calls the provider's `server.sync` (Supabase: `supabase/server-functions.ts`), which deploys one
  Edge Function, `app-api` (`supabase/api-function.ts`), and a call-limit table with its `app_api_allow` function. It runs
  only when `app_backends.server_hash` changes and removes the function once no API is left. Connecting Supabase
  deploys it too.

The function has the APIs baked in. It forwards only declared endpoints and listed parameters to the fixed base URL,
and adds the key from the project's secrets. It refuses redirects, caps time and response size, and allows 60 calls a
minute per signed-in user (or per address). The planner can declare APIs in the plan (`AppPlan.server`, merged into
the manifest by `syncManifest`), and edits add them with `patch_manifest`.

**AI features** (`server.ai`) run on the app's backend, so only an app connected to one gets them: the router
answers an AI request in an app without one with "connect a backend first", the planner is told whether a backend is
connected, `syncManifest` leaves a plan's AI out of a local app, and the change gateway (`verify/workspace.ts`)
rejects a new AI task or chat in one (`ai_needs_backend`). They are declared the same way as APIs: **tasks** (instructions, typed inputs of kind text, number,
boolean or image, and a sample JSON result) and **chats** (instructions, whether photos are allowed, a sample reply).
From that declaration:

- the compiler writes `lib/ai.ts` (`shared/manifest/ai-client.ts`, compiler-owned): `useAITask`, `runAITask` and
  `useAIChat`, with each task's result typed from its sample. When the backend has the `ai` feature they call the AI
  function through `callFunction`. Without one, and in the preview until the AI is set up (`ai_missing`), they answer
  with the samples;
- the provider deploys a second Edge Function, `app-ai` (`supabase/ai-function.ts`), next to `app-api`. The
  instructions are baked into it, so the app can't change what the model is told. It sends only declared inputs, checks
  photos, and allows 10 calls a minute per caller.

The function uses one of two AIs, both chosen in the Integrations panel's **AI** row (`/api/projects/:id/ai`,
`services/app-ai/ai-settings.ts`) and stored as keys in the backend's secret store:

- **the creator's own provider**, any OpenAI-compatible one (`AI_API_KEY`, `AI_BASE_URL`, `AI_MODEL`), called with the
  OpenAI SDK;
- **Tendril AI**: `TENDRIL_AI_TOKEN` and `TENDRIL_AI_URL`, pointing at `POST /api/app-ai/:projectId`
  (`services/app-ai/tendril-ai.ts`). That endpoint checks the token against its hash in `app_ai_access`, calls the
  platform gateway's fast model and records the call in `llm_usage`. It charges the project's owner the call's cost
  times the credit margin. Fractions build up in `app_ai_access.owed`, and the ledger (`kind: "app_ai"`) takes whole
  credits. A per-app daily cap (credits per UTC day, 20 by default) bounds what a leaked token or a busy app can cost.
  App servers reach Tendril at `PUBLIC_API_URL`, which must be a public https address; without one, Tendril AI isn't
  offered.

A **chat** reply is streamed over SSE, one `{"text"}` event per piece and then `{"done":true}`, or `{"error","message"}`
if it broke off. Both AIs send the same events, so the function passes Tendril's through untouched. Refusals (bad token,
cap, no credits) are decided before the first piece and stay JSON with a status. The app asks with `stream: true` and
still accepts a JSON answer, so an app and a function deployed at different times work together. Tendril reads the model
to the end even if the app has gone, because the cost arrives last. Tasks are never streamed: half an object is no use
to a screen. `useAIChat` grows the last message at an even pace, so a gateway that delivers a reply in one lump still
reads as typing, though its first words come no sooner.

### Push notifications

A collection's `notify` rules (`shared/app-runtime/notify-rule.ts`) say who hears about a new or changed record: "tell
`photo.ownerId` that {actor} liked their photo". `app-backend/supabase/push-sql.ts` adds them to the generated SQL as one
trigger per collection, so the app's own database sends them and they work without Tendril. Apps still on the proxied
layout get none.

- Only the triggers send. A client can register (`app_push_register`) and unregister (`app_push_unregister`) a phone whose token it has,
  and can't read tokens, read the log or send a message.
- `pg_net` posts to Expo's push service after the save is committed. Any error in a trigger becomes a database warning,
  so a push never fails a save.
- The person acting is never notified. Undoing and redoing a like, or the same status change, tells someone once an hour;
  each person receives at most 100 pushes an hour, and at most 200 things they do in an hour send any (`app_push_log`, kept
  for a day).
- `"members"` tells everyone in the record's group but the sender, on a collection only a group's members read (at most 100
  people, since each is a request of its own).
- Messages are grouped by Expo project, because Expo refuses a mixed request. Phones Expo reports as gone are forgotten at
  the next send.
- `pg_net` sends each request once. At the next push the app sends, a request that got no answer, a 429 or a 5xx is sent
  once more if it is under 15 minutes old; anything else that failed becomes a database warning. There is no scheduler,
  so in a quiet app a failed push is simply lost. A real queue (Supabase Queues, `pgmq` + `pg_cron`) waits for fan-out
  to many people.
- A rule's text can only use fields the person notified may read.

In the app, `shared/manifest/push.ts` adds `<PushNotifications />` to the root layout of a connected app with rules, and
`notifications/push.ts` (source in `app-project/push.ts`, dropped like `@/animation` when unused) does the rest:

- Signing in registers the phone and signing out unregisters it, retried later if there was no connection. Unregistering
  needs only the token, because the session is already gone by then.
- Permission is asked for a second after the person first saves something, never when the app opens.
- While the app is open, a push about the record on screen shows no banner if that screen updates live (a chat): the
  person is already reading it.
- A tap opens the screen the rule names; a push can't open any other. It waits until the app has left `app/index.tsx`,
  whose redirect would replace that screen. In a phone preview the tap is also kept for 15 seconds, because coming back
  from the background reloads the app there (to get Fast Refresh back) and the reloaded app opens it again.
- It needs an Expo project id (`extra.eas.projectId`), which push tokens belong to. The phone preview's manifest supplies
  the Tendril app's, so testing needs no Firebase; the browser preview has none, so nothing runs there.
- Expo Go can't receive pushes on Android, so `needsTendrilApp` is true for these apps.

### Schedule rules (on a clock)

A collection's `schedule` rules (`shared/app-runtime/schedule-rule.ts`) are what the app's database does by itself once a
record's moment comes: the moment is a date or datetime field, or `createdAt`, moved by some minutes ("an hour before
`startsAt`", "a day after it was added"), optionally only for records whose fields hold given values (`done: false`).
Each rule does one thing: sends a push (`notify`, as in a notify rule but without {actor}), changes plain fields (`set`)
or deletes the record. `app-backend/supabase/schedule-sql.ts` compiles every rule into one function,
`app_schedule_tick()`, which `pg_cron` calls every 5 minutes, so it works without Tendril and with no phone open.

- Each rule is its own block in the function: one that fails becomes a database warning and the others still run.
  Neither the function nor `app_schedule_sent` is reachable by clients.
- `set` only touches records it would still change, and `set` and `delete` work through at most 500 records a run.
- A scheduled push goes through `app_push_send` (so its per-person limits apply) once per record and moment
  (`app_schedule_sent`, kept two days): a record moved to a new time is told again. A moment over a day old is never
  told about, so turning rules on doesn't send old news.
- Without `pg_cron` the setup is a database warning and nothing runs on the clock. An app with no rules left has the job
  unscheduled and the function dropped.
- Apps without sign-in keep `set` and `delete` rules but not pushes (`withAccountFeaturesIfSignIn`). Scheduled pushes
  register the phone and count as pushes for Publish and the Integrations page, like notify rules.
- Nothing runs in the preview or on the local backend.

### Roles

Kinds of people who see or may do what others can't: a cook, a teacher, a guard. The platform knows none of them. The
planner names the ones an app needs (`AppPlan.roles`), and they are kept in the data model and the manifest as
`roles: { cook: { label, join, grantedBy? } }` (at most 6; rules in `shared/app-runtime/roles.ts`). Roles are app-wide;
a group's members use a member rule, the two sides of a request a party rule.

- **What a role may do**: an access rule `{ "role": "cook", "owner"?: true }` (with `owner`, the record's creator too), a
  push recipient `"role:cook"`, and `roles: ["cook"]` on a screen. At least one main screen stays for everyone.
- **How someone gets one** (`join`): `"self"`, anyone may choose it in the app, or `"given"`, by the creator in the
  workspace's People panel, and in the app by people with a role in `grantedBy`. `grantedBy` may name only given roles, or
  anyone could take the giving role first. A rule about an undeclared role adds it as a given one (`withNamedRoles`).
- **Database** (`app-backend/supabase/role-sql.ts`): `app_roles`, which no client can read or write. The app goes through
  functions that hold the rules (`app_role_mine`, `_join`, `_leave`, `_give`, `_take`, `_people`), and policies ask
  `app_has_role`. This is the protection; everything in the app only decides what is shown. When a role stops being
  `"self"`, those who took it themselves lose it.
- **App** (`shared/manifest/roles.ts`): the compiler writes `lib/roles.ts` (`useRoles`, `useRolePeople`), hides the tabs
  of screens that aren't for the person in every kind of main navigation, opens the app on their first screen, and sends
  them back from a link to one that isn't theirs (`<RoleGate />`).
- **Creator** (`app-backend/people.ts`, `BackendProvider.roles`): lists, gives and takes any role with the database's own
  credentials. Tendril stores none of it.
- **Without a backend** nobody can be given a role, so the workspace preview has a "View as" menu: a `view-as` message
  makes the frame call the app's `viewAs`, which exists only in such an app. A phone has no such menu. The canvas and the
  build's checks look at every screen, so there the person has every role (`EVERY_ROLE_FLAG`).
- **Plan and edits**: a plan with roles and no sign-in is asked for again, and so is a data model that gives a planned
  role no rule. An edit that lets more people become something asks the creator first (`openedRoles`). The publish security
  report points out a role anyone may choose that can change other people's records.

### Live collections

A collection with `live: true` shows other people's changes while someone is looking (a chat, an order's status). REST
stays the default: the prompts (`LIVE_RULE_DOC`) ask for it only when someone else makes the change, the person would be
watching, and seeing it late would feel broken. `shared/app-runtime/live-rule.ts` drops or refuses it where nobody else
can change the records, and past 4 per app. The AI only declares it; it never writes a timer or a socket (policy gate).

- **Plan** (`together` in the `AppPlan`): what people see each other do, one sentence each. The data model step is told
  to make each one work; when none came back `live` or in a `room`, it is asked once more (`buildData` in
  `agent/generation.ts`), so a screen can't be left acting out someone else's moves. Where a group is followed live and its
  members can see each other, the memberships become live by themselves (`withLiveMembers`), so arrivals show.
- **Database** (`app-backend/supabase/live-sql.ts`): adds the table to the `supabase_realtime` publication. Realtime
  checks the table's read policy for each listener. A deletion is announced to everyone listening, with the id alone.
  An app with nothing live gets no extra SQL, so its schema hash doesn't change.
- **App** (`shared/manifest/live.ts`): the compiler writes `lib/live.ts` and renders `<LiveData />` in the root layout
  when the backend has the `live` feature. One WebSocket carries all live collections. A change is only a signal: after
  250 ms, and never in the middle of a save, the React Query keys of the collection and of those that show it are read
  again. So hooks don't change, edited ones are live too, and counts, parents and access rules stay right.
- It stops in the background and starts again on return. Each time it starts listening, also after a lost connection,
  everything live is read once, because changes in between were missed. Signing in or out starts it anew.
- The preview's CSP allows `wss:`. The verifier's render window and Chromium phones never connect a socket.
- Without a backend there is one person and nothing to hear about, so nothing is compiled.

### Rooms

A collection's `room` rule (`shared/app-runtime/room-rule.ts`) is for what people looking at the same record tell each
other without saving it: `presence` (who is here), `typing`, and `events` with typed fields (a game's moves, a moving
position). It goes on the record they gather around: the group, not its messages. What must still be there later is a
record, often a `live` one (`ROOM_RULE_DOC`). At most 2 per app, and none where only the creator can read the record.

- **App** (`shared/manifest/rooms.ts`): the compiler writes `lib/rooms.ts` with `useRoom` and, with `typing`,
  `useTyping`, which owns its timers. The hooks of a screen share one connection. An event another phone sends is dropped
  unless its fields fit the rule, and one event is sent at most every 100 ms, the newest winning. People leave when the
  screen closes or the app goes to the background. `send` stays the same function, so an effect that watches the
  phone's position and sends it isn't started over by every render.
- **Backend** (`joinRoom` in `lib/backend-calls.ts`): on Supabase, a private Realtime channel
  `room:<table>:<record id>`. `app-backend/supabase/room-sql.ts` adds two policies on `realtime.messages` that call
  `app_room_open`, which runs as the caller, so the table's own read policy decides who gets in. Someone signed out may
  listen where everyone may read, and speak only where anyone may change the record.
- **Trust**: the database checks who is in the room, not what they say. A member can send any event under any name, so
  scores and turns are records with access rules.
- Without a backend the hooks are the same and the person is alone.

### Payment rules (payment providers)

A collection's `payment` rule (`shared/app-runtime/payment-rule.ts`) says its records are paid for by the person who
created them (a booking, an order, a ticket). It never names a payment provider: those are in
`shared/payments/providers.ts` (label, currency, limits, the keys the creator sets; Razorpay is the first, and
`APP_PAYMENT_PROVIDER` is the one apps use until a per-app choice exists). The amount always comes from the database,
through a relation to a record the payer can't change: `price` is "<relation>.<number field>" (`class.price`, times an
optional `quantity` field), or `items` sums another collection's lines that point at the record (`product.price` times
their quantity). The rule names a datetime `paid` field. Validation refuses a price on a collection anyone may change,
and a payable collection that isn't created by signed-in people; apps without sign-in lose the rule
(`withAccountFeaturesIfSignIn`).

- **Database** (`app-backend/supabase/payment-sql.ts`): the paid field is left out of the column grants clients get, so
  only the service key sets it. Once a record is paid, a trigger refuses client changes to the fields its amount came
  from, and to its order's lines. Payments are kept in `app_payments`, which clients can't read. The generated types
  match (`generateDataTypes`): the paid field is optional and null until paid, and left out of `<Record>Input`, so code
  that creates a record can't send it.
- **Gateways** (`backend/src/services/app-payments/`): a provider's server side is a `PaymentGateway`, JavaScript that
  defines `open` (a checkout for an amount), `status`, `returned` (its signed redirect) and `webhook` (its signed
  event), checked against `GATEWAY_TYPE`. `razorpay.ts` uses Payment Links. Adding a provider is a `providers.ts` entry
  plus a gateway in `registry.ts`.
- **Server** (`payment-function.ts`, Edge Function `app-pay`, deployed by the server sync like the API and AI
  functions): the provider-neutral part. `start` checks the record is the caller's and unpaid, works out the amount,
  stores a payment and opens a checkout (30 minutes); `check` asks the gateway about it, and the redirect and webhook
  mark it too. Marking is idempotent: the payment row first, then the record's paid field.
- **App** (`lib/payments.ts`, compiler-owned, `shared/manifest/payments-client.ts`): `pay(collection, id)` /
  `usePay()` open the payment page in the browser with `Linking` (no native module, so Expo Go and the preview run it),
  check every few seconds and once more when the person comes back to the app, and reload every query once paid.
  Without a backend the preview marks the record paid in its local store; a backend without server functions refuses.
- **Keys**: an app with payment rules gets its provider's keys in the Integrations panel's Keys row
  (`server-keys.ts`); the webhook key's help names the app's function URL (`BackendProvider.server.functionUrl`). The
  AI can't declare those names.

A published Android app sends its pushes through the creator's own Firebase project. The workspace's Integrations panel
(`project-integrations.tsx`, push row: `push-setup.tsx`) lists the rules in plain words and walks through it. The chat
(after the build that adds pushes, dismissible) and the Publish dialog's Mobile tab (Android) show a "Set up push" note
that opens it while the app has no fitting Firebase file. The creator uploads google-services.json, which
is checked against the app's package and stored on `project_store_settings`. Exports then carry the file and set
`android.googleServicesFile`, which changes the native hash, so the creator is told a new build is needed. The matching
Firebase key goes to Expo directly, so Tendril never holds it. **Send test push** (`store/test-push.ts`) finds the
creator's phones in the app's database (the published app's Expo project, the app account with the creator's email),
sends from Tendril's server and reads Expo's receipt, so a missing or mismatched key shows as a plain message.

The AI adds rules itself (`NOTIFY_RULE_DOC` in `agent/prompts.ts`): in a new app's data model, only when the plan has a
sign-in screen (`withAccountFeaturesIfSignIn` drops them otherwise), and in an edit as a manifest patch at
`/collections/<name>/notify`. The data model is chosen before the screens exist, so the first manifest
and every compile fit each rule to the screens (`fitNotifyToScreens` in `shared/manifest/push.ts`): a tap's id is pointed
at the relation that leads to the named screen's collection, a rule with no tap opens the detail screen of what the
person told owns (`photo.ownerId` opens the photo), and a tap that fits nothing is dropped. The data model (which the
triggers come from) and the root layout (which opens taps) get the same fitted rules. A rebuild that makes a new data
model (a plan change adding comments) also replaces the manifest's collections (`syncManifest`), and a manifest that
lacks collections its data model has is repaired when it is next loaded (`ensureManifest`). A push request routes as `structure`, not `integration`.

Apps without sign-in have `public` rules: anyone holding the app's public key can read and change their data.

**Copies of an app never carry its backend** (`app-backend/detach.ts` `withoutBackend`). The public page, the gallery,
a remix and a duplicate get the app with local data and without the client files (or, if an older app's screens still
import the client, with one that points at nothing), so none of them can reach the owner's database. Any new way of handing an app to someone else must go through it.

### Launch and sign-in

The compiled `app/index.tsx` is the one place that sends people in the right direction. In an app without tabs, where a
signed-in person lands is written down as `navigation.home` while the plan's order is known (`withHome`): the database
doesn't keep the order of the manifest's screens. When the app has the account
hook (`hooks/useAuth.ts`) and a sign-in screen, a signed-out person is redirected to sign-in (or to the welcome screen,
if the app opens on one) and a signed-in one to the app, in local and connected apps alike; a local app also waits for
the saved sign-in to be read from storage. Screens are not guarded one by one, so the canvas and the render gate still
open any screen directly. The workspace preview runs `/`, like a phone, until a screen is picked. An existing app gets
this with its next edit.

### Connect, sync, disconnect

- **Setup** (`supabase/provision.ts`, fixed steps, no AI): create the project, wait, read its keys and pooler, turn on
  email autoconfirm, create buckets, deploy `delete-account`. `provision-session.ts` then creates the tables and seeds.
- **Conversion**: the provider's client files and dependencies are added, `app/_layout.tsx` is recompiled
  (`compileManifest(manifest, { queryClientModule })`), untouched hooks are swapped by template
  (`data-layer.ts` `swapDataLayer`), and anything edited is rewritten through the change gateway with `uiFreezeGate`.
  Screens only ever import hooks, so they rarely change. Disconnect runs the same steps back to local stores.
  "Check and repair setup" on a direct app only puts the client files back. A rebuild writes them again too
  (`backendClientFiles`).
- **Schema sync** runs after every successful agent run, a crash repair, an undo and a version restore
  (`backend.service.ts` `syncBackendSchema`). For a direct app the hash covers the generated SQL, so a changed access
  rule is applied too. It runs in one transaction, never
  drops a table or column, and adds sample records only to tables it has just made. A failure shows on the backend status and is retried.
- **Gates**: `data_layer_boundary` keeps the client modules out of screens; `lib/supabase.ts` and
  `lib/supabase-config.ts` are platform-owned; the secrets check blocks `sb_secret_` and service-role keys. The render
  gate has no network, so a direct app's hooks are checked in their loading state.

### Apps connected before this

They reach the database through this server (`lib/api.ts` -> `/api/app-runtime/...` -> `app-ops.ts`, access rules applied
there, tables `app_c_*`), and stay that way until the creator chooses **Move to direct Supabase**. Moving creates the
policies on the same tables, so installed builds keep working. The routes, `app-ops.ts`, `rest-client.ts`,
`self-host*` and the providers' `proxy` member exist only for them and can be deleted once none are left.

### How the app's data is written

**The data layer (`hooks/`).** Every collection gets one hook, `hooks/use<Collection>.ts`, written from the data
model by a template (`app-project/data-layer.ts` `dataLayerFiles`), not by a model call. Screens and components import
only the hooks, and the hook returns the same shape before and after a backend is connected:
`{ items, isLoading, error, hasMore, loadMore, refresh, create, update, remove }`, plus `use<Type>(id)` for one record
and `toggle(id)` for a junction collection (one relation, unique per signed-in user, such as likes). Before connect a
hook wraps a persisted Zustand store and computes counts, flags and embedded parents (`<field>_`) from the other
stores; after connect it uses React Query over `supabase-js` (or, for an app that still goes through this server,
`POST /collections/:name/query`) with infinite paging, `expand`, optimistic
update and remove, and a refetch of the collections that count or embed this one). `create(values)` resolves to the
saved record (Supabase inserts with `.select().single()`, REST returns the record, the local store's `add` returns it),
or to `undefined` when saving failed, which the hook has already reported; so a screen saves a parent and then its
children with the parent's id (a workout and its sets). A new app gets all its hooks, an
app that already has hooks gets any that are missing (`generation.ts`, `missingDataLayer`), and an older app that
reads its stores directly is left as it is. A collection that an edit's manifest patch adds to a connected app gets its
client's hook right when the patch is applied (`applyChangeSet` in `verify/workspace.ts`, `connectedHooks`), replacing any
the model wrote: the model copies the hooks it sees, and an app's first collection has none to copy. **Hook versions.** The templates are versioned (`HookVersion` in
`data-layer.ts`: 1 before messages, 2 with messages, 3 with `create()` returning the record, 4 with a local `create()` that fails, resolving to `undefined` with an
error message, when a relation points at a record that doesn't exist, as a backend's foreign key would: a typed invite
code is checked by trying to join, in the preview as in the connected app), and the earlier
versions are kept: a hook still exactly as an earlier version wrote it, and locally its store too, is brought up to
date on the app's next build or edit (`upgradedHooks`), and is swapped with no model call when a backend is connected
(`swapDataLayer`). A hook the AI edited stays as it is. Public keyless HTTPS APIs the user names (weather, currency) are called with
`fetch` from a hook of the app (`hooks/use<Name>.ts`) and nowhere else: the policy gate rejects `fetch` outside `hooks/`,
and still rejects `XMLHttpRequest`/`WebSocket`/`EventSource` everywhere. The render gate's JSDOM `fetch` never resolves, so such a
screen is checked in its loading state without touching the network.

**The app's name.** Android calls every app "okhttp", and some services refuse that with a 403 (Wikipedia,
OpenStreetMap's place search), though the preview works. `kit/net.ts` (`app-project/kit-net.ts`) adds a name to each
`fetch` on Android. Photos don't need it.

**Public live feeds.** Something that changes every second (a crypto price, trades, edits as they happen) is read with
`useLiveFeed(url, { initial, on, subscribe?, pace? })` from the platform module `@/live-feed`, in a hook like any other request.
A `wss://` address opens a WebSocket, an `https://` one a stream of server-sent events. The module parses each message,
redraws at most four times a second (a list of a busy feed sets `pace`, which takes one message in that time and skips
the rest, or its rows change too fast to read), reconnects after a loss (1 to 30 seconds, spread out) or a long silence (a phone isn't told that its network went away), and is connected only while
the app is open; `isLive` is false when what is shown is only the last known value. The model gets the module's
reference (`FEED_RULES` in `api-probe/sample.ts`) only when a probed address turned out to be a feed. The app connects by
itself, so a feed that wants a key is refused: the key would be readable in the app. What changes by the minute or slower
stays an ordinary API, fetched again on an interval.

An API is tested before anything is planned or built (`services/api-probe`, `services/agent/api-gate.ts`):
- **Gate.** `execute.ts` runs `checkRequestedApis` ahead of the planner. It looks at the API URLs in the person's latest
  message (every URL when the message says "API" or "endpoint", otherwise only ones that look like an endpoint, so
  "an app like https://airbnb.com" isn't probed) and GETs them from the backend. A URL is working when it is HTTPS and
  answers 2xx with a non-empty, non-HTML body. A 401 or 403 isn't a failure: the call carries no key, so the model is
  told the API needs one and builds it as such. A `wss://` address is listened to for a few seconds (`safeFeed`, up to three
  messages, to a public address only), and an answer of server-sent events is cut after three; both reach the model as a
  `<live-feed>` sample. If any isn't working, nothing is planned: the chat gets the reason per URL and a
  choice between a working HTTPS URL and "use sample data". If all work, their trimmed real responses go to the planner
  as a system note, so the screens are planned around the fields the API returns.
- **Suggesting and asking.** When an app's core is live online data (weather, currency, Pokémon, news...) and the person
  gave no URL, the planner asks once, in a short reply with no plan, for permission to use one to three free, keyless APIs
  it names with full URLs (`API_SUGGESTION_RULES`). The person can also send their own or choose sample data. The reply is
  recognised by its text (`isApiQuestion`: it asks something and gives an address, or names an API; the planner never called a tool for it when tried), and `testSuggestedApis`
  probes its URLs before the question is saved: a dead one gets one unbilled rewrite, and one that is still dead is named
  as unusable. The URLs that answered are kept in the message's `pipelineData` (`{ apiQuestion, suggestedApis }`), which
  phase `draft` follows. Later turns carry `API_ASKED_NUDGE` and the suggested APIs' real responses, so it is not asked
  twice. What the person agreed to goes in the plan's `apis`; `agreedApis` drops any URL they neither gave nor were asked
  about, and the plan card lists the rest under "Live data". Self-contained apps (trackers, notes, journals) are never asked.
- **Build and edit.** A build probes the plan's `apis` and every URL in all the person's messages (`userMessagesText`) and gives the coder only
  the working ones, since a broken one was already reported and the person moved on; the screen prompt lets it write the
  fetching hook as a side file. An edit probes the URLs in its own instruction and keeps a broken one in the prompt so the
  coder asks rather than guesses. An edit that needs live data and names no API asks permission the same way
  (`ask_question`, tested by `testSuggestedApis`), and the person's answer resumes it.
- **Enforced.** Builds, edits and crash repairs run `agreedApisGate` (`verify/gates/agreed-apis.ts`) as an extra gate. A
  hook that calls a host the person never gave, agreed to, or already had in the app fails with `api_not_agreed`, which
  sends the coder to ask. A new address on a host already in use is called once and fails with `api_not_working` if it
  doesn't answer, so an address written from memory can't ship as "live" data.
- **Safety.** The backend makes these requests on a user's behalf, so `safeGet` only connects to public addresses
  (resolved once and pinned, one retry on the host's next address when the first doesn't answer, re-checked on every redirect, no URL logins, 8 s deadline, 64 KB cap).

The hooks are ordinary app files the AI edits when a feature needs an
action (pin, follow); the coder prompt tells it so, and tells it how to add the field the action sets with
`patch_manifest` on `/collections/...` (`verify/prompts.ts`). Anything remembered about a collection's records
(pinned, done, a custom order) is a field on that collection, not a store of record ids, so it syncs once connected.
An update clears a field with `null` (each collection has a `<Type>Patch` type allowing it); the connected hook also
sends `undefined` as `null`, since JSON would drop it. Seed records get a `createdAt` when the model writes none.

**Settings (`hooks/useSettings.ts`).** Preferences (units, an alert switch) share one hook, `useSettings()` -> `{ settings, set }`
(`app-project/settings-layer.ts`), stored on the phone in every mode, so what the settings screen saves reaches every screen.

**Accounts (`hooks/useAuth.ts`).** An app with a sign-in screen (one whose collections carry access rules) also gets
`useAuth()` -> `{ user, isLoading, error, signIn, signUp, signOut }` (`app-project/auth-layer.ts`). Locally signing in
needs a password like the real backend does (sign-up at least 8 characters), so a sign-in screen without a password
field fails in the preview and the flow check too, and makes the app's one local user (`id: "local-user"`, the owner the local stores stamp on what it creates, so
`record.ownerId === user?.id` means "mine" in both modes, and a local "liked"/`toggle` only counts that user's rows);
connected, it uses `supabase.auth` and the `delete-account` function (a proxied app calls the
`/auth/*` routes) and refetches every other query
when the user changes. It swaps on connect/disconnect like a collection hook. An app built before it existed gets it
on its next edit (`missingAuthLayer`, from `verified-edit.ts`).

The policy gate's `data_layer_boundary` rule (`verify/gates/data-boundary.ts`) keeps it that way in an app that has
a hook layer: files under `app/` and `components/` may not import a store a hook wraps, `@/data/seed.json`, a client module (`@/lib/supabase`, `@/lib/api`),
`axios` or `@tanstack/react-query` (the root layout, which mounts the `QueryClientProvider`, is exempt). Like the line limit it
only blocks a file for *adding* a violation. An edit's context follows a screen to its hook and on to the store
behind it (`verify/context.ts`). It also shows, in a separate block, the other screens and components that save the same
data (`writersBehind`), because a list that looks wrong is often saved wrong by a form it never imports. In a connected app the prompt
also lists the current access rules (`describeAccess`), since the database refuses silently and no screen code can fix that.
A change to rules alone touches no file but still counts as a change. One that lets more people see or change records
(`openedAccess`) is not saved until the person agrees: the checked change is kept on the question's message
(`PendingEdit.approve`) and a plain "yes" saves exactly that, without running the model again; anything else goes back to the edit. Automatic repairs
(`unattended`, and crash repairs) have nobody to ask, so they never save such a change. Every edit and crash repair also gets a one-line-per-store list of all the app's
stores (`describeStores`: path, exported store, state fields), so a hook can find another collection's store, or the
right one, without the model asking or writing a duplicate. Converting an edited hook on connect/disconnect starts
from the platform's own version of it in the new mode (`platformVersions`), so it keeps the real stores.

Generated apps otherwise have no platform-owned data module. Through `agent/prompts.ts`
`TECH_RULES` ("State"), the AI itself decides how data lives in a screen, the same way a developer
writing a plain Expo app would:

- Data more than one screen reads or writes, or that would mean passing props down more than
  ~2 levels: goes behind an app-owned hook, `hooks/use<Name>.ts`, that screens import (see "The data
  layer" below). Before a backend is connected the hook wraps a Zustand store under `stores/<name>.ts`
  (`hooks/` and `stores/` are app-owned, see `shared/verify/ownership.ts`), persisted with `zustand/middleware`'s `persist` +
  `createJSONStorage(() => AsyncStorage)`, seeded from the platform-written `data/seed.json` and
  typed from `data/types.ts` (both still generated by `lib/app-project/templates.ts`
  `platformFiles()`, via `generateDataTypes`).
- Anything scoped to one screen: plain `useState`, no store.
- Once connected, the same shape through the provider's client (`@/lib/supabase`) inside `@tanstack/react-query`'s
  `useQuery`/`useMutation`/`useQueryClient`.
- `zustand`, `axios` and `@tanstack/react-query` are real packages the preview bundle, the
  verify engine's type-bundle and the exported `package.json` all understand
  (`shared/app-project/project.ts` `ALLOWED_PACKAGES`); `zustand` ships in every app's
  `package.json` by default (`lib/app-project/templates.ts` `packageJson()`), since local state
  always needs it.

**Added npm packages.** Beyond `ALLOWED_PACKAGES`, a project can add npm packages (`AppDoc.packages`, exact versions). They are installed once into a shared cache
(`.device/_pkgs`, `--ignore-scripts`, no shell), checked by the same gates through `paths` into that cache, pre-bundled with esbuild for the web preview, the render checks
and the phone (`_packages/<spec>.js`, which the phone runtime serves for the bare import), and kept in `package.json` by `pruneProject` for as long as a file imports them. A package with
native code can't run in any preview app: such an app has no phone preview, but its store build installs the package. See `docs/codebase-walkthrough.md` section 15b.

**Relations, uniqueness, derived values, queries.** A data-model field can be `type: "relation"` (`to`: the
collection whose record id it holds; `onDelete`: `cascade`, `setNull` (default) or `restrict`). In the database
that is a real foreign key (added `NOT VALID`, so rows from before it existed can't block it; every new write
is checked). A relation may point at its own collection (a reply's parent comment) and collections may point at
each other: every table exists before any foreign key is added, and seeding inserts every row with its relations
empty, then sets them in a second pass (`seedEmpty` in `postgres-data/data.ts`, used by both layouts). A collection may declare `unique`
sets (a unique index, e.g. `[["post", "ownerId"]]` so a person likes a post once). Declared `derived` fields
(`{ count: "likes.post" }`, `{ exists: "likes.post", by: "owner" }`) are computed in SQL on every read, never
stored; a count ignores the child collection's read rule (it exposes no rows). The `query` op
(`shared/app-runtime/query.ts` validates and normalises it, `postgres-data/query-sql.ts` compiles it) filters
(AND only), sorts by up to two keys and pages by keyset cursor (compared at millisecond precision, the
precision a cursor carries); relation expansion happens in the dispatcher by querying the parent collection
through the same access rules. `relation` is added in one place per layer (the field-type lists in
`data-model-types.ts`, `data-model.ts`, the manifest schema and `PG_TYPE`), and `repairRelations`
(`shared/app-runtime/data-model.ts`) quietly makes whatever the AI writes consistent (a relation to nothing
becomes a string, a dangling seed reference is cleared).

**Field types.** `string`, `text`, `number`, `boolean`, `date` (a day), `datetime` (a moment), `image`, `enum`,
`relation`, `list` (several short texts: tags, weekdays, ingredients), `json` and `location` (`{ lat, lng }`). The
type list lives once, `FIELD_TYPES` in `shared/app-runtime/data-model.ts` (the manifest schema reuses it). In the
database `date`/`datetime` are `timestamptz`, `list` is `text[]`, `json` and `location` are `jsonb`; the proxied
server and the sample records of every connected app send those as text (`toColumnValue`), JSON with a
`::text::jsonb` cast, since for a bare `jsonb` parameter the driver encodes the text again and the app reads back a
string. Locations stored that way before the cast are repaired at the next schema sync (`repairLocationDdl`). A direct Supabase app's
client sends them as JSON. Generated types: `string[]`, `Json` and `GeoPoint | null`. `shared/app-runtime/field-values.ts`
(copied into a self-host export) shapes values the AI writes loosely ("1,3,5" becomes a list, `latitude`/`longitude`
becomes a point). Queries sort and filter a `datetime` like a `date`; a list, JSON or location field takes only
`isNull` (screens filter those themselves). A reminder can fire at a `datetime` or repeat on a `list` of weekdays.
Every stored time is UTC, the same moment on every phone; the app shows it in the phone's own timezone through
`@/format` (`formatTime`, `formatDate`) and saves one with `toISOString()` (the coder is told both). Sample times
start from the creator's clock: the browser sends its timezone with each agent action, the run keeps it
(`RunInput.timeZone`, `LiveRun.timeZone`), the seed prompt asks for the creator's own clock time with no offset
(`2026-12-27T19:30:00` for 7:30 pm), and `seedsToUtc` (`agent/time-zone.ts`) converts each one to UTC, since a
model gets timezone arithmetic wrong. A time it writes with UTC's offset is read as the creator's clock time too
("7am" never means 07:00 UTC there); any other offset already names the moment. Only the collections the AI just
seeded are converted, so a stored time is never shifted twice. The prebuild that starts while the plan card waits
gets the planning run's timezone too, and it is part of the prebuild's key. A time written anywhere else without a
zone is pinned to UTC (`withZone`), since the preview would read it as the phone's local time and the database as UTC.

**Edits reach the data model.** The runtime, `data/seed.json`, `data/schema.json` (what a self-host export
reads) and the backend's tables all read `doc.data`, not the manifest. `docFromWorkspace` therefore rebuilds
`doc.data` from the manifest whenever an edit changed it (`dataFromManifest`, keeping seeds, settings, the demo
user and the hash so local data isn't reseeded) and rewrites the two data files. The backend's schema sync is
keyed on the provider's `schemaHash` (for a direct app, the generated SQL), not on the plan hash, so an edit that adds
a field syncs and a re-seed doesn't. Without this an edit changed `data/types.ts` and nothing else.


### Maps

`MapView` from the platform module `@/map` takes `markers`, a `route`, `me`, `center` and `zoom`, in the shape of a `location` field.
Android draws it with MapLibre (`@maplibre/maplibre-react-native`) from OpenFreeMap's styles, iPhone with Apple Maps
(`react-native-maps`); neither needs a key. The module loads only its own platform's package, because MapLibre's code throws in
Expo Go. The browser preview runs the same module over MapLibre's browser build (`frontend/preview-runtime/shims/map.tsx`), a script of its own
(`public/preview/maps.js`) that only a screen with a map loads; the frame's policy allows its worker (`worker-src blob:`). The
headless checks never load it: they get the pins as buttons. `prune.ts` adds both packages and the build plugin with the first
import of `@/map`, and asks Android phones for Tendril app 6. App code that imports a map package itself is refused by the policy gate.
What is left to test: [maps-in-published-apps.md](maps-in-published-apps.md).

### Pluggable providers

Other external services sit behind interfaces too:

| Seam | Interface | Picked in | Today |
|---|---|---|---|
| Builder sign-in | `IdentityProvider` (`lib/identity/types.ts`): `signUp`, `signIn`, `getSessionUser`, `signOut` | `lib/identity/index.ts` (`identity`) | Supabase Auth for the password check + our own `user_sessions` (`identity/supabase.ts`, `identity/sessions.ts`) |

Every table in the platform database has row level security on with no policies (`backend/db/sql/zz-row-level-security.sql`), so Supabase's public REST API reaches no data; the backend connects as the tables' owner and is unaffected. A new table must be added to that file, which `db/__tests__/rls.test.ts` enforces.

- **Identity.** Sign-in is email + password only. `users.id` is the identity provider's user id (a
  Supabase Auth id today), so a replacement must keep existing ids or ship a migration mapping them.
  Supabase Auth only verifies the credentials: its access tokens last about an hour and its refresh
  tokens rotate, which doesn't fit a 30-day cookie that server-rendered pages can read but not update.
  So after a successful sign-in the backend closes the Supabase session and issues its own random
  token, stored hashed in `user_sessions` (30 days). The `anything_session` cookie holds that token,
  sign-out deletes the row (immediate revocation), and a session lookup is a local database read
  instead of a remote call. "Confirm email" can be on or off in Supabase Auth: with it on, sign-up
  gets no session back, makes no one signed in and answers `202 { confirmationSent: true }` (the browser
  says "check your email"); the credits are only granted at the first confirmed sign-in (`ensureUser`).
  Creating a new account (any sign-in method, including Google and GitHub) is limited to 5 per IP per hour (`ensureUser`'s `mayCreate` gate; returning users are never counted), and no sign-in method creates an account for a short list of disposable-email domains (`ensureUser`)
  (`shared/auth-validation.ts`). **Google sign-in** goes through Supabase's
  OAuth: `GET /api/auth/google` redirects to Supabase, which sends the browser to Google and back to the
  frontend's `/auth/callback` page with a one-time code in the query. It uses PKCE: `GET /api/auth/google` makes a
  verifier, keeps it in an httpOnly `oauth_verifier` cookie and sends only its S256 challenge, so a code made in
  someone else's browser (login CSRF: a crafted callback link) can't be redeemed in a victim's. The page posts the
  code to `POST /api/auth/oauth`, where the backend redeems it with the cookie's verifier
  (`signInWithCode`, so nothing the browser says is trusted), closes the Supabase session and issues our own,
  exactly as for a password sign-in. The first sign-in grants the free credits (`ensureUser`), and an email that
  already has a password account is the same Supabase user, so it never gets them twice. GitHub sign-in is the same flow
  (`GET /api/auth/github`; an account with no verified email is turned away with an explanation).
  **Password reset** reuses that PKCE pattern with its own `reset_verifier` cookie: `POST /api/auth/forgot`
  asks Supabase (`/recover`) to email a link that returns to the frontend's `/auth/reset` page with a code, and
  `POST /api/auth/reset` redeems it (`resetPassword`), sets the new password with that short-lived Supabase
  session, deletes all of the user's `user_sessions` rows and signs them in with a new one. The request side
  answers 200 whether or not the address has an account and is limited per address and per IP. Needs
  `{FRONTEND_URL}/auth/reset` in Supabase's Authentication → URL Configuration redirect allow-list.

---

## 7. Project Export (Download as ZIP + Push to GitHub)

The workspace allows creators to export the complete generated Expo project outside Tendril:

1. **Download as ZIP** (`lib/app-project/zip-export.ts`, `/api/projects/[projectId]/export/zip`):
   - Merges workspace files (`workspaceFromDoc`), generic scaffold files (`scaffoldFiles(null)`: `babel.config.js`, generic `metro.config.js`, `.gitignore`), and a generated `README.md` (`readmeFile(projectName)`).
   - If the project's backend is connected, `lib/backend` is the remote variant (above), and the export also gets the provider's self-host files: `server/`, `server/.env.example`, `.env.example` and a README section with step-by-step instructions (keep using the hosted backend, or run your own server and deploy it). GitHub push exports the same file set.
   - **Store settings** (`services/store/`): `buildExportFileMap` returns `{ files, binaries }`. When the creator has saved store settings (`project_store_settings`: home-screen name, icon and splash in S3 under `store/<projectId>/`, splash colour, permission texts, privacy/support URLs), `storeExportFiles` adds the images as binaries at `assets/store/icon.png` / `splash.png` and `applyStoreSettings` points `app.json` at them, sets the name, configures `expo-splash-screen`, and puts each permission text on the config plugin the app already uses (a text for an unused permission never adds a plugin). An image storage can't return is left out rather than breaking the export. ZIP, GitHub push and publish all go through this, so they ship the same app.
   - Bundles files into an in-memory ZIP buffer with JSZip (DEFLATE compression) and streams with `content-disposition: attachment; filename="<slug>.zip"`.
   - Client triggers download via Axios blob mutation and hidden anchor tag.

2. **Push to GitHub** (`lib/github/**`, `components/workspace/github-push-dialog.tsx`):
   - **OAuth Connect** (`/api/github/connect`, `/api/github/callback`):
     - Pinned with signed HMAC state cookie (`gh_connect`), requests the `repo workflow` scopes (`workflow` lets Publish write the GitHub Actions workflow files).
     - Tokens encrypted at rest using AES-256-GCM (`lib/crypto/secret-box.ts`) with `SECRETS_ENCRYPTION_KEY`.
     - Stored in `github_connections` table (`userId`, `accessTokenEnc`, `githubLogin`, `githubUserId`, `scope`, `status`).
   - **Repository Link Tracking**:
     - `project_github_links` table records the linked repository (`repoOwner`, `repoName`, `lastBranch`, `lastCommitSha`) per project.
   - **Safe push algorithm** (`lib/github/push.ts`, rules in `lib/github/sync-rules.ts`):
     - Step 1 (`resolving-repo`): creates a new repo or verifies an existing target repo.
     - Step 2 (`reading-branch`): checks ref for target branch or base branch (404 implies empty repo, no parent).
     - Before building the tree, the push reads the branch's tree (`GET /git/trees/<sha>?recursive=1`) and, pushing to the linked branch, compares it with the tree of `lastCommitSha` (Tendril's last push). If files the push would write, or app source it would delete, changed in between, it throws `RemoteDivergedError` (`409 remote_diverged`, shown as "Pull changes" / "Overwrite on GitHub") unless `overwrite` is set. Edits to `package.json`, its lockfile and `.github/` never count (the build workflow commits them), and publish, web deploy and update pushes are checked the same way. A README already on the repo is not rewritten.
     - Step 3 (`building-tree`): calls `POST /repos/.../git/trees` with inline blob contents for the app's files and `base_tree` set to the branch's current tree, so anything Tendril doesn't own survives (the creator's workflows, docs). App source the app no longer has (a deleted screen) is removed with `sha: null` entries, so only Tendril-owned paths are ever deleted. An empty repo has no tree to build on and gets a full tree. Binary files (the store icon and splash) are first uploaded with `POST /repos/.../git/blobs` (base64) and enter the tree by sha.
     - Step 4 (`committing`): calls `POST /repos/.../git/commits` referencing the tree and parent commit (if existing).
     - Step 5 (`updating-branch`): updates branch ref with `PATCH /repos/.../git/refs/...` (fast-forward) or creates ref with `POST /repos/.../git/refs` (new branch or first commit).
   - **Pull** (`lib/github/pull.ts`, `POST /api/projects/:id/github/pull`): diffs the repo's head tree against the tree of `lastCommitSha` and keeps the changes to app source files (`isPullable`: `isAppOwned`, so not compiler-owned files, kit, theme or config). They become a `ChangeSet` of writes and deletes that runs through `verifyChange` (parse, policy, type-check, render), exactly like an AI edit, so code the builder would refuse can't come in this way. If it passes, `docFromWorkspace` + `commitSnapshot` record a new version ("Pulled from GitHub @ <sha>"), `lastCommitSha` moves to the head, and the phone build refreshes. If it fails nothing changes and the diagnostics are returned. Refused while an agent run is active, over 50 files, or for a binary or over-200 KB file. See **Import** below for the other direction.
   - **Import** (`lib/github/import.ts`, `POST /api/projects/import/github`): every export (ZIP, GitHub, publish) carries `.tendril/project.json` (`app-project/tendril-meta.ts`): the manifest, theme, data model, hashes, and the files Tendril owns (everything except app source and the shared kits, which `platformKitUpdates` restores). The repo can't supply those, and it supplies the app source, so an import combines them: `readTendrilMeta` validates the file strictly (the repo isn't trusted: manifest schema, no unsafe paths, app source in the file ignored), the app's source files are read from the repo's tree, and `verifyChange` checks the result as it would an AI build. `docFromWorkspace` then builds the doc (screens come from the manifest and their files), and a project is created like a remix (row, `commitSnapshot` as version 1, `project_github_links` with the head commit as baseline; the row is removed if saving fails). Refused for repos without the file, apps that were connected to a backend, and checks that fail. Importing any Expo Router repo would need a manifest derived from its code, and is planned for later. The GitHub OAuth flow can start from the home page (no `projectId`) and returns there.
   - **Real-Time Step Progress**:
     - Push route (`/api/projects/[projectId]/github/push`) streams Server-Sent Events (`text/event-stream`, using generic helper `lib/http/sse.ts`) reporting step transitions (`resolving-repo` → `reading-branch` → `building-tree` → `committing` → `updating-branch`) and final done/error payloads.
     - UI displays real-time step checkmarks and spinners.

---

## 8. Publish / EAS builds & Web Hosting

The Publish subsystem enables users to export their generated Expo apps either as native installable packages (`.apk` / `.aab` for Android, `.ipa` for iOS) or as live websites via Expo EAS Hosting. Because the backend (a single Express server on Render) cannot run native mobile compilation or heavy export jobs itself, the architecture pushes the compute cost onto infrastructure the user already owns: their own connected GitHub repository (GitHub Actions compute) and their own Expo / EAS account (cloud build workers and hosting).

```mermaid
flowchart TD
    User["Creator / UI"] -->|"Publish Native (platform, format, version)"| API["Publish Route\n/api/projects/[id]/publish"]
    User -->|"Publish Web"| WebAPI["Web Deploy Route\n/api/projects/[id]/publish/web"]
    API -->|"Ensure identity"| IdentityDB[("project_app_identities")]
    WebAPI -->|"Ensure identity"| IdentityDB
    API -->|"Insert queued row"| BuildsDB[("builds")]
    WebAPI -->|"Atomic claim (status: queued)"| WebDeployDB[("web_deployments")]
    API -->|"dispatchProjectWorkflow"| Dispatch["Shared Dispatch Helper\n(lib/publish/dispatch.ts)"]
    WebAPI -->|"dispatchProjectWorkflow"| Dispatch
    Dispatch -->|"Push app.json + eas.json + workflow"| GHRepo["User's GitHub Repo"]
    Dispatch -->|"Upsert EXPO_TOKEN & WEBHOOK_SECRET via libsodium"| GHSecrets["Repo Actions Secrets"]
    Dispatch -->|"workflow_dispatch"| GHA["GitHub Actions Runner\n(eas-build.yml / eas-web-deploy.yml)"]
    GHA -->|"eas build --wait --json"| EASCloud["Expo EAS Build Cloud"]
    EASCloud -->|"Artifact (.apk / .aab / .ipa)"| EASStorage["EAS Hosted URL\n(~30-day retention)"]
    GHA -->|"report-build.js (HMAC signed)"| Webhook["Publish Webhook\n/api/publish/webhook"]
    Webhook -->|"Update status (ready / failed)"| BuildsDB
    GHA -->|"npx expo export -p web\n+ report-web-deploy.js --ping"| WebWebhook["Web Webhook\n/api/publish/web-webhook"]
    GHA -->|"eas deploy --prod --json\n+ report-web-deploy.js"| WebWebhook
    WebWebhook -->|"Update stage/ready (url) / failed"| WebDeployDB
    BuildsDB -->|"trigger: pg_notify('project_status')"| Listener["LISTEN connection
(services/http/project-events.ts)"]
    WebDeployDB -->|"trigger: pg_notify('project_status')"| Listener
    Listener -->|"SSE: GET /api/projects/:id/status-stream"| User
    User -->|"refetch invalidated query"| BuildsDB
```

Build and web-deploy status is **pushed, not polled**. `db/sql/status-notify.sql`
installs `AFTER INSERT OR UPDATE` triggers on `builds`, `web_deployments`, `web_deploy_runs`
that `pg_notify` the table and project id (never row data). One backend
`LISTEN` connection fans these out to open `status-stream` SSE connections; the browser then
invalidates the matching React Query key and refetches through the normal authenticated GET.
`LISTEN` needs a session-pinned connection, so the listener uses `DIRECT_URL` (a
transaction-mode pooler drops it). When the listener reconnects it sends a `resync` event,
because notifications sent while it was down are lost.

### Key Architectural Components

1. **GitHub-Actions-in-User's-Repo Compute & Shared Dispatcher**:
   - `dispatchProjectWorkflow()` in `lib/publish/dispatch.ts` unifies pushing workflow files and code, upserting repository secrets, and dispatching GitHub Actions runs with automatic workflow run correlation.
   - For native builds: commits `eas.json`, `.github/workflows/eas-build.yml`, and `.github/scripts/report-build.js` along with version-patched `app.json`.
   - For web hosting: commits `eas.json`, `.github/workflows/eas-web-deploy.yml`, and `.github/scripts/report-web-deploy.js` with identity-patched `app.json` (no version bump). Runs `npx expo export -p web` followed by `eas deploy --prod --json`.
   - Workflows run with `continue-on-error: true` and `if: always()` report scripts to ensure terminal outcomes are always reported back.

2. **Sealed-Box Secret Delivery**:
   - Repository Actions secrets (`EXPO_TOKEN` and `PUBLISH_WEBHOOK_SECRET`) are encrypted in-memory using libsodium's `crypto_box_seal` with the repository's Actions public key (`GET /repos/{owner}/{repo}/actions/secrets/public-key`), then uploaded idempotently via `PUT /repos/{owner}/{repo}/actions/secrets/{name}`.

3. **Database Schema & Current-State Web Deployments**:
   - `builds`: Append-only build records for native packages. Retrying a build inserts a new record rather than mutating the old one. A partial unique index `builds_one_active_per_target` on `(projectId, platform, format) WHERE status in ('queued', 'dispatching', 'building')` provides database-level enforcement against concurrent duplicate builds.
   - `web_deployments`: Current-state row per project (`projectId` primary key). Tracks current status (`queued` → `dispatching` → `building` → `deploying` → `ready` / `failed`), workflow correlation info, and live production `url`. Rerunning `eas deploy --prod` updates the existing site in place; the `url` is preserved across republishes.
   - `project_app_identities`: Stores immutable package name (`androidPackage`) and bundle identifier (`iosBundleId`) seeded from initial `app.json`, plus EAS metadata (`easProjectId`, `expoOwner`) populated lazily.
   - `expo_connections`: Stores user's Expo Personal Access Token, encrypted at rest using AES-GCM via `lib/crypto/secret-box.ts`.

4. **Webhook Trust Boundary & HMAC Verification**:
   - The webhook routes (`/api/publish/webhook` and `/api/publish/web-webhook`) have no user session; their trust boundary is strictly authenticated via a Stripe-style HMAC-SHA256 signature in the `x-publish-signature: t=<timestamp>,v1=<hex>` header.
   - The server-wide `PUBLISH_WEBHOOK_SECRET` never leaves the server. Each project gets a derived key (`projectWebhookSecret` in `webhook-auth.ts`), and that key is what is stored as the `PUBLISH_WEBHOOK_SECRET` Actions secret in the builder's repo. Builders control their repo's workflows, so a shared secret there would let any builder sign callbacks for every other project. The handlers look up the build/run first and verify the signature against the key of the project that owns it; an unknown id answers like a bad signature.
   - Report scripts compute HMAC-SHA256 over `${timestamp}.${rawBody}` using that derived key (the repo secret).
   - Web deploy reports include a mid-workflow ping (`stage: "deploying"`) when export succeeds and `eas deploy` begins, allowing the UI to present accurate progress stages.
   - Status updates are idempotent: payloads received for builds or web deployments already in a terminal state (`ready` or `failed`) return 200 immediately.

5. **Credentials Failure Detection**:
   - EAS error logs are inspected in the report script for missing Apple Developer signing credentials (distribution certificate / provisioning profile). If detected, `needsIosCredentials` is set to 1, prompting the UI to display dedicated Apple credentials setup instructions.

6. **When a report never arrives (report sweeper)**:
   - Every workflow's final report step writes its payload to `tendril-report.json` before posting it, and a last step (`if: always()`) uploads it as the `tendril-report` run artifact (7 days).
   - `publish/report-sweeper.ts` runs every 2 minutes (started when the server listens). It looks for builds, web deploy runs, OTA updates and store submissions still in flight 3+ minutes after dispatch that have a GitHub run id. Once that run is `completed`, it downloads the artifact with the creator's stored GitHub token and applies it through the same functions the webhooks use (`publish/reports.ts`, `applyUpdateReport`, `applySubmitReport`). It skips the webhook signature: its timestamp would be too old, and the report is read from the creator's own repo and the run Tendril dispatched. A finished run with no report fails the item with a link to its log; a run that no longer exists fails it too. Items never matched to a run fail after 2 hours.
   - Results are applied only while the item is in flight (`markReady`/`markFailed`/`markBuilding` are conditional), so a late webhook and the sweeper can both deliver and the first one wins.
   - The native build workflow also pings `stage: "building"` before `eas build`, and **Stop** cancels the GitHub Actions run (`POST .../actions/runs/{id}/cancel`, best effort). An EAS build already handed to Expo keeps going there.

7. **Over-the-air updates (EAS Update)**:
   - **Builds are update-capable.** `eas.json` profiles set `channel: "production"`; `patchAppJsonForPublish` sets `runtimeVersion: { policy: "fingerprint" }` and, once the EAS project id is known, `updates.url = https://u.expo.dev/<id>`. The build workflow runs `npx expo install expo-updates expo-linking` (SDK-matched versions; `expo-linking` because the runner installs with `--legacy-peer-deps`, which skips `expo-router`'s peers while EAS's own install adds them, and a different native module set means a different fingerprint), commits package.json + lockfile, and after `eas init` runs `configure-updates.js`, which sets `updates.url` from `extra.eas.projectId` (a project's first build). Each build stores a `native_hash` (`publish/native-hash.ts`: dependencies + native app.json fields, version and EAS-filled fields excluded).
   - **Publishing** (`publish/ota.service.ts`, `POST /api/projects/:id/updates`): the same checks as a build (`publish-context.ts`), plus a ready build with a native hash and no update in flight. The files are prepared exactly like a build's (`native-export.ts`) at the installed build's version; if their native hash differs from the build's the request is refused (`409 needs_new_build`), because Expo's fingerprint runtime would hold such an update back silently. Otherwise an `ota_updates` row is queued and `eas-update.yml` is dispatched: it installs the same dependencies and runs `eas update --channel production --environment production` (required for SDK 55+), with `shell: bash` so `pipefail` makes a failed publish fail the step. `report-update.js` signs the step's outcome (and the update group id, when `--json` output has one) to `POST /api/publish/update-webhook`, same per-project HMAC as builds. Status changes reach the browser through the `ota_updates` notify trigger.
   - The fingerprint is computed twice, on the runner (`eas build` / `eas update`) and on EAS, and the build fails if they differ. Two things keep them equal: the generated `.gitignore` lists `/android` and `/ios` (EAS generates them during the build), and `expo-linking` is never pruned and is installed explicitly in both workflows.
   - Apps built before this need one rebuild to receive updates. Rollback is not built yet.

8. **Store submission (`eas submit`)**:
   - **Store keys** (`store-credentials/`, table `store_credentials`, per user): an App Store Connect team API key (key ID, issuer ID, `.p8`) or a Google Play service-account JSON. Checked on save (Apple: an ES256 token and `GET /v1/apps?limit=1`; Google: an RS256 assertion exchanged for an `androidpublisher` token, which doesn't touch Play, so it can't prove Play Console access), then stored encrypted with `secret-box.ts`. Only the key ID or service-account email is ever sent back.
   - **Submitting** (`publish/submit.service.ts`, `POST /api/projects/:id/builds/:buildId/submit`): a `ready` AAB or IPA with an EAS build id, a key of the right store, no readiness blocker (privacy URL, icon, placeholder bundle ID), a valid Play track or App Store Connect app ID (saved to `project_store_settings.asc_app_id`), the usual publish context, and no submission of that build in flight. A `store_submissions` row is queued, the key is written to a repo secret (`GOOGLE_PLAY_SERVICE_ACCOUNT` / `ASC_API_KEY`, as JSON), and `eas-submit.yml` is dispatched with the export at the build's version (a push replaces the repo tree, so the workflow files travel with every dispatch).
   - **The workflow** installs dependencies (eas-cli loads the app config's plugins), then `configure-submit.js` writes the key to a file in `$RUNNER_TEMP` and adds a `tendril` submit profile to `eas.json` (`serviceAccountKeyPath` + `track`, or `ascApiKeyPath` / `ascApiKeyIssuerId` / `ascApiKeyId` / `ascAppId`, which non-interactive iOS submits require). `eas submit --platform <p> --id <easBuildId> --profile tendril --non-interactive --wait` runs with `shell: bash` so `pipefail` makes a failure fail the step. `eas submit` has no `--json`, so `report-submit.js` reports the step's outcome and, on failure, the end of its log, to `POST /api/publish/submit-webhook`; the report is also kept as the `tendril-report` artifact for the sweeper. Status reaches the browser through the `store_submissions` notify trigger.
   - **Store-side setup stays manual**: the app must exist in App Store Connect / Play Console with the same bundle ID. Expo's docs say `eas submit` can make a new Play app's first upload (internal track); Google's API docs still say the first upload must be done in Play Console, so the wizard says what to do if Play refuses. iOS builds still need signing credentials set up with `eas credentials` (letting the stored ASC key manage signing is deferred).

---

## 9. Persistence

**Hosting.** The platform database (users, projects, messages, agent runs, builds, ...) is
Postgres on **Supabase**, as are sign-in (Supabase Auth plus our own sessions) and
object storage. "Connect Backend" provisions separate Supabase projects in creators' *own* accounts.
The backend uses two connection strings, both in `backend/.env`:

| Variable | Points at | Used by |
|---|---|---|
| `DATABASE_URL` | Supabase pooler, transaction mode (port 6543) | App queries (`backend/db/index.ts`, `prepare: false` because transaction mode can't hold prepared statements) |
| `DIRECT_URL` | Session-pinned connection (direct, or the pooler in session mode, port 5432) | `drizzle-kit migrate`, `npm run db:sql`, and the status `LISTEN` connection |

Every query is a network round trip, so keep the Supabase region next to wherever the backend
runs. A project's region is fixed when it is created and cannot be changed afterwards; moving
means creating a new project, rebuilding the schema with the commands below, and swapping the two
env values.

**Object storage.** Project assets and device-preview bundles live in a private bucket on Supabase
Storage, reached through its S3-compatible endpoint by `backend/src/services/storage.ts` (the generic
AWS S3 client with `forcePathStyle`, so any S3-compatible store works by changing `S3_ENDPOINT`,
`S3_REGION`, `S3_BUCKET` and the key pair). Downloads go through short-lived presigned URLs.
The access key bypasses row-level security, so it is server-only. Objects uploaded with
`Content-Encoding: gzip` (device bundles) come back with that header for clients that accept gzip and
decompressed for clients that don't; the phone check hashes the raw bytes after decoding, which is
unaffected. Creators' apps keep their files in their own projects, not in this bucket.

**Building the schema on an empty database:** `npm run db:push` (drizzle migrations), then
`npm run db:sql` (all `db/sql/*.sql`, idempotent). Nothing else is needed. Existing data is moved
separately (`pg_dump --data-only` / `pg_restore`); neither command copies rows.
`npm run db:diff` (`SOURCE_URL=... TARGET_URL=...`, read-only on both) compares the `public`
schema of two databases (columns, constraints, indexes, triggers) and exits 1 on any difference;
use it to check a new database against a live one before moving data.

The schema is declared once in `backend/db/schema.ts` (the type source for every query), but two
mechanisms create tables, split by `drizzle.config.ts` `tablesFilter`:

- **Drizzle-managed** (`npm run db:generate` → `backend/drizzle/*.sql`, applied by `npm run db:push`):
  `users`, `user_sessions` (builder sign-in sessions; hashed token, 30-day expiry; named to stay
  apart from Supabase's own `auth.sessions`), `agent_runs` / `agent_events` (run mutex + SSE log),
  `provider_connections` / `app_backends` (backend-connect feature, secrets encrypted via `lib/crypto/secret-box.ts`),
  `builds` / `project_app_identities` / `expo_connections` / `web_deployments` / `web_deploy_runs`
  (Publish / EAS builds and web hosting: partial unique index `builds_one_active_per_target`, the
  current-state deployment row plus its run history, encrypted Expo credentials). (`device_builds`, the per-project
  phone build, was dropped by migration 0026 once the phone runtime replaced it.)
- **Hand-applied SQL** (`backend/db/sql/*.sql`, applied by `npm run db:sql` → `backend/scripts/migrate-sql.mjs`,
  every file idempotent, so it is safe to run on every deploy):

  | File | Creates |
  |---|---|
  | `snapshots.sql` | `app_snapshots` (version history) |
  | `github.sql` | `github_connections` / `project_github_links` (encrypted GitHub tokens, repository links) |
  | `llm-usage.sql` | `llm_usage` (see below) |
  | `image-library.sql` | `image_library` (curated seed photos, with a generated weighted `tsvector` column and a GIN index for full-text search) and `image_library_misses` (gap tracker for queries nothing matched, with an upsert hit counter). It also repairs a database built from migrations, where Drizzle declared `search` as a plain column |
  | `project-visibility.sql` | `projects.is_public` / `public_slug` (+ partial index) for public sharing |
  | `project-design-doc.sql` | `projects.design_doc` (the creator's own `design.md`; null = the built-in default) |
  | `platform-parity.sql` | the unique index on `users.email` and the indexes on `projects.user_id` / `messages.project_id`, which the migrations don't create |
  | `status-notify.sql` | the `pg_notify('project_status')` triggers behind `status-stream` (§8) |
  | `agent-jobs.sql`, `app-backends.sql` | `create table if not exists` definitions of tables Drizzle also manages (`agent_runs` / `agent_events`; `provider_connections` / `app_backends`). `app-backends.sql` additionally `add column if not exists`-es every column, so a table made by an older copy catches up |
- **Model-call usage** (`llm_usage`, `backend/src/services/usage/`): every model call stores one row with its
  tokens (input, output, cached, reasoning), whether it was a repair of our own failed draft (`is_repair`: set
  by `runChange` for every call after the first and by the shell fixer, and never billed), the cost the AI gateway reports (`usage.cost`, INR, plus its
  input and output parts from `cost_details`), the agent,
  the model and the latency. The agents SDK drops the gateway's cost field, so `recordModelCall` reads the raw
  usage itself: from the reply's `providerData` for non-streaming calls (`runWithTools`, the coders,
  backend provisioning) and from the last raw chunk for streaming ones (the planner). The run, project, build
  step and screen come from an `AsyncLocalStorage` context (`usage/context.ts`) that `executeRun`'s `step()`,
  `buildScreen`, the foundation/shell/fixer calls and the repair endpoint set, so the adapters never need
  those ids passed in. Recording is fire-and-forget and never throws. Only successful calls are recorded: a
  call that errors (including a cut-off reply) returns no usage. The table has no foreign keys on purpose, so
  spend history survives a deleted project (see Retention below).
- **Mirrored, not generated**: `projects` (holds `prompt`, `preview_screens` as the whole `AppDoc`
  JSON, `current_version`, `assets`, `design_doc`, `is_public`, `public_slug`, `engine`) and
  `messages` (chat history + plan/pipeline data). The first migration (`0000`) creates them on an
  empty database, but `drizzle.config.ts` `tablesFilter` leaves them out of `drizzle-kit generate`,
  so a future change to either table needs hand-written SQL in `db/sql/` (as the two `projects`
  column files above did), not `npm run db:generate`.
- **Retention.** Finished `agent_runs` rows are pruned after two days by an hourly sweep across all projects (`pruneFinishedRuns`, started by `agent/dispatcher.ts`; `KEEP_FINISHED_S` in `run-store.ts`; their `agent_events` go with them by `on delete cascade`), which is why per-run cost views group `llm_usage` by `run_id` instead.

---

### Agent traces

`services/tracing` records what the builder agent does, for the admin pages at `/admin/traces`. It is separate from `llm_usage`, which stays the source for billing.

```
turn (a run, repair, canvas edit, theme switch, prebuild, design pick, photos)
  └─ step / screen ─┬─ llm      (one per model request)
                    ├─ check    (one per verification gate, with its files, findings and parts)
                    ├─ browser  (Chromium: launch, page load, each measure, flow step, screenshot)
                    ├─ db       (reads and writes of the project, chat and versions)
                    └─ image    (one per generated photo, with its cost)
        │ push, no await
        ▼
  in-memory queue (50 MB cap, oldest dropped) ── every 2 s ──> agent_spans + trace_blobs
```

- Model calls are captured at the gateway client's `fetch` (`services/agent/config.ts`), so SDK retries and failed requests are spans too. The writer, not the request, parses the bytes.
- Everything that takes time in a run is a span, not only model calls: attempts and repair rounds, applying a change, package installs, API probes, waits. Waiting for a free slot (model, type check, render process, Chromium, memory) is `queue_ms` on the span that waited.
- The render check runs in a child process (jsdom), so it reports its per-screen timings in `GateResult.steps` and `traceGate` turns them into spans. Screenshots are recorded by size only.
- Content is masked for key-like strings, gzipped and stored once per hash. It is kept 14 days, span rows 90 days.
- A crash loses what was still queued; a deploy flushes it on SIGTERM. A call made outside a turn (a generated app's AI, scripts) is not recorded.

## 9a. Images: seed photos, AI generation, uploads

Three separate image paths, easy to confuse:

1. **Seed photos for a new app (build time, no user action).** The foundation agent's seeds call writes a
   description in each `image` field instead of a URL, as `"<subject>, <setting>"` ("flat white, ceramic cup on a
   wooden table"; a person is always `"portrait headshot, female|male"`). After it lands, `fillSeedImages`
   (`agent/seed-images.ts`) resolves every described field, four at a time (the chat shows "Finding product photos
   (n/total)"), and never leaves a description in the result (`shared/app-runtime/image-fields.ts` blanks any left over):
   - **Library first** (`services/image-library/match.ts`, `findLibraryImageByDescription`): Postgres full-text search
     in which **every subject word must match** (the `websearch_to_tsquery` ANDs and stems them) and the setting words
     only rank the matches. A single shared word is not enough, because it put a table lamp on "marble side table".
     The collection's `category` (the foundation agent's guess from `IMAGE_LIBRARY_CATEGORIES`: avatars, beauty, books,
     clothing, coffee, electronics, fitness, food, home, jewelry, movies, shoes, vehicles) is a hard filter when it is
     one of those. A portrait searches `avatars` only and also needs its gender word. No image is reused within one build.
   - **A miss is queued, not awaited.** It is recorded in `image_library_misses` and the field gets the photo's
     **final ImageKit URL immediately** (`/appforge/generated/<job id>.jpg?tr=w-800,q-80`), though no file exists there
     yet, and a row goes into `image_jobs` (at most 40 per build). The build carries on. A worker started from
     `index.ts` (`services/image-jobs/worker.ts`: polls every 5 s, 3 jobs at once, `for update skip locked` claims with a
     3-minute lease, so a restart resumes) generates the image (`imagekit/generate.ts` `generateImage`: Cloudflare
     Workers AI and the AI gateway, each the other's fallback), uploads it to exactly that path (`uniqueFileName: false`), adds it to `image_library`
     (`image-library/save.ts`) so the next app matches it for free, and marks the job done. A failure is retried twice
     (30 s, 2 min) and then marked `failed`; the daily free allowance running out holds the jobs until 00:01 UTC
     without using an attempt. Whatever the reason, a job still pending 30 minutes after it was queued is marked
     `failed` ("timed out"), checked on every poll. Portraits are never generated (a miss shows initials), and without Cloudflare and ImageKit
     credentials nothing is queued, so a miss stays blank as before.
   - **The app copes with the file not existing yet.** The URL is baked into the app's data (local stores and
     backends copy it), so it never changes; instead the kit's `Photo`, `MediaCard` and `Hero` (`app-project/kit-media.ts`)
     draw the themed gradient under every photo and, for a `/appforge/generated/` URL that fails to load, retry after
     5, 10, 20, 40 and 60 s, then every minute. Each retry appends `?r=N`: ImageKit's CDN keeps a 404 it already
     served for about half a minute, but a URL it has never seen works the moment the file is uploaded. A job that
     never succeeds just leaves the placeholder.
   - **A field that is blank** (a project built before descriptions, or a seeds call that failed) still gets the older
     lookup by the record's title or name (`findLibraryImage`: category filter, or two overlapping tokens without one,
     `MIN_RANK_THRESHOLD` 0.05), and a miss stays blank.

   The curated library itself is populated offline by `backend/scripts/seed-image-library.ts`, run from `backend/` with
   `node --env-file=.env --import tsx scripts/seed-image-library.ts <manifest.json> [--images-dir <dir>]` (the manifest is a JSON
   array of `{ file, category, description?, tags? }`; there is no npm script for it, despite the usage line in its header). It
   uploads each photo to ImageKit under `/appforge/library/<category>` and inserts the rows.
2. **Canvas image editor (user action).** The element editor's image section calls `/api/imagekit/generate`
   (an AI image from a prompt and optional style preset, rendered by the image providers below, or pollinations.ai without them, and re-hosted on ImageKit),
   `/api/imagekit/transform` (computes an ImageKit URL for "remove background", "upscale", "blur" and the like, from
   plain language or structured options, with no upload) and `/api/imagekit/upload` (the user's own file). The chosen URL
   is saved as an `imageSrc` canvas edit, i.e. a codemod on the element with no model call, then verified and
   committed like any edit. See `docs/api-reference.md` ("Images (ImageKit)").
3. **Assets the creator attaches to the first prompt** are not images for the app's UI by default: they go to
   object storage (`projects.assets`), are signed for the chat, and are served by `/api/app-files/:projectId/*`.

ImageKit credentials are `IMAGEKIT_PUBLIC_KEY`, `IMAGEKIT_PRIVATE_KEY`, `IMAGEKIT_URL_ENDPOINT`. Image generation has two
providers behind `generateImage`: Cloudflare Workers AI (`CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_WORKERS_AI_TOKEN`, 10,000 free
neurons a day, about 170 images) and the AI gateway's `/images/generations` (the chat `AI_API_KEY` and `AI_BASE_URL`, model
`IMAGE_MODEL`, default `recraft/recraft-v4.1-flash-v2`, which returns WebP that ImageKit serves as JPEG; Meta's image models are geo-blocked from India). Production tries
the gateway first and falls back to Cloudflare's free allowance; every other environment tries Cloudflare first, so local
testing doesn't spend gateway credits. Without a private
key, uploads return a simulated URL and generation returns the pollinations URL directly, so a fresh checkout still works.

---

## 10. Build & eval tooling

- **`frontend/scripts/build-preview.mjs`** — esbuild-bundles `frontend/preview-runtime/` into
  `frontend/public/preview/runtime.js`; runs automatically before `dev`/`build`, and `npm run watch:preview`
  rebuilds it on change (the third process of `npm run dev`).
- **`backend/scripts/seed-image-library.ts`** — bulk imports a manifest of curated photos into
  ImageKit (`/appforge/library/<category>`) and Postgres `image_library`, idempotent on re-runs
  (`curate-and-seed.ts` and `build-authentic-catalog.ts` build the catalog it reads).
- **`backend/scripts/device-deps.ts`** (`npm run device:deps`) installs the shared Expo dependency set, and
  **`backend/scripts/device-runtime.ts`** (`npm run device:runtime`) builds the phone runtime from it; run both on
  deploy when the dependency set changes.
- **`backend/scripts/run-flows.ts`** (`node --env-file=.env --import tsx scripts/run-flows.ts <app.json> [flows.json]`) — plays user flows (`AppPlan.flows`) on a saved eval app in the preview browser through `services/verify/flows.ts`, with no model calls, and prints each flow's pass or the failing step with what was on the screen.
- **`backend/scripts/verify-load.ts`** (`node --env-file=.env --import tsx scripts/verify-load.ts [projects] [screens]`) — verify throughput under load with no model calls: replays the newest `eval/runs` apps through the real gates as several projects building at once, and prints checks per minute, latency p50/p90 and a rough memory figure. Run it with different `VERIFY_CONCURRENCY` values before changing the default or the server size.
- **`backend/scripts/eval-responsive.ts`** (`npm --workspace=backend run eval:responsive`) — free responsive baseline: opens every screen of the
  `eval/fixtures` apps and the last 10 saved `eval/runs/apps-*` in Chromium at each phone profile and counts overflow, clipped, under-bar, overlap and broken-word problems
  per profile (`measureResponsive` in `gates/responsive.ts`). `eval-apps` scoring also counts the static responsive layout rules per app
  (`design.responsiveViolations`).
- **`backend/scripts/eval.ts`**, **`eval-apps.ts`** (`npm --workspace=backend run eval:apps`) + **`backend/eval/**`** — evaluation harness that runs the agent
  against fixed project fixtures and measures first-pass vs. verified-and-committed
  success rate and time-to-verified (current baseline on the `notes` fixture: 42%
  first-pass, 77% verified-and-committed, p50 21.1s). `eval-apps` also plays each app's user flows on the
  saved result (live runs and free `--replay`): a failing flow is a miss, the run prints "User flows passing",
  and `eval/history.jsonl` records `flowsPassed`/`flowsTotal` per app (`--history` shows a flows % column).
  Its main score is "Apps where every feature works": `eval/feature-tester.ts` has a model use the finished app
  towards hand-written goals (`features` in `eval/apps.ts`), since the planner's own flows grade the planner by its
  own plan. To compare two settings, run `--set core --repeat 2 --label <name>` for each, the second with
  `--plans <first run>` so both build the same plans. A run stops when the gateway's wallet is empty (402).
- **`backend/scripts/schema-diff.mjs`** (`npm run db:diff`) — read-only schema comparison of two
  Postgres databases, used before moving the platform database (see §9).
- **`backend/vendor/type-bundle/`** — a pinned, isolated `node_modules` install the real `tsc`
  gate type-checks generated code against, independent of this app's own dependencies.
- **`backend/scripts/migrate-to-verified.ts`** — one-off script used to migrate all existing
  projects onto the manifest/verified engine when the legacy engine was removed.
- **Step timing logs** (`backend/src/services/timing.ts`, `logTiming`) — one
  `[timing] <scope> <step> <ms>ms ...` line per measured step: every agent call
  (with tokens / time to first token), each verify attempt (model vs. per-gate time,
  queue waits show inside each gate's time), router / planning / generation / edit phases and run totals,
  foundation / shell / per-screen build, version commit, device build, session lookup.
  `grep '\[timing\]'` the server log, or set `TIMING_LOG_FILE` to also append them
  to a file.

---

## 11. Design decisions worth knowing

- **The AI is never trusted to be correct; it's trusted to be checkable.** Every
  mechanism above (manifest compilation, the `@/kit` vocabulary, the gate pipeline,
  bounded repair) exists to narrow what the model can break and to catch it
  deterministically when it does, rather than relying on prompt quality alone.
- **Preview and "the real app" are the same code path.** There is no separate "demo
  renderer" — the browser preview, the render gate, and the phone runtime all run the same project files and the same `preview-runtime/` bundle
  family. This is what makes the render gate meaningful.
- **Look and feel is data, not prompt text.** A project's design language is either the
  built-in `DEFAULT_DESIGN_MD`, one of the ten presets in `shared/agent/design-presets/`, or the
  creator's uploaded `design.md` (`projects.design_doc`). At project creation an upload wins;
  otherwise `services/agent/design-pick.ts` makes one fast `pick_design` call and stores the
  chosen preset's markdown, falling back to the default if the call fails. The call runs after the create
  request has answered, while the workspace loads; the planner waits for it and sends the page the result.
  It is injected per call into the planner, theme, shell, screen and edit prompts via
  `designDocBlock()`, never baked into the shared instructions, so the instruction prefix
  stays cacheable and one project's design can't leak into another's.
- **Structure vs. content split.** The manifest/compile step owns anything that, if
  broken, would break the whole app (navigation, routing, data types). The AI only
  ever touches screen bodies and manifest *entries*, never the compiled output.


## 12. Before going live

Settings that are fine for local development but must change before real users arrive. Tick them off as they are done.

- **Supabase Auth: Site URL.** Authentication → URL Configuration → Site URL is set to `http://localhost:3000` for now. Replace it with the production frontend URL (and add it to the redirect URLs), otherwise the link in the confirmation email sends people to localhost.
- **Google sign-in setup.** In Google Cloud, create an OAuth client (type Web) and add Supabase's callback (`https://<project>.supabase.co/auth/v1/callback`) as an authorized redirect URI; put its client ID and secret into Supabase (Authentication → Providers → Google). In Authentication → URL Configuration → Redirect URLs allow the frontend's callback page: `http://localhost:3000/**` for now, and the production URL (`https://<your-domain>/**`) before launch. Without that entry Supabase ignores the requested redirect and sends people to the Site URL instead.
- **GitHub sign-in setup.** In GitHub (Settings, Developer settings, OAuth Apps, New OAuth App) set the Authorization callback URL to Supabase's callback (`https://<project>.supabase.co/auth/v1/callback`), then put the client ID and secret into Supabase (Authentication, Providers, GitHub). This is a separate OAuth app from the one behind "Push to GitHub" (section 7), which uses our own callback and the `repo workflow` scopes. The Redirect URLs entry from the Google setup covers it.
- **Supabase Auth: "Confirm email" (a security requirement now that Google/GitHub sign-in exist).** One email is one account whichever way it signs in (Supabase links a social login to the account with the same email, and `ensureUser` also matches by email, so credits are never granted twice). That is only safe if every email on an account has been proven: with confirmation off, someone could register `victim@gmail.com` with their own password, and when the real owner later signs in with Google they land in that same account while the attacker's password still works. Turn it on (Authentication → Providers → Email) so a sign-up needs a real inbox. The backend already handles it: sign-up answers `202 { confirmationSent: true }` and the credits are only granted at the first confirmed sign-in (§6, sign-in notes).
- **Custom SMTP for Supabase Auth (not done yet).** Supabase's built-in email sender allows only a few emails an hour, so confirmation emails, and with them sign-ups, would start failing at any real volume. Set up a sender such as Resend or Amazon SES (Authentication → SMTP Settings), with the sending domain's SPF/DKIM records, before turning "Confirm email" on in production.
- **Sign-up limit across servers.** The 5-sign-ups-per-IP-per-hour limit (`controllers/auth.controller.ts`) is counted in one server's memory. With more than one backend instance, or a restart, the count is not shared; move it to Redis or the database if sign-up abuse shows up.
- **Credit top-ups (built, untested against live Razorpay).** Packs are bought through Razorpay; `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` and `RAZORPAY_WEBHOOK_SECRET` must be set on the server, and the webhook (`payment.captured`) pointed at `https://<api domain>/api/payments/webhook`. See `docs/codebase-walkthrough.md` §16b.
- **AI photo charging (built 2026-12-24, untested live; revisit before paid launch).** Photos the AI gateway renders cost users a flat 1 credit each (`CREDITS_PER_IMAGE`; walkthrough §16b). One costs us about ₹0.65 (recraft-v4.1-flash-v2 at $0.007), so 1 credit (about ₹1) is roughly 1.5× cost against 4× for builds; the ledger keeps each entry's real `costInr` to compare. Open points: (1) a build can ask for up to 40 photos (`MAX_JOBS_PER_BUILD`), up to 40 credits on top of the build (about 15-30); decide whether the price, the cap or Cloudflare first in production should change; (2) the photo charge lands after the build, so a balance can go below zero (charges themselves are exact: each job records `paid`, `cost_inr` and `charged_at`, so a restart neither loses nor repeats one); (3) the cost we record is read from the gateway's `/models` list hourly; a photo whose price can't be read is still charged 1 credit, with no cost recorded.
- **Email aliases.** `me+1@gmail.com` and `m.e@gmail.com` are separate accounts to Supabase but one inbox. A normalised email key with no free credits for a repeat would close this.
