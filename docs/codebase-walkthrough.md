# Codebase Walkthrough (Feature by Feature)

This doc exists so you can explain *how a feature works* to someone else — not just
"where the files are." Each section below covers one user-facing feature: what it
does, a diagram of the flow, a plain-English step-by-step, and (for when you want to
go deeper) the exact files involved and their roles. Read
[`architecture.md`](./architecture.md) first for the big-picture subsystem map; this
doc is the "zoom in on each piece, in plain language" version.

> **Note on Monorepo Workspace Layout**:
> The codebase is split into three npm workspaces:
> - `frontend/`: Next.js 16 UI layer (`frontend/app/**`, `frontend/components/**`, `frontend/hooks/**`).
> - `backend/`: Express 5 REST API (`backend/src/routes/**`, `backend/src/controllers/**`, `backend/src/services/**`, `backend/db/**`).
> - `shared/`: Pure TypeScript logic and types (`@app/shared`).
>
> All HTTP routes previously under `app/api/**` are now hosted on the Express backend (`backend/src/routes/**` and `backend/src/controllers/**`) with the same `/api/...` URL paths.
>
> **Path shorthand.** In the file tables below, `lib/<x>` means `backend/src/services/<x>` (the `@/lib/*` alias in `backend/tsconfig.json`), `db/…` and `scripts/…` mean `backend/db/…` and `backend/scripts/…`, and `components/…`, `hooks/…`, `preview-runtime/…` mean the same folders under `frontend/`. Pure shared code is written `shared/…` (`@app/shared`). Paths such as `app/_layout.tsx`, `lib/nav.ts`, `hooks/useAuth.ts` or `data/types.ts` that sit inside a *generated app* (not this repo) are called out as such. The full convention table is at the top of [`architecture.md`](./architecture.md).

An interactive version with the same structure (diagrams, step-by-step, collapsible
file lists per feature) was also published as a Claude Artifact.

---

## 1. Creating a project from a prompt

**What it does**: user types a prompt (+ optional reference images) on the homepage,
hits submit, and lands in a new workspace with that prompt as the first chat message.

**The flow**:

```mermaid
flowchart TD
    A["User types a prompt\n+ attaches photos (optional)"] --> B["Clicks Submit"]
    B --> C["Photos uploaded to storage"]
    C --> D["One new 'project' row saved in the database\n+ one 'message' row (the prompt)"]
    D --> E["Browser is sent to the new workspace page"]
    E --> F["Workspace loads the project\nand shows the prompt as the first chat message"]
```

**Step by step, in plain English**:

1. You type what app you want, and optionally attach reference images.
2. Clicking Submit uploads any images first.
3. The server settles the project's look and feel first: the `design.md` you attached if any, otherwise a quick AI call (the *design picker*) picks the best-fitting of ten built-in design presets from your prompt (if that call fails, the built-in default design applies). It then creates the project record and saves your prompt as the first chat message — in one go, so you never end up with a project and no message, or vice versa.
4. Your browser is redirected to that project's workspace page.
5. The workspace loads up and shows your prompt waiting in the chat — but the AI hasn't actually started building anything yet (that happens next, see §2).

**Files involved**:

| File | Role |
|---|---|
| `app/page.tsx` | Homepage; renders `PromptBox` |
| `components/home/*` (prompt box, examples) | The input UI, asset attach, submit |
| `components/home/app-frame-preview.tsx` | The hero's product window: the agent building an app, drawn as live markup in a lit frame |
| `components/home/how-it-works.tsx` | The stone band with the three Describe / Watch it build / Scan to run cards |
| `components/home/close-section.tsx` | The last section: the call to action beside a finished build |
| `components/logo.tsx` | The Tendril mark (inline SVG, ring that curls inward) and the mark + name lockup used by both headers. Static copies live in `public/brand/`; the favicon is `app/icon.svg` and `app/apple-icon.png` |
| `backend/src/routes/projects.routes.ts`, `controllers/projects.controller.ts` | `GET /api/projects` (the caller's 60 newest) and `POST /api/projects` (multipart: `prompt`, up to 8 `assets`, optional `designDoc`). The controller turns away an oversized request (413) before calling `createProject` |
| `lib/projects/create-project.ts` | `createProject`: validates the prompt (≤ 4000 characters), assets (≤ 8 files, ≤ 10 MB each, ≤ 25 MB total, an allow-list of types) and design file (≤ 40 KB); **chooses the design** (an uploaded `design.md` always wins, else the design picker's `pick_design` call); uploads assets to storage; inserts the project and first message in one transaction (`status: draft`, `engine: verified`); deletes the uploaded files if anything fails |
| `db/projects.ts` | Database queries and transactions for projects and initial message records |
| `lib/storage.ts` | S3-compatible upload helper for attached assets |
| `db/schema.ts` | `projects`, `messages` table shapes |
| `app/workspace/[projectId]/page.tsx` | Server component the browser lands on next: loads the project + message history + backend status, renders `WorkspaceShell` |
| `app/workspace/[projectId]/loading.tsx` | The workspace's outline, shown as soon as a project is opened while the server loads it. `frontend/vercel.json` runs that server rendering in Mumbai (`bom1`), next to the VPS and the database |

**How to explain it to someone technical**: "Submitting the homepage prompt is just
an insert, not an agent run — it creates the project row and a 'user' message, then
redirects into the workspace. The actual AI work (planning, generating screens) only
starts once the workspace page's `useAgent` hook fires its first request to the
agent endpoint."

---

## 2. The agent conversation (chat -> plan -> generate)

**What it does**: this is the core loop. The user chats with an AI that either
answers, proposes a plan (for a first build or a big structural change), or makes a
small edit directly. Progress streams into the chat panel live.

**The flow**:

```mermaid
flowchart TD
    A["You send a chat message"] --> B{"Is the project busy\nwith another agent run?"}
    B -- "Yes" --> B1["Blocked (409): wait for it to finish.\nA short repair or canvas edit is\nwaited out instead"]
    B -- "No" --> C["Server locks the project\nso only one run exists at a time"]
    C --> D{"Does the app already\nhave built screens?"}
    D -- "Yes" --> R["Router agent classifies\nthe message (cheap, fast)"]
    R -- "question / integration /\nunsupported" --> Q["Answered in chat,\nno code changes"]
    R -- "theme" --> T["Colors / corner style applied\ndirectly, no screen rebuilt"]
    R -- "edit" --> G["Skip the plan:\none verified edit"]
    R -- "add_screen / structure /\nnot sure" --> P
    D -- "No (first build)" --> P["API gate: test any API URLs\nin the message"]
    P --> E["Planner agent writes a PLAN\n(shown to you to approve)"]
    E --> F["You click Approve"]
    F --> H["Foundation + shell, then each\nscreen (3 at a time)"]
    G --> I["Every change goes through\nthe safety checks (section 3)"]
    H --> I
    I --> J["Progress is streamed live\ninto your chat as it happens"]
    J --> K["New version saved when done"]
```

**Step by step, in plain English**:

1. You send a message in the chat.
2. The server checks: is this project already busy with another AI run? If so, your request is turned away (a very short fix-up, like repairing a crash or saving canvas edits, is waited out for up to a minute instead).
3. If it's free, the server "locks" the project. This guarantees only one AI run ever exists on a project at a time, even if you click twice.
4. If the app already has built screens, a small fast AI (the *router*) reads your message first and sorts it: a question gets answered, a colour or corner-style change is applied straight to the theme, an app-wide change of a control's shape or the type scale is an edit to the app's `kit/style.ts`, and a tweak to an existing screen goes directly to a single verified edit. Anything bigger, or anything it isn't sure about, carries on. A first build skips the router. A message sent from "Edit with AI" on a screen, or with an element selected, skips it too, since it is an edit by construction.
5. Before planning, any public API links in your message are tested (the *API gate*). A broken one stops the run with an explanation in the chat; working ones are shown to the planner with their real responses. If the app needs live data and you gave no link, the AI suggests free public APIs, which are tested first, and uses them only if you agree.
6. The *planner* writes a short plan, shows it to you, and waits for you to click Approve before writing any code. A revision that only adds screens to an already built app is approved automatically.
7. Once approved, the app's design system and shared pieces are produced in parallel, then the screens are generated (three at a time, the first one sets the visual reference for the rest).
8. Every single screen it writes passes through the verification pipeline (§3) before it's considered "done".
9. The whole time, you see live progress text streaming into the chat — you're not just staring at a spinner.

**Files involved**:

| File | Role |
|---|---|
| `components/workspace/use-agent.ts` | Client hook: owns the SSE connection, local run state, sends chat/approve/resume actions |
| `components/workspace/chat-panel.tsx` | Chat UI: message list, plan-approval UI, input box |
| `backend/src/routes/projects.routes.ts` → `controllers/agent.controller.ts` → `lib/agent/agent.service.ts` | `POST /api/projects/:id/agent`. `handleAgentAction` validates the `action` (`start`, `resume`, `message`, `approve`, `backend`), waits out a short repair/canvas-edit run, picks the `task` (`plan` / `generate` / `backend`) from the action and the project's phase, opens a queued run, wakes the run dispatcher and streams the run's events back as SSE (`start`/`resume` join a live run instead of failing). The same controller serves `canvas-edit`, `theme` and `repair` |
| `lib/agent/user-lock.ts` | `withUserLock`: runs the credit check and the `openRun` that follows it as one step per user (in this process), so starts in several projects at once can't all pass the same balance check |
| `lib/agent/run-store.ts` | DB-backed mutex (`openRun`) so only **one run per project** can be active at a time, enforced by a Postgres partial unique index — plus the event sink that backs the SSE stream (`agent_runs` / `agent_events` tables) |
| `lib/agent/dispatcher.ts` | Starts queued agent runs while there is memory for them (`runSlots`: each must leave `AGENT_MIN_FREE_MB`, default 800, free, with 200 MB held for a run in its first minute), up to `AGENT_MAX_RUNS` (default 10) at once: claims the oldest waiting runs from `agent_runs` and calls `executeRun`. Woken when a run opens or ends, polls every 2 s, and picks up runs still waiting after a restart |
| `lib/agent/execute.ts` | `executeRun` — runs one claimed task to the end inside the backend process. For `plan`: the "retry" shortcut, then the router, then the API gate, then the planner, then (as the planner decides) a build or a targeted edit. For `generate`: the build. For `backend`: provisioning. Each step is timed, and a successful run refreshes the phone-preview build |
| `lib/agent/orchestrator.ts` | The brain. Facade re-exporting modular agent lifecycle subsystems: planning (`planning.ts`), generation (`generation.ts`), message routing (`router.ts`), history & state persistence (`history.ts`), repair (`repair.ts`), canvas AST edits (`canvas-edit.ts`), and verified single-screen edits (`verified-edit.ts`) |
| `lib/api-probe/` (`safe-get.ts`, `safe-feed.ts`, `sample.ts`) | **Public-API and live-feed probe** (`safeFeed` listens to a `wss://` address for a few seconds)**.** `urlsIn` picks the API URLs out of a message (all of them if it says "API"/"endpoint", else only ones that look like an endpoint). `probeUrls` tests each: HTTPS only, 2xx, non-empty, not an HTML page; a 401 or 403 is passed on as an API that needs a key; the working ones become a trimmed real-response sample (arrays cut to 3 items, long strings shortened, max 3 KB), the others a reason that can be shown to the user. `apiSamplesFor(text, { workingOnly, agreed })` builds the coder's block (a build leaves broken URLs out, an edit keeps them so the coder asks). `safeGet` is SSRF-hardened: http(s) only, no URL logins, the host is resolved and every address must be public (loopback, private, link-local, metadata, CGNAT and IPv6 equivalents are refused), the connection goes to the address it checked (or the host's next one, once, when that doesn't answer), redirects are re-validated per hop (max 3), 8 s total deadline, 64 KB cap, GET with no cookies or credentials |
| `lib/agent/ai-needs-backend.ts` | The one wording for "connect the backend first" (click **Connect Backend**, pick Supabase, allow access), used by the planner, edits and the router. An app that is all about AI gets no plan until a backend is connected; one where AI is a part is planned without it. A plan that has AI anyway is asked for again (`planning.ts`). A chat waiting for the person's answer isn't planned again when the workspace is reopened (`agent.service.ts`) |
| `lib/agent/api-gate.ts` | **Runs before planning** (`execute.ts`, step `api-check`). `checkRequestedApis` tests the API URLs in the latest message; if any fails it saves a chat reply (reason per URL; send a working HTTPS URL or say "use sample data") and nothing is planned, otherwise it returns the real responses for the planner. Also `isApiQuestion`, which recognises the planner's "may I use these APIs?" reply (saved with `apiQuestion` and the `suggestedApis` that answered, so it is asked once; `API_ASKED_NUDGE` in `router.ts` keeps later turns from repeating it), `testSuggestedApis`, which tests what the AI suggests before the person sees it and lets it replace a dead URL once, and `agreedApis`, which keeps only URLs the person gave or was asked about in the plan's `apis`. When to ask is in the planner prompt's "Live data and public APIs" section |
| `lib/agent/protocol.ts` | The old tagged-text reply parsers (`<plan>…</plan>`). Agents act through real tool calls now (`agent/tools.ts`, `verify/tools.ts`); these stay only as a fallback for a reply that has no tool call |
| `lib/agent/config.ts` | The three model tiers (`getModel`, `getFastModel`, `getCoderModel`, plus the optional `getStrongModel` from `AI_MODEL_STRONG`: env `AI_MODEL`, `AI_MODEL_FAST`, `AI_MODEL_CODER`, each falling back to the main one), `reasoningEffort` (`AI_REASONING_EFFORT`, default `low`, with `_PLANNER` and `_CODER` overrides) and `toolCallingMode` (`AI_TOOL_CALLING=off` is a debugging kill switch). Every model call goes through `limitFetch` (`services/limiter.ts`), at most `AI_MAX_CONCURRENT_CALLS` (default 16) at once across all runs, a streamed reply holding its slot until it ends (`modelCallLoad` for the `[mem]` line). A quarter of the slots are kept for calls outside a build, and those go first (`inBackground` from `usage/context.ts`; `createLimiter`'s reserve) |
| `lib/agent/agents.ts` | Defines every agent (`getAgents()`: planner, planFixer, foundation, shell, fixer, router, designPicker) and the call helpers: `runWithTools`, `streamText`, `streamTextWithTools`, with retries (§2a) |
| `lib/agent/tools.ts`, `lib/verify/tools.ts` | The tools the agents call (`propose_plan`, `request_edit`, `approve_build`, `submit_fix`, `set_foundation`, `pick_design`, `classify`, `write_file`, `edit_file`, `delete_file`, `patch_manifest`, `ask_question`) and the functions that turn a recorded call log back into a plan, edit, foundation or `ChangeSet`. The tools are inert: they only record their arguments |
| `lib/agent/messages-api.ts` | `messagesFetch`: the OpenAI client's `fetch`. Sends Claude chat calls to the gateway's `/messages` endpoint with prompt-cache breakpoints (including the shared head of a first message sent in parts, such as a new screen's prompt) and translates request, reply and stream both ways (`toMessagesRequest`, `toChatCompletion`, `chunkTranslator`), because only `/messages` caches. `AI_MESSAGES_API=off` turns it off |
| `lib/agent/tool-call-stream.ts` | `ToolCallStreamAccumulator`: rebuilds a streamed reply's tool calls from the raw chunks, because the gateway resends a tool's full name on every chunk and that corrupts the SDK's own accumulator |
| `lib/agent/planning.ts`, `generation.ts`, `verified-edit.ts`, `repair.ts`, `theme-edit.ts` | The orchestrator's parts: the planner turn (D2), the build (D3), a verified edit and a crash repair (D4), and a theme-only edit (D7) |
| `lib/agent/time-zone.ts` | `ianaTimeZone` checks the timezone the browser sends with each action (kept in the run's input); `sampleClock` turns it into the "today is … in the creator's timezone" line at the top of the foundation prompt, where sample times are asked for as the creator's clock time; `seedsToUtc` converts the AI's freshly written sample times to UTC, the form every time is stored in |
| `lib/agent/prebuild.ts` | The head start for a new app's build. When a planner turn leaves a new app's plan waiting for approval, `prebuildFoundation` (`generation.ts`) starts its themes, data model (and seeds) and shell in the background; the build for the same plan, design doc and packages (`foundationKey`) takes them instead of starting from nothing, and its model calls move onto the build run (`adoptPrebuildUsage`) so they are billed with it. Kept in memory for 30 minutes, the latest plan per project; work for a plan never approved is not charged |
| `shared/agent/change-summary.ts`, `ChangeCard` in `frontend/components/workspace/chat-panel.tsx`, `hooks/use-restore-version.ts` | The "Changed / Not touched" card under each edit's reply: files and screens changed, a warning when another screen changed than the one asked about (shared components are not flagged), and "Undo this change" (`POST /api/projects/:id/messages/:messageId/undo`: restores the version before it, only while that edit is still the current version and only once; the workspace re-reads the project, no page reload). Stored on the reply message (`pipelineData.change`) |
| `lib/agent/design-pick.ts` | `pickDesignPreset`: the one-shot design picker agent. `startDesignPick` runs it in the background from `createProject` (§1), not from a run; the first plan waits for it with `designPicked` |
| `lib/verify/loss-review.ts` | After an edit that removed code: did people lose something they didn't ask to lose? If so the edit gets one retry to put it back |
| `lib/verify/router.ts` | Fast classifier run *before* full planning — if a message is a small edit ("make the button blue"), skips straight to a targeted change instead of a full plan. Also `pendingEditOf`/`resumedInstruction`: an answer to a question an edit stopped on resumes that edit (`agent/router.ts`); `plainAnswer` reads a yes or no to a change waiting for approval (`PendingEdit.approve`) |
| `lib/agent/recent-chat.ts` | The last few chat turns before the current message (what was said, what was answered, and for an edit the resolved instruction and files it touched). Given to the router and to the coder's edit prompt so follow-ups ("more", "it", "still the same") resolve; also supplies the last edit's files, which an "Edit with AI" follow-up adds to its targets |
| `lib/verify/context.ts` | What an edit sees: `selectFiles` (targets plus the components, hooks and stores they import), `writersBehind` (the other screens and components that save the data those files show, since a wrong list is often a wrong form), `filesAskedFor` (files the model's reply asks to see: `verified-edit.ts` adds them and tries once more (a file path, or a screen named in a reply that says it wasn't given its code), free, instead of asking the person for code) and `describeStores` (every store in the app, one line each) |

### 2a. The agents at a glance

Several different AIs are involved, each with one narrow job. Three model sizes are used: a *main* model (planner, app shell), a *fast* model (everything small), and a *coder* model (writes the code changes). Every agent answers through **tool calls**, not free text, and every one of them has no direct power over your project: its answer is checked and applied by ordinary code.

| Agent | Job | Tools it can call | Model |
|---|---|---|---|
| Router | Sorts a message on a built app: question, theme, small edit, or "needs planning" | `classify` | fast |
| Planner | Talks with you and writes the app plan (screens, navigation, data, look); may suggest public APIs and ask to use them, once | `propose_plan`, `request_edit`, `approve_build` | main |
| Plan fixer | Repairs a plan that came back malformed | `submit_fix` | fast |
| Design picker | Picks one of ten design presets for a new project (called at creation, not inside a run) | `pick_design` | fast |
| Design system (foundation) | Writes the theme colors, motion level and the data model with sample records | `set_foundation` | fast |
| App shell | Writes the shared components, hooks and stores | `write_file` | main |
| Verified coder | Writes each screen and each edit as a change set, and every repair round after a failed check | `write_file`, `edit_file`, `delete_file`, `patch_manifest`, `ask_question` (a new screen gets only the first two) | coder; strong after two failed attempts, if set |
| Code fixer | Fixes problems found in the shell files | `write_file`, `edit_file` | fast |
| Backend conversion coder | Rewrites the app's data code when a backend is connected or disconnected | same as the verified coder | fast |

Things that look like agents but are not: the API gate (plain code), theme edits and canvas tap-to-edit (codemods, no model), and Supabase provisioning (fixed steps). A call that fails before its first output is retried up to three times; a reply cut off by the output limit is retried with reasoning off and a larger budget. Every successful call is logged with its token counts and cost (§16).

**How to explain it to someone technical**: "There's exactly one AI-facing entry
point (`/api/projects/[id]/agent`), and it's a dumb dispatcher — all the actual
decision-making (is this a new build? a small edit? a backend request?) happens in
`executeRun` and the orchestrator. The run-store's DB mutex is what stops two requests (e.g. a flaky
double-click) from running the agent twice on the same project at once. Everything
streams over Server-Sent Events backed by a real DB table, not an in-memory stream —
so if you refresh the workspace mid-run, it can reconnect and pick up where it left
off instead of losing the run."

---

## 3. The verified-code pipeline (why generated code doesn't crash)

**What it does**: whenever the AI needs to actually write or change a screen's code
— during generation, during a chat-driven edit, or during repair — it doesn't just
hand back text that gets saved. It proposes a `ChangeSet`, which has to pass through
a pipeline of gates before it's committed. If a gate fails, the model gets the failure
fed back to it and gets up to 3 retries, automatically, before the run gives up on
that screen.

**The flow**:

```mermaid
flowchart TD
    A["AI writes code\nfor a screen"] --> B{"Gate 1: Parse\nIs it even valid code?"}
    B -- "No" --> R["Send the error back to the AI\nand ask it to fix it\n(up to 3 tries)"]
    B -- "Yes" --> C{"Gate 2: Policy\nIs it only touching files\nit's allowed to touch?"}
    C -- "No" --> R
    C -- "Yes" --> D{"Gate 3: Typecheck\nDoes it actually\ntype-check, for real?"}
    D -- "No" --> R
    D -- "Yes" --> E{"Gate 4: Render\nDoes it actually render\nwithout crashing?"}
    E -- "No" --> R
    E -- "Yes" --> F["Save as a new version"]
    R --> B
    R -. "3 failed tries" .-> G["Give up on this screen,\nkeep the last working version"]
```

**Step by step, in plain English**:

1. The AI proposes a change to a screen's code.
2. Check 1 — Parse: is this even syntactically valid code? (Not garbled or cut off.)
3. Check 2 — Policy: is it only editing files it's allowed to touch, using only allowed imports?
4. Check 3 — Typecheck: run it through a real TypeScript compiler. Does it actually type-check — no made-up props, no wrong types?
5. Check 4 — Render: actually mount the component in a real (headless) browser-like environment. Does it crash?
6. If any single check fails, the exact error message is handed straight back to the AI as "here's what's wrong, please fix it" — up to 3 times.
7. If it still fails after 3 tries, the system gives up on that one screen and keeps whatever the last working version was, rather than leaving you with a broken app.
8. Only once all 4 checks pass does the change get saved as a new version you can see.

**Files involved**:

| File | Role |
|---|---|
| `shared/verify/types.ts` | Shared contracts: `Workspace`, `ChangeSet`, `Diagnostic`, `RunState` |
| `lib/verify/coder.ts` | `coderAdapter` — calls the coder model once, **non-streaming** (tool calls come back reliably that way), with the tools `write_file`, `edit_file`, `delete_file`, `patch_manifest`, `ask_question`, to produce a `ChangeSet`. Retries on failure (longer waits for a gateway outage, `retry.ts`) and re-asks for a smaller rewrite when a reply hit the coder's token limit (never billed, and never saved half done) or was cut off by the gateway (`compactNudge` in `retry.ts`; the second asks for less than the first). The gateway kills a reply after about 30s only when it isn't streamed, so `agent/messages-api.ts` always streams Claude calls and puts the reply back together. The coder prompt also asks for a short reply up front (about 4,000 tokens for each screen). With an `onDelta` it reveals each written file once the whole reply has arrived |
| `lib/verify/prompts.ts` | The coder prompts (`SCREEN_CODER_INSTRUCTIONS` for a new screen, `VERIFIED_CODER_INSTRUCTIONS` for everything else) and the repair prompt |
| `lib/verify/protocol.ts` | Fallback parser for a tagged reply that has no tool call. The normal path is `lib/verify/tools.ts` (`toolCallsToChangeSet`) |
| `lib/verify/workspace.ts` | `applyChangeSet` — actually applies a `ChangeSet` to an in-memory `Workspace`; converts to/from the DB's `AppDoc` shape |
| `shared/verify/ownership.ts` | `isAppOwned` / `isPlatformOwned` — decides which files the AI is even allowed to touch. `kit/style.ts` is carved out of the locked `kit/` folder as app-owned; `changesEveryScreen` marks it so a change re-checks every screen. `isCompilerOwned` covers every `_layout.tsx` up to two route groups deep, since the compiler writes the nested ones |
| `lib/verify/pipeline.ts` | `verifyChange` / `verifyWorkspace` — runs the gates below *in order*, cheapest first, serialized by a lock (the render gate needs exclusive use of a shared DOM). Takes an optional `extraGates` list appended after the fixed four; only the backend-conversion run passes one (`uiFreezeGate`) |
| `lib/verify/gates/render-core.ts` (`outlineInWindow`), `render.ts` (`describeScreenLayout`), `lib/verify/context.ts` (`kitPartsBehind`) | The editor's eyes: a text outline of what a screen shows (spacing, size, owning file:line) and the kit component source behind it, put in the edit prompt; `agent/verified-edit.ts` re-checks it after the change, and when a request about looks changed nothing visible, retries once and says so in the reply |
| `lib/verify/gates/parse.ts` | Gate 1: is the code syntactically valid / in the expected file shape |
| `lib/verify/gates/policy.ts` | Gate 2: ownership rules, allowed imports, forbidden APIs, hard-coded colors, Reanimated dependency arrays, plus the two data-layer rules in `data-boundary.ts` (`data_layer_boundary`) and `loading-state.ts` (`missing_loading_state`), a reminder control nothing schedules (`reminders.ts`, `reminder_not_scheduled`), columns the connected backend's tables don't have (`client-columns.ts`, `unknown_column`: it asks the app's `AppClient.columnProblems`, and checks every file, not just the changed ones, since a wrong column always empties its screen) and the screen-anatomy rules in `layout.ts` (`layout_*`), listed under §8 |
| `lib/verify/gates/typecheck.ts` | Gate 3: a **real** `tsc` LanguageService check against `vendor/type-bundle` (a pinned, isolated `node_modules`) |
| `lib/verify/gates/typecheck-core.ts`, `typecheck-worker.ts` | The check itself and the worker thread it runs in, off the API's main thread; `typecheck.ts` only posts jobs to the worker and stops a thread after 3 minutes without checks (`services/idle-release.ts`, also used by the render gate, the browser and the runtime compiler). `services/worker-thread.ts` starts a worker from its `.ts` source in development (through tsx) or its bundled `.js` in production; the runtime compiler uses it too |
| `lib/verify/gates/render.ts` | Gate 4's entry: starts and reuses the render **worker process** (empty environment; Node permission model in production; stopped after 5 idle minutes), sends it each check, and answers a hung or dead worker with a failed check. `render-worker.ts` is that process's entry |
| `lib/verify/gates/render-core.ts` | Gate 4 itself, running only inside the worker: headless **jsdom mount of the actual preview bundle** — not a mock, the same code that renders in the browser. `handleHttp` runs a connected screen's `@/lib/api` calls (the same `"http"` RPC the real preview host answers) through the real op dispatcher on `app-backend/memory.ts`, over the same in-memory snapshot the legacy `db`/`kv` ops mutate; access rules are dropped there. Presses one button per distinct `onPress` source (`handlerKey`), so a list's rows aren't each remounted and pressed |
| `lib/app-backend/memory.ts` | An in-memory `AppServices` provider (relations and delete rules, unique sets, derived values, queries with cursors). The render gate's backend, and a reference for what the server's data routes answer; never shipped in an export |
| `shared/app-runtime/rest-ops.ts` | `restToOp`: a REST call (`POST /collections/posts/query`) as the `{ op }` the dispatcher runs, so TypeScript on this side of the boundary needn't write the route table again |
| `lib/verify/run.ts` | `runChange` — the state machine: write → verify → repair (≤3 rounds) → commit. A repair is applied on top of the previous attempt (`onDraft`: that attempt's files are carried over, then the repair's own operations run against them), so it can be a small `edit_file` patch rather than a whole-file rewrite |
| `lib/agent/generation-guard.ts` | If a regeneration attempt fails entirely, keeps the previously-working version of that screen instead of leaving it broken. Also decides which extra files a screen keeps: new parts it was split into (`components/<screen-id>/…`, `lib/` helpers) and, on a rebuild, side files earlier builds and edits stored |
| `lib/agent/repair-cap.ts` | Caps how many repair attempts a single runtime crash can trigger, project-wide |
| `lib/versions/store.ts` | `commitSnapshot` — prunes `package.json`/`app.json` to what's actually imported (`shared/app-project/prune.ts` `pruneProject`), then writes a new `app_snapshots` row, updates `projects.preview_screens` / `current_version` and prunes to the newest 50 versions in ONE SQL statement (a `WITH` of data-modifying CTEs: one round trip to the remote DB, the doc uploaded once, a legacy project's doc committed as version 1 inside the same statement) |

**How to explain it to someone technical**: "This is the single most important
design decision in the codebase. Early on, the AI just wrote files directly and the
result looked fine in the chat transcript but regularly crashed in the actual app.
Now every single AI code change — no matter how it was triggered — goes through the
same four gates: can it parse, is it allowed to touch what it's touching, does it
actually type-check against a real compiler, and does it actually render in the real
runtime. Only after all four pass does it get committed as a new version. If any gate
fails, the specific failure (a TS error message, a render exception) gets handed back
to the model as the next prompt, up to 3 times, before giving up on that piece."

---

## 4. The app manifest and platform kit (keeping structure safe)

**What it does**: screens, navigation, and data collections aren't just "whatever
files the AI wrote" — they're modeled explicitly, validated, and then
*deterministically* compiled into the actual layout/navigation/type files. The AI
edits the manifest's *entries* and screen bodies; it never hand-writes routing.
Separately, screens are built from a constrained component vocabulary rather than
raw React Native.

**The flow**:

```mermaid
flowchart TD
    A["AI decides:\n'this app has 3 screens:\nHome, Login, Profile,\nwith a tab bar'"] --> B["Written as structured data\n(the manifest) — NOT as code"]
    B --> C["A validator checks the\nmanifest makes sense\n(no duplicate screen ids, etc.)"]
    C --> D["A separate, non-AI step\nCOMPILES the manifest into\nreal navigation/layout files"]
    D --> E["The AI only ever writes what's\nINSIDE each screen,\nusing a fixed set of building\nblocks (Button, Card, Text...)"]
    E --> F["Navigation can never break,\nbecause the AI never\nhand-writes it"]
```

**Step by step, in plain English**:

1. When the AI plans an app, it doesn't write navigation code directly — it describes the structure (which screens exist, how they're organized into tabs, what data the app needs) as structured, validated data called the manifest.
2. That manifest gets checked for basic sanity (no two screens with the same name, etc.) before anything else happens.
3. A separate step — with no AI involved — reads the manifest and automatically writes the actual navigation/routing files. This step is deterministic: same manifest always produces the same files.
4. The AI is only ever allowed to write what goes inside each screen, and even then, only using a fixed toolbox of ready-made building blocks (a Button, a Card, a Text, a Screen) instead of raw React Native code.
5. Net effect: the AI literally cannot break your app's navigation, because it never gets to touch the code that implements navigation — only the structured description of it.

**Files involved**:

| File | Role |
|---|---|
| `shared/manifest/schema.ts` | Zod schema for `AppManifest` — screens, navigation, collections, with ownership awareness |
| `shared/manifest/migrate.ts` | `fromLegacy` / `ensureManifest` / `syncManifest` / `upgradeManifest` — builds/refreshes a manifest from the older `AppPlan` + `AppDoc` shape (version 2; a stored version 1 manifest is upgraded by its number alone); a rebuild's new data model replaces the manifest's collections, and `ensureManifest` repairs a manifest missing some |
| `shared/manifest/screen-record.ts` | `screenRecord`: which record a screen is opened with (a list of a post's comments takes the post's id), shared by `routeContracts` (what screens are written against) and the manifest's screen `collection` (what edits read). Screen words and collection names are compared in the singular, from `singular` in `shared/app-runtime/data-model.ts` (the `pluralize` library: suffix rules turned "expenses" into "expens", so "expense-detail" lost its id param), which also names each collection's type in `data/types.ts`; the old suffix-rule name stays a deprecated alias there for apps that import it |
| `shared/manifest/routes.ts` | `screenFile`: where a manifest screen's file sits (main destinations in `app/(tabs)/` or `app/(drawer)/`, a tab's own stack in `app/(tabs)/(<tab>)/`, a tab's top tabs in `app/(tabs)/(<tab>)/(top)/`, a group in `app/(<group>)/`). Every folder is a route group, so URLs stay `/<id>` |
| `shared/manifest/compile.ts` | `compileManifest` — deterministically **generates** `app/_layout.tsx`, the tabs or drawer layout, the nested stack layouts (a tab's own stack, a group's), the top-tabs layout (`expo-router/js-top-tabs`), `app/+native-intent.tsx` while a screen sits in several tabs' stacks (a link that launches the app opens it in the first tab's copy, not the one expo-router would pick by group name), `app/index.tsx`, `lib/nav.ts`, `data/types.ts` from the manifest. In an app with sign-in, `app/index.tsx` sends a signed-out person to sign-in and a signed-in one into the app; the workspace preview launches there (`homeScreenId` reads the home screen back for the canvas highlight). This output is never AI-written. |
| `lib/app-project/kit.ts` | `@/kit` — the typed component library the AI is steered toward: `Screen`, `ListScreen`, `SearchField`, `Stack`, `Text`, `Button`, `Card`, etc. `backdrop` on `Screen`/`ListScreen` draws something behind the whole screen, under the status bar (`"glow"` for soft light in the theme's colors, or the app's own element). |
| `lib/app-project/motion.ts` | `@/motion` — the motion kit (`Reveal`, `Stagger`, `PressableScale`, `AnimatedNumber`, `Skeleton`, `ParallaxScroll`, `SwipeRow`, `Sheet`, `SegmentedTabs`, `useMotion`) and the per-project `motion/level.ts` file |
| `lib/app-project/animation.ts` | `@/animation` — `Animation` (a named Lottie illustration with an icon fallback and a still frame for reduce-motion), `weatherAnimation` and `AnimationCredits` (the CC BY 4.0 attribution line); its source is generated from `shared/animation/catalog.ts` |
| `lib/app-project/live-feed.ts` | `@/live-feed` — `useLiveFeed`: a public feed over WebSocket or server-sent events, with reconnecting and a pause in the background |
| `lib/app-project/map.ts` | `@/map` — `MapView`: markers, a route and the person's position, without a key. MapLibre on Android and in the preview, Apple Maps on iPhone; names and paths in `shared/app-project/map.ts` |
| `lib/app-project/notifications.ts` | `@/notifications` — `useReminders`, `useNotificationPermission`, `cancelAllReminders`; reminders fired by the phone itself |
| `lib/app-project/notification-config.ts` | On export, the `expo-notifications` plugin options and the bundled status bar icon |
| `shared/app-runtime/reminder-rule.ts`, `shared/manifest/reminders.ts` | A collection's `reminder` rule: checked, or inferred from its field names, then compiled into the root layout |
| `frontend/preview-runtime/shims/notifications.ts`, `components/workspace/preview-reminders.tsx`, `preview-permissions.ts` | The preview's scheduled list, the bell under the phone with "Show now", and what each previewed app was allowed |
| `shared/animation/catalog.ts` | The curated animation list (name, when to pick it, file, fallback icon, loop, source, licence), `AnimationName`, `animationCatalogDoc` for the prompts, and the Lottie package versions `prune.ts` adds |
| `backend/scripts/upload-animations.ts` | `npm run upload:animations -- <dir>`: validates each catalog file (valid Lottie, no expressions or image assets, under 150 KB) and uploads it to ImageKit |
| `frontend/preview-runtime/shims/lottie.tsx` | The preview's stand-in for `lottie-react-native` (lottie-web, SVG renderer) |
| `frontend/preview-runtime/shims/hardware.tsx` | Placeholders for `expo-camera`, `expo-video` and, for apps made before `@/map`, `react-native-maps` (a labelled box in the preview; permissions granted, players no-ops). To add another Expo Go native package: an `OPTIONAL_PACKAGES` entry in `shared/app-project/prune.ts` (version + plugin), `ALLOWED_PACKAGES`, `backend/vendor/type-bundle/package.json` (then `npm install` there), a stand-in in `modules.ts`, and a line in the native-features rule in `agent/prompts.ts`. A package Expo Go lacks also needs `needsTendrilApp: true` and a new Tendril app |
| `frontend/preview-runtime/shims/map.tsx`, `maps.ts` | The map in the preview: the parts of MapLibre's React Native package that `@/map` uses, over its browser build (`public/preview/maps.js`, loaded by the first map) |
| `frontend/preview-runtime/shims/controls.tsx` | `Switch` (iOS 51×31 pill; Android Material 2 track and overhanging thumb, track colour at ~38% as the native colour filter does), `ActivityIndicator` (iOS twelve stepping spokes, Android turning arc) and pull to refresh: `ScrollView`/`FlatList`/`SectionList` are wrapped so a `refreshControl` (or `onRefresh` + `refreshing`) works with a mouse drag or trackpad scroll past the top, iOS pushing the content down and Android dropping a disc in |
| `frontend/preview-runtime/shims/keyboard.tsx` | A simulated keyboard: focusing a text field slides one up (iOS 291pt plus the home-indicator inset, 260pt without one; Android 286dp above the navigation bar) and fires the `Keyboard` events a phone does, so `KeyboardLift` in the kit can be watched lifting a footer. Its keys type into the field |
| `frontend/components/workspace/system-ui-android.tsx` | The alert (measured against Expo Go's: near-square white dialog, upper-case blue text buttons, a third button on the left), share/action sheet and biometric prompt the host draws around an Android preview (iOS ones stay in `app-preview.tsx`) |
| `backend/scripts/preview-page.ts` | Opens one screen in the real preview runtime in Chromium (`openPreview`), the shared harness for the scripts below |
| `backend/scripts/shim-coverage.ts` | Loads every allowed package through the preview's loader and lists the exports the real package has (read from the type bundle) that the shim lacks: a name an app can call that type-checks but crashes only in the preview. `npx tsx scripts/shim-coverage.ts [package ...]` |
| `backend/scripts/parity.ts`, `backend/scripts/parity-device.ts` | The automated Android check: draws `eval/fixtures/parity-home.tsx.txt` in the preview (sized like the attached emulator) and in Expo Go on the emulator (Metro on the exported project; Expo installs the matching Expo Go), reads where each text and labelled control is (`uiautomator dump` against the DOM) and lists the ones more than 4 dp apart. `npx tsx scripts/parity.ts [out-dir]`, with the emulator booted and `npm run device:deps` done; it writes `preview.png` and `phone.png` beside the report |
| `backend/scripts/preview-shot.ts` | Renders one screen file in the real preview runtime at an iOS and an Android phone in Chromium and saves a PNG of each (`--pull` shoots mid pull to refresh, `--focus` taps a field with the keyboard up). The seed of the parity tooling |
| `lib/app-project/platform-kits.ts` | `PLATFORM_KIT_FILES` (the kits', the animation, reminders and toast modules' sources), `platformKitUpdates` (resyncs them into older projects on every edit), and the props references the prompts embed |
| `lib/app-project/toast.ts`, `hook-messages.ts` | `toast/index.tsx`, the platform module that shows a short message over a generated app (the root layout mounts it). Its position, shape and icon come from `toast` in `kit/style.ts`, so an edit can change them; the module itself stays locked. The data hooks call it after every create, update and delete, on success and on failure, with or without a backend; a junction such as likes only reports failures. Untouched hooks in older apps (any earlier `HookVersion`, with their store when local) are brought up to date on their next build or edit (`upgradedHooks`); version 3 made `create()` resolve to the saved record. `announce` returns what the wrapped write returns |
| `lib/app-project/format.ts` | `format/index.ts` (`@/format`), the platform module with the date, money and name helpers every screen shares (`dayKey`, `timeAgo`, `formatMoney`, `initialsOf`...). Added to every app by `platform-kits.ts`; the coder and shell prompts get its signatures (`FORMAT_REFERENCE`) and `FORMAT_RULES` in `agent/prompts.ts` |
| `lib/app-project/design-style.ts` | Reads a design.md's front matter (a preset's or the creator's) and maps its type styles and component corners to `kit/style.ts` values, held to what a phone reads well (e.g. a 60px display style becomes at most 40pt); generation writes the result for a new app, so apps built on different designs stop sharing one type scale and shape. The kit's own value stays wherever the design says nothing |
| `lib/app-project/kit-style.ts` | The one kit file a project owns, `kit/style.ts`: type scale (size, line height, weight, tracking per variant), corner radius of buttons, cards, fields, chips and search, and their minimum heights. Defaults equal the kit's own values so an app that never edits it looks as before. Written into every new app (`platformFiles`), added to older ones when absent and never overwritten (`platformKitUpdates`); the kit reads it (`kit-tokens.ts` `TYPE`, `cornerOf`). An edit may write it (the edit prompt carries it with the rule: whole-app look → this file, one screen → that screen) and any change to it re-checks every screen (`screensToCheck`, the type checker's scope) |
| `lib/app-project/kit-media.ts`, `kit-signature.ts`, `kit-tokens.ts` | The rest of `@/kit`: the image-led components (`MediaCard`, `Hero`, …), the focal patterns (`ProgressRing`, `TrendHero`, `WeekStrip`, `SegmentBar`, `Bento`, `Wordmark`) and the design tokens (type scale, shadows, gradients) the kit reads |
| `shared/app-project/fonts.ts` | Curated font pairings (`@expo-google-fonts/*`) the planner picks from; the kit's type scale loads them on device and the preview loads them with `@font-face` |
| `shared/app-project/icons.ts` | Shared icon vocabulary so the AI picks from a known set instead of guessing icon names |
| `lib/app-project/templates.ts` | Boilerplate platform files written into every new project: `package.json`/`app.json`, theme, and `data/{seed.json,schema.json,types.ts}`. No longer writes a `lib/backend` module -- data is the app's own hooks (`hooks/`, written by `data-layer.ts`) over Zustand stores, or `useState` for one screen, per `agent/prompts.ts` TECH_RULES |
| `shared/app-project/project.ts` | `compileForPreview`, `checkFile`, `ALLOWED_PACKAGES`, `autoImport` — browser-side compile step and import allow-list |
| `shared/app-project/prune.ts` | `pruneProject` — drops `package.json` deps / `app.json` plugins for optional capability packages (camera roll, location, biometrics, notifications, clipboard, sharing, linking, blur, gradients, glass, symbols) nothing in the project imports, and adds back those an edit starts using. Called from `commitSnapshot` on every new version |
| `shared/app-runtime/app-doc.ts` | `AppDoc` — the full project document shape (screens/files/themes/data/manifest) stored in the DB |
| `shared/app-runtime/data-model.ts` | `DataModel` — collections/fields shape for a project's data; `FIELD_TYPES`, the one list of field types |
| `shared/app-runtime/field-values.ts` | How a value is shaped by its type (`list`, `location`, date or datetime); import-free, so the self-host export copies it |
| `shared/app-runtime/theme.ts` | `AppTheme` / `ThemePackage` + fallback theme generation |

**How to explain it to someone technical**: "Think of it as a firewall between
'things that would break the whole app if the AI gets them wrong' and 'things that
are fine for the AI to write freely.' Navigation and routing are compiled from a
validated manifest, not generated as free text — so the AI literally cannot produce
a broken nav tree. On top of that, screens are built from a typed component kit
instead of raw React Native primitives, which narrows the space of API misuse
mistakes the model can make."

---

## 5. Canvas, Preview, and tap-to-edit

**What it does**: the workspace is two columns: chat on the left and one stage on
the right. The tabs above it (Preview, Canvas, Code, Changes) switch what the stage
shows. Canvas shows the whole app as thumbnail screens; Preview opens one screen
full-size in an interactive phone. Both are live — they re-render immediately after any AI change. On small screens the stage becomes separate Chat / Canvas / Preview panes, switched from a bottom tab bar that respects the iOS safe area. On the canvas a finger pans and two fingers pinch-zoom (screens are only dragged with a mouse), the element toolbar's More opens a bottom sheet instead of a side panel, and Publish moves into the Export menu. Dialogs cap their height to the dynamic viewport and scroll, and touch devices get 16px form fields so iOS Safari does not zoom on focus. You can also tap an
element in either view to select it and edit it directly (text, color, spacing)
without going through chat at all.

**The flow**:

```mermaid
flowchart TD
    A["Project files\n(saved as JSON in the DB)"] --> B["Browser compiles them\non the fly (no server round-trip)"]
    B --> C["Loaded into small sandboxed\n'mini browsers' (iframes),\none per screen"]
    C --> D1["Shown small, many at once\n= the Canvas"]
    C --> D2["Shown big, one screen\n= the Preview pane"]
    D1 --> E["You tap an element\n(e.g. a button's text)"]
    D2 --> E
    E --> F["An edit panel opens —\nchange text, color, spacing"]
    F --> G["Saved as an exact code edit,\nNO AI call needed"]
    G --> H["Same safety checks from\nsection 3 still run"]
    H --> I["Canvas/Preview update\ninstantly"]
```

**Step by step, in plain English**:

1. Your project's files live as data in the database — not as files on a disk somewhere.
2. The browser compiles those files itself, live, whenever you open the workspace.
3. Each screen gets rendered inside its own small sandboxed "mini browser" (an iframe) — this keeps the preview isolated and safe.
4. The Canvas just shows many of these mini-browsers small, side by side. The Preview pane shows one of them big and interactive.
5. When you tap on something, a small toolbar appears beside it with the usual changes for that kind of element (a text's color, size, bold and alignment; a box's fill, corners and border; replacing an image), Ask AI and View code. **More** opens every property in a panel beside the canvas, which stays open from one element to the next. A kit component starts with its own choices (a button's variant, a badge's tone) and takes any color, size or spacing of your own on top. You can also work on the screen itself: drag an element anywhere, pull a handle to resize it, pull a pink grip to change the space inside it or between its children, or double-click text to type. Alt + drag (or Ctrl + D) duplicates it. Dropped on a card or another part of the screen, it moves in there, at that exact spot. Shift keeps a drag straight, the arrow keys nudge, and a button in the toolbar puts an element back in the layout. Switch **Free** to **In layout** at the bottom (or hold Ctrl) to reorder instead, with everything else making room. Every change can be undone. Shift + click, or a box dragged from an empty spot, selects several elements: they're moved, nudged, duplicated and deleted together, and a toolbar lines them up or puts the same space between them. One element lines up with what it's in, from **Position** in its toolbar. There you also choose what it stays by on a phone of another size: the left, the middle, the right or both sides (and the top, middle or bottom once it's out of the layout).
6. That edit does **not** call the AI. It's translated into an exact, surgical code change automatically.
7. That code change still has to pass the same safety checks as an AI-written change (§3) — it's just fast because there's no AI "thinking" step.
8. The Canvas and Preview update right away, so edits feel instant.

**Files involved**:

| File | Role |
|---|---|
| `components/workspace/app-runtime.tsx` | `AppRuntimeProvider` — compiles every project file client-side with Sucrase, manages one sandboxed `<iframe>` per rendered screen |
| `components/workspace/canvas-panel.tsx` | Canvas UI: draggable screen thumbnails, theme switcher, room for the property panel, and the keys passed on to the screen in Edit Mode |
| `components/workspace/use-canvas-edits.ts`, `components/workspace/canvas-edit-bar.tsx` | The unsaved changes of the screen in Edit Mode as steps to undo and redo, merged into one edit per element (and one order per rearranged container) when saved; the bar with Undo, Redo, what a drag does (Free or In layout) and the gestures |
| `hooks/use-stop-web-deploy.ts` | **Stop** mutation for an in-flight web deploy (used by the Publish dialog and the preview toolbar chip). Native builds have their own stop button in the Publish dialog, backed by `POST .../builds/:id/stop`, which marks the stuck run `failed` ("Stopped by you.") so it stops blocking new ones |
| `hooks/use-project-status-stream.ts` | One `EventSource` on `GET /api/projects/:id/status-stream`, opened by `workspace-shell.tsx` for as long as the workspace is open; invalidates the build and web-deploy queries when the backend reports a change. Because it is always connected, the builds and web-deploy queries use `staleTime: Infinity` and are never refetched just because a dialog reopened |
| `backend/src/services/http/project-events.ts`, `backend/src/controllers/project-events.controller.ts`, `backend/db/sql/status-notify.sql` | Postgres triggers `pg_notify`; one `LISTEN` connection fans out to per-project SSE streams |
| `components/workspace/preview-panel.tsx` | Interactive single-screen preview, device toggle, Expo QR card/dialog entry point. Its tab (Preview/Code/Changes) is controlled by `workspace-shell.tsx`; `stage-tabs.tsx` draws the tabs on desktop |
| `components/workspace/stage-tabs.tsx` | The bar above the stage on desktop: Preview/Canvas/Code/Changes, with how many files the current version changed |
| `components/workspace/workspace-header.tsx` | Header: logo, project title, backend/versions/export/publish actions |
| `components/workspace/stage-layers.tsx` | The desktop stage: only the open tab (Preview, Canvas, Code or Changes) is mounted, plus the one just left until its exit finishes (~220ms); switching slides the two across (fade + 16px slide, off under reduced motion) |
| `shared/preview/protocol.ts` | The host↔iframe `postMessage` protocol: module/theme/data pushes, element selection, edit requests, RPC |
| `shared/preview/element-names.ts` | Human-readable naming for selected elements |
| `preview-runtime/bridge.ts` | Frame-side message handling + small reactive stores |
| `preview-runtime/router/root.tsx` | `RouterRoot`: mounts expo-router's `ExpoRoot` over the compiled files; the host's `reset` remounts it at a route, and a rebuilt route tree (a file added or removed) reopens where the person was |
| `preview-runtime/router/context.tsx` | The `require.context` expo-router reads: one stable wrapper per `app/` file, plus a default root layout and `+not-found` when the app has none. Keeps its identity while the set of files is the same |
| `preview-runtime/router/screens.tsx` | `liveRoute` (loads a route file's current code inside an `ErrorBoundary`; a screen's content carries `testID="pv-screen-body"` for the render, responsive and flow checks), the error card (`pv-error-message`), and `NotFound` ("Building X" for a planned screen) |
| `preview-runtime/router/root-frame.tsx` | Inside expo-router, around the root layout: the drawn phone's safe area (expo-router's web build sets zero), navigation colours from the app's theme, the `route` message to the host, and the saved navigation state a rebuilt tree is reset to |
| `preview-runtime/router/stack.tsx` | The app's `Stack` drawn by expo-router's JS stack with the shown phone's push and modal transitions (native-stack options translated: `contentStyle`, `presentation`, `animation`) |
| `preview-runtime/router/tabs.tsx` | `Tabs` with the phone's insets, and `NativeTabs` as expo-router tabs with the iOS floating glass bar or the Material 3 bar; a trigger is what makes a route a tab, and only a trigger whose route file exists is declared (a tab still building would make expo-router warn) |
| `preview-runtime/router/exports.ts` | What app code gets for `expo-router`, `expo-router/native-tabs`, `expo-router/drawer` and `expo-router/js-top-tabs`: expo-router with the preview's `Stack`, `Tabs`, `NativeTabs` and `SplashScreen`, the real (CSS-animated on the web) `Drawer`, and the real `TopTabs` (`react-native-tab-view`, which swipes with its PanResponder pager on the web) |
| `preview-runtime/modules.ts` | Dynamic module resolution + a dev JSX factory that stamps every element with `data-eid="file:line:Tag"` so it can be targeted by the inspector/codemod. `zustand`, `axios` and `@tanstack/react-query` are real packages here (not stand-ins); `@/lib/api` (once connected) redirects to `shims/api.ts`, the same way `@/lib/backend` redirects to `shims/backend.ts` for a legacy app |
| `preview-runtime/shims/api.ts` | `@/lib/api` in the preview: `api.get/post/patch/put/delete` send an `"http"` RPC to the host instead of a real HTTP call, answered the same way every other data call is (`app-runtime.tsx` `handleRpc`'s `"http"` case). `GET /auth/me` in a canvas (`static`) frame answers the data model's sample user when nobody is signed in, so protected screens render instead of redirecting to sign-in; the phone preview (`interactive`) answers `null` like the real app |
| `preview-runtime/inspect.ts` | Edit Mode inside the frame: what's hovered and selected, and which gesture or shortcut does what. Each finished change goes to the host as an undoable step. The gestures are in `preview-runtime/edit/` |
| `preview-runtime/edit/tree.ts`, `edit/arrange.ts`, `edit/reorder.ts`, `edit/flip.ts` | Dragging in the layout. `tree.ts` reads React's fiber tree to learn which child of which JSX element each node was rendered for (the DOM can't say: the app's own components leave no eid). `reorder.ts` runs the drag: a copy follows the pointer while the real element holds its new place open, and resting over another container moves it in there. `arrange.ts` keeps each container's order and puts the DOM in it; `flip.ts` animates the change |
| `preview-runtime/edit/copies.ts`, `edit/source.ts`, `shared/preview/eid.ts` | Duplicating (Ctrl/Cmd + D, Alt + drag). A duplicate is a copy of the nodes that React doesn't know about, added to what `tree.ts` read so every other gesture works on it. Until it's saved, its elements have the original's id with a suffix (`app/home.tsx:12:Text~c1`); `source.ts` reads the compiled code to tell which elements are written in the same JSX and so get one, and which are a component's own, shared by every use. One item of a data list can't be duplicated or deleted, nor can one of several elements behind a single condition: `inspect.ts` says why instead of taking the others along |
| `preview-runtime/edit/spacing.ts` | The pink grips that change the gap between an element's children and its padding. Alt also changes the opposite side, Alt + Shift all four. Any number of pixels, as a style, on a kit component too |
| `preview-runtime/edit/free.ts`, `edit/place.ts`, `edit/ghost.ts`, `edit/snap.ts` | Free dragging, the default. `free.ts` runs the drag: a copy follows the pointer with alignment guides, and always stays partly on screen. Within its own element the dragged one gets a `left`/`top` offset and its neighbors stay; dropped on a card, a header or the screen it becomes a child of that with `position: absolute`, because Android only passes on touches inside an element's parent. A screen grows (`minHeight`) when something is dropped below its content. `place.ts` measures after it writes, so it lands where it was dropped, and gives an element back to the layout. It also pins one: `right` or `bottom`, `50%` with a margin for the middle, both sides, or `alignSelf` for one still in the layout. Something dropped in the middle or at the right side is pinned there by itself |
| `preview-runtime/edit/selection.ts`, `edit/marquee.ts`, `edit/align.ts` | What's selected, one element or several; selecting with a dragged box; and where boxes go when they're lined up or spread out. Two elements drawn by the same source line count as one |
| `preview-runtime/edit/live.ts` | Shows unsaved props and styles on a kit component by rendering it again with them, so what's seen is what the saved code will draw |
| `preview-runtime/edit/resize.ts` | Resizing: a text's font size, a box's width and height, and a kit component's `size` where it has one |
| `preview-runtime/edit/pick.ts`, `edit/text.ts`, `edit/overlay.ts`, `edit/pointer.ts`, `edit/steps.ts`, `edit/apply.ts`, `edit/describe.ts` | What a click selects (outer element first, a double-click goes in, Ctrl/Cmd-click straight to the innermost), typing text in place, everything drawn over the app, following a drag (also outside the frame, where the host passes the pointer on), undoing what a step changed, showing an edit before it's saved, and what the panel is told about an element |
| `preview-runtime/shims/*.ts` | React Native / Expo API stand-ins (native, ui, theme, backend) that run inside the sandboxed iframe |
| `scripts/build-preview.mjs` | esbuild-bundles all of `preview-runtime/` into the single `public/preview/runtime.js` every iframe loads (runs automatically before `dev`/`build`). For expo-router it swaps in a no-op history adapter (the frame can't write browser history), aliases `react-native-safe-area-context` to the preview's safe-area shim, and defines `process.env` at build time. `expo-router` is a frontend dev dependency for this bundle only |
| `components/workspace/element-tools.tsx`, `element-toolbar.tsx`, `group-toolbar.tsx`, `position-tools.tsx`, `floating-toolbar.tsx` | What a selected element gets: the toolbar beside it, or the full panel in its place. Both work on one `element-editor/use-element-draft.ts` (the values shown and every way to change them), so each opens on what was changed in the other. Several elements get `group-toolbar.tsx`. The toolbars step aside during a drag and while Shift is held |
| `components/workspace/element-editor.tsx` | The panel More opens, with every property of the selected element. Changes show in the screen live; `workspace-shell.tsx` queues them (one merged edit per element) and calls `POST /canvas-edit` only when Edit Mode is closed with **Done** (or before a chat/AI message, so the AI sees them) |
| `lib/verify/codemod.ts` | `applyElementEdit` / `parseEid` — turns a tap-to-edit change into an **AST-level text/style rewrite**, with **no AI model call**, then still runs it through the verify gates (`verifyHandEdit`). A kit component's place goes on a `View` around it, everything else on its own `style` |
| `shared/preview/kit-props.ts` | Which kit components have which choices, take a style, and have a size or spacing of their own: read by the panel, the frame and the server |
| `lib/agent/canvas-source.ts` | `placeEdits` — writes a batch of canvas edits into the source: a file's moves and duplicates first, then each other edit at the line its element went to |
| `lib/verify/codemod-structure.ts` | `applyStructureEdits` — reorders, moves, duplicates and deletes JSX children by moving or repeating their source text. All of a file's moves are made in one pass (element ids are line numbers), a comment goes with the element under it, and a move that would leave the variables it uses is refused |

**How to explain it to someone technical**: "Canvas and Preview are the same
mechanism rendering the same compiled project in sandboxed iframes — Canvas just
shows many screens small, Preview shows one screen big and interactive. The clever
part is tap-to-edit: when you drag a slider to change a color or retype some text on
the canvas, that doesn't call the AI at all — it's parsed into an exact AST edit
(`lib/verify/codemod.ts`) and applied directly, then verified through the same gates
as an AI-written change. That's why small visual tweaks feel instant instead of
waiting on a model round-trip."

---

## 6. Code tab, diffs, and version history

**What it does**: a Code tab shows the actual project files (tagged
Platform/Generated/App-owned), a Changes tab shows a diff against the previous
version, and a version history menu lets you jump back to (restore) any earlier
snapshot.

**The flow**:

```mermaid
flowchart TD
    A["Any successful change\n(AI edit or tap-to-edit)"] --> B["Saved as a new\n'snapshot' — like a git commit"]
    B --> C["Shows up in Version History,\nnewest first"]
    C --> D{"What do you want\nto do with it?"}
    D -- "See what changed" --> E["Changes tab:\nline-by-line diff vs.\nthe previous snapshot"]
    D -- "See all files" --> F["Code tab:\nfull file tree,\ntagged Platform/Generated/App"]
    D -- "Go back in time" --> G["Restore: creates a NEW\nsnapshot that copies the\nold one forward\n(history is never deleted)"]
```

**Step by step, in plain English**:

1. Every time a change is successfully made — whether by the AI or by a tap-to-edit — it's saved as a new "snapshot", the same idea as a commit in git.
2. These snapshots show up in order in the version history menu.
3. The Code tab lets you browse every file in the current snapshot, with a label showing whether it's a platform file, an AI-generated file, or something you own/edited.
4. The Changes tab compares the current snapshot to the one right before it and shows you exactly which lines changed.
5. If you want to go back to an older version, Restore doesn't delete anything — it creates a brand-new snapshot that's a copy of the old one, placed at the end of history. So you can always restore forward again later if you change your mind.

**Files involved**:

| File | Role |
|---|---|
| `components/workspace/code-view.tsx` | Code tab UI: file tree, ownership badges, jump-to-line |
| `components/workspace/app-files.ts` | Builds the file tree + classifies each file's ownership (platform/generated/app) |
| `components/workspace/changes-view.tsx` | Diff viewer against a prior snapshot |
| `components/workspace/versions-menu.tsx` | Version list + restore action |
| `lib/versions/store.ts` | `commitSnapshot` / `listSnapshots` / `restoreSnapshot` over the `app_snapshots` table |
| `lib/versions/diff.ts` | A dependency-free LCS line-diff implementation used by the Changes tab |
| `backend/src/routes/projects.routes.ts`, `controllers/versions.controller.ts`, `lib/versions/versions.service.ts` | `GET /api/projects/:id/versions` (list), `GET .../versions/:v/diff` (a version against its parent; the first version shows every file as added) and `POST .../versions/:v/restore` (409 while an agent run is active; also refreshes the phone-preview build) |

**How to explain it to someone technical**: "Every successful AI change (or
tap-to-edit) is a commit — literally a new row in `app_snapshots`, same idea as a
git commit. The Changes tab diffs the current snapshot against the previous one with
a small hand-rolled line diff (no external diff library). Restoring a version just
points `projects` back at an older snapshot's files — it doesn't delete history, so
you can restore forward again later."

---

## 7. Real-device preview (QR to Expo Go)

**What it does**: instead of only viewing the app in the browser preview, you can
scan a QR code (or paste a link into Expo Go's "Enter URL manually") and see the
actual app running on a real phone. No shared Wi-Fi, nothing to build or start per project,
and edits show up on the phone by themselves.

**The flow**:

```mermaid
flowchart TD
    A["You open 'Test on your phone'"] --> B["QR encodes this project's\npublic manifest route"]
    B --> C["You scan it (or paste it) in\nExpo Go or the Tendril app"]
    C --> D["The manifest loads the shared\nphone runtime (cached after\nthe first time)"]
    D --> E["The runtime fetches the project's\ncode, compiled per file on\nthe server, and runs it"]
    E --> F["Each edit sends only the changed\nfiles over the live socket;\nthe app keeps its state"]
```

**Step by step, in plain English**:

1. `npm run device:runtime` has built one **phone runtime** per platform on the server: React Native, Expo, every
   package an app may use, and a small module loader. It is the same for every project, so a phone downloads it once
   per build.
2. The QR links to this project's manifest (`/api/device/<id>/manifest`), which points the phone at that runtime.
3. On start the runtime fetches `/api/device/<id>/modules`: every project file compiled to a CommonJS module for that
   platform (Babel, cached by content hash, about 1 ms a file warm), plus a revision name for that exact code. It runs
   them and renders the app with expo-router.
4. **Live updates.** The phone says its revision on its socket (`/api/device/<id>/live`). When the project's files
   change, `updatePhones` sends each open phone only the modules that differ from its revision; the runtime swaps them
   in and React Refresh keeps the app's state. A new screen or an `app.json` change reloads the app instead. A phone
   that was away (backgrounded, offline, server restarted) says its revision again when it reconnects and gets what it
   missed. Nothing needs to stay open in the browser.
5. **Errors.** The runtime installs `device-errors.js` (from `live-entry.ts`) before the app's code: it reports uncaught
   errors (React Native's global handler) and errors a React boundary caught (via `console.error`) to
   `POST /api/device/<id>/errors`, once per distinct error, at most 20 a session, and the red screen still shows.
   A file that doesn't compile becomes a module that throws its Babel error, so that shows up the same way.
   Store builds, ZIP and GitHub exports never contain the reporter. Errors are stored in `device_errors` (`services/device/errors.ts`,
   deduped by message + function) and listed under the QR code in the phone dialog (`phone-errors.tsx`), with a count
   on the "Open on your phone" button. A promise rejection nobody handled is caught through the warning React Native's own
   tracker prints (`console.warn`, `source: "promise"`), so Hermes' tracker is left alone. Every report also says which phone it came
   from (`device`: window size, font scale, system version, model; `shared/preview/device-info.ts`, stored in
   `device_errors.device`, latest wins): the list shows "seen on 360×800 Android 14, large text", and "Fix this
   error" passes the same line to the repair, so a layout bug that only shows on a small phone is repaired for it.
   Each listed error has a **Fix this error** button (`POST /api/projects/:id/device-errors/:errorId/fix`,
   `handleFixDeviceError` in `agent.service.ts`): `locateErrorFile` (`services/device/locate-error.ts`) picks the app
   file the message/stack names, then the same free `repairFile` as a preview crash runs on it. The loop guard is the
   `fix_attempts` column; the outcome is posted in the chat (the dialog closes on click, `use-agent.ts` `fixDeviceError`): after 2 tries the model is not called and the list shows what was tried (`fix_note`).

**Apps Expo Go can't run.** An app using a native feature Expo Go lacks (marked in `shared/app-project/prune.ts`) opens
in the **Tendril app** on Android instead. The dialog says so and its QR code opens a web page with **Open in Tendril** and
**Get the Tendril app**. It runs the same phone runtime, so live updates work the same there. Opened in Expo Go, or in a Tendril app that is too old, the app shows
what to install instead of crashing. On an iPhone such an app still opens in Expo Go, without those features.

To release a new Tendril app: raise `TENDRIL_APP.version`, run `npm run tendril-app -- --build` (builds
on Expo, from `.device/tendril-app`), download the APK, then `npm run tendril-app -- --upload <apk>`, and deploy the
server last.

Maps (`@/map`) need no key. Only apps made before it, which use `react-native-maps`, need a Google Maps key inside the Tendril app on Android. Set `GOOGLE_MAPS_ANDROID_API_KEY` (in `backend/.env`, and as a GitHub secret for the workflow) before building; it is read only at build time, so a new key needs a new version. Without it, opening a map closes the app; with one Google refuses (a demo key, a wrong restriction), the map is blank and `adb logcat` says "Authorization failure".

Since version 3 the app's home screen is a JavaScript app, the **shell** (`backend/tendril-shell/`: recent projects, QR scanner with `expo-camera`, settings). `npm run tendril-app -- --publish-shell` exports it and stores it (`services/device/tendril-shell.ts`, export and upload code in `build.ts`), and `GET /api/device/tendril-shell/manifest` serves it, so changing it needs no new APK. The app opens it on every start: the patched launcher's native home (`TendrilHome` in `patches/`) loads the address in the `TENDRIL_SHELL_URL` manifest entry (set from `extra.tendrilShellUrl` in `app.json` by `plugin.js`; `TENDRIL_SHELL_URL` in the environment picks another server), and is what stays when it can't be reached (scan, recent projects). The shell reaches the native side only through the local module `TendrilHost` (`backend/tendril-app/modules/tendril-host/`: `open(url)`, `goHome()`, `recentApps()`, `clearRecentApps()`). In a project, the back button returns to the shell once the router has nowhere left to go back to (`tendrilAppSource` in `live-entry.ts`, which the runtime entry includes). A project link (`tendril://?__expo_url=…`) that starts the app opens the shell first, whose Expo Router would take the link as one of its pages ("Unmatched Route"): `tendril-shell/app/+native-intent.tsx` reads the project's address out of it, opens the project and stays on the home page.

**Community libraries (version 5).** `COMMUNITY_PACKAGES` in `shared/app-project/native-catalog.ts` lists the popular libraries every Tendril app from version 5 carries (vision-camera and mmkv with the Nitro modules they need, ble-plx, image-crop-picker, react-native-vector-icons). They count as released packages (`native-releases/catalog.ts` merges them with the database's): a project that imports one asks for app 5, and an older app shows a stand-in. `react-native-ble-plx` has its config plugin in `tendrilAppConfig`; `plugin.js` adds vector-icons' font copy to the app's gradle file. Because vector-icons is in the app, `toastify-react-native` (whose only native dependency it is) classifies as plain JavaScript and needs no release. The phone runtime is built from the shared install (`device/export.ts` `sharedDepsPackageJson`, which lists them), so `npm run device:deps` and `npm run device:runtime` must be run again after this change; a release adds its packages there itself (`native-releases/shared-deps.ts`).

**Admin screen.** `/admin/native-packages` (`frontend/components/admin/native-packages.tsx`, `hooks/use-native-releases.ts`) lists the queue with the gate's reasons, approves or rejects a package and starts a build; the server only answers admins (`ADMIN_EMAILS`).

**Release check.** Before a build is uploaded the workflow makes a project that imports every released package (`scripts/probe-project.ts`), serves it with Metro and opens it in the new app on an emulator (`scripts/probe-emulator.sh`); the project logs `TENDRIL_PROBE_OK` only if each import loaded. It proves the app starts and the JavaScript side loads, not that a package's native calls work.

Native packages are added to the app automatically. `agent/add-packages.ts` queues every package whose runtime is `store` (`native-releases/requests.ts`); `native-releases/facts.ts` reads its downloads, age, licence and deprecation from npm and whether it ships a config plugin, and `shared/app-project/native-gate.ts` turns that into the reasons (if any) it needs a person. `releases.ts` moves a request through approved, building and released; `dispatch.ts` starts the build on GitHub (an hourly check, at most one build a day, paced from `build_started_at` in the database so a restart doesn't start another; a build that hasn't reported in 3 hours is given up on and its packages go back to approved) and `.github/workflows/tendril-app.yml` builds it, uploads it and reports to `POST /api/native-releases/callback`. When a build succeeds, every project whose app document lists a released package gets a chat message that it now runs on the phone. A released package is read back by `runtimeOf` and `tendrilAppNeeded` through `native-releases/catalog.ts`: it gets the runtime `tendril` (the real module behind the guarded loader), and projects that use it ask for the app version that has it. A build is generated with `TENDRIL_RELEASED_PACKAGES`, which the script reads to add those packages and use their version. Server settings: `ADMIN_EMAILS`, `GITHUB_RELEASE_TOKEN`, `GITHUB_RELEASE_REPO`, `NATIVE_RELEASE_SECRET`.

Offline, the launcher cannot load the home screen (the dev launcher fetches it on every start, so it cannot be cached) and shows its own screen, with the recent projects and a scanner, behind an error that says to check the connection. The shell checks before it opens a project (`tendril-shell/lib/open.ts`, used by the scanner and the recent list): if the manifest's `extra.tendrilApp` is newer than this app's build, it says so and offers Update (apps from version 4 on) or the install link (older ones) instead of opening a project that would run stand-ins.

Since version 4 the app updates itself. `GET /api/device/tendril-app/latest` (`tendrilAppLatest` in `tendril-app.ts`) answers with the version projects ask for, a signed link and the SHA-256 that `--upload` writes next to the APK (`tendril-preview-<n>.json`). The shell (`lib/update.ts`, `components/update-card.tsx`) compares it with `ExpoApplication.nativeBuildVersion` and shows an **Update** card on the home screen and in Settings; `TendrilHost.installUpdate(url, sha256)` (`AppUpdater.kt`) downloads the file into a `PackageInstaller` session, refuses it unless the hash matches, and Android then asks the person once. The first time Android also wants the per-app "install unknown apps" switch (`canInstallUpdates` / `openInstallSettings`; `plugin.js` adds the `REQUEST_INSTALL_PACKAGES` permission). Android only replaces an app with a build that has the same signing key and a higher `versionCode` (= `TENDRIL_APP.version`). The shell checks for `installUpdate` itself, so an older app (version 3) shows no update card and the home screen's own minimum stays 3 (`SHELL_NEEDS_APP`).

Since version 2 the Tendril app also carries the whole native catalog (`EXPO_GO_PACKAGES`, `shared/app-project/native-catalog.ts`) except `@shopify/react-native-skia` (its C++ build ran Expo's worker out of memory, so a project using it shows the stand-in in the Tendril app and runs for real in Expo Go), plus the config plugins in `CATALOG_PLUGINS`, so a package that runs in Expo Go runs here too. `tendrilAppNeeded(files, packages)` (`prune.ts`) gives the oldest Tendril app a project can run on, and it goes into the manifest as `extra.tendrilApp`: 1 for the app as it was, `CATALOG_SINCE` (2) when the project uses a catalog package. A phone with an older app gets the update message. The APK can live in a bucket of its own (`RELEASES_*` in `.env`, `putRelease` and `signedReleaseUrl` in `services/storage.ts`) because the app now outgrows the 50 MB an object may be on Supabase.

**Files involved**:

| File | Role |
|---|---|
| `lib/device/export.ts` | `syncExpoProject` / `exportExpoProject` — writes only the changed files of a project out as a real Expo project under `.device/<id>/`, with the device entry as its `main`. Used for the Tendril app's home screen and the parity scripts; a project's phone preview doesn't need it. Also the shared install's `package.json` (`sharedDepsPackageJson`) and its checks |
| `lib/device/child-env.ts` | `expoChildEnv`: the environment for the `expo export` child processes (`build.ts`). An allowlist (PATH, home/temp dirs, proxy settings, `EXPO_*` except credentials), so the server's database URL, LLM/S3 keys and encryption key are not inherited. Also `METRO_WORKERS` (`DEVICE_METRO_WORKERS`, default 2), passed as `--max-workers`: Metro's default of one worker per core held about 2 GB per process. `deprioritize` runs exports at lower CPU priority and, on Linux, `oom_score_adj` 800, so the kernel kills them before the API |
| `lib/device/phones.ts` | The phones connected through the runtime's socket: each one's platform and revision (`loadedPhones` are those that have loaded), and what they describe of themselves |
| `lib/ops/memory-watch.ts` | Once a minute logs `[mem] api rss=… free=… runs=… running, … waiting cap=… ai=… running, … waiting verify=… running, …/min p90=… max=…` (started from `index.ts`): memory plus the agent run queue and how many runs fit now (`cap`), model calls against their cap and how long verifies took in the last minute, the numbers that say when the box is too small, and reports to Sentry (rate-limited) when under 300 MB is free |
| `lib/device/errors.ts`, `lib/device/live-entry.ts` (`errorReporterSource`), `frontend/components/workspace/phone-errors.tsx`, `hooks/use-device-errors.ts` | Storing and listing the phone's reported errors (parse, signature, upsert with a count, cap of 50, fix-attempt counter), `locate-error.ts` (which file an error came from), the reporter file the phone runs, and the list in the phone dialog |
| `lib/device/phones.ts` (`parsePhoneInfo`, `connectedPhone`), `shared/preview/devices.ts` (`profileFromPhone`), `hooks/use-connected-phone.ts`, `device-picker.tsx` | "Your phone" in the preview's device picker: the phone's entry sends its window size, insets, text size, system version and model when its socket opens; the server keeps it while the phone stays connected; the workspace polls `GET /api/projects/:id/device-phone` and offers it as a profile for the matching platform |
| `lib/device/live-socket.ts`, `lib/device/live-entry.ts` | The public WebSocket `/api/device/:id/live?runtime=<platform>` (a phone's `have` message starts `catchUpPhone`), and the code the phone runs around an app: the Tendril app check and back button (`tendrilAppSource`), the error reporter, and a stored export's entry (`deviceEntrySource`) |
| `lib/device/device.service.ts` | What the dialog shows (`getDevicePreview`), the manifest, the modules route (`getRuntimeModules`, which also remembers the revision), and getting edits to phones (`updatePhones`, debounced, and `catchUpPhone`), one update at a time per project |
| `lib/device/build.ts` | `runExportCli` (`expo export` for one platform, `--dev` for the runtime) and `uploadExport` (uploads an export to S3 in parallel, gzipping the JS bundle). Used by the runtime build and the Tendril app's home screen |
| `lib/device/manifest.ts` | Builds the Expo Updates protocol manifests: the runtime one a project opens, and the stored one (presigned S3 URLs) for the Tendril app's home screen |
| `services/device/runtime/build.ts`, `backend/scripts/device-runtime.ts` | The shared phone runtime (`npm run device:runtime`, `--force` to rebuild): which packages it carries (`runtimePackages`), its version (hash of its files), `expo export --dev` per platform into `.device/_runtime/sdk-58/out/<version>/`, a gzipped copy of each bundle, and `current.json` (`readyRuntime`) |
| `services/device/runtime/entry.ts` | The runtime's entry file: the package table, the module loader (resolves `@/`, relative paths, `_packages/`, packages and package images), React Refresh boundaries, the expo-router context, the Tendril app check, and the `/live` socket client (says its revision, applies `modules`, reloads on `reload`, reconnects when the app comes back to the foreground) |
| `services/device/runtime/compile-core.ts`, `compile-worker.ts`, `compile.ts`, `runtime/modules.ts` | Compiling one project file to CommonJS for the runtime (React Refresh's signatures are added before the React Compiler runs, which would hide a change to a hook's starting state; cached by content hash in memory and in `.device/_cache/runtime-modules/`; a file that fails becomes a module that throws its error), the worker thread that does it off the API's main thread and the client that posts batches to it; the project's module map, and the imports the runtime can't serve (`missingImports`, logged) |
| `services/device/runtime/live.ts`, `runtime/files.ts` | Revisions: `remember` (names a module map by its content, keeps the last 64) and `updateFrom` (the diff between two, or a reload); which runtime files and package images may be served |
| `lib/device/tendril-app.ts`, `backend/scripts/tendril-app.ts`, `backend/tendril-app/` | The Tendril app, for apps Expo Go can't run (`needsTendrilApp` in `shared/app-project/prune.ts`): its version, package and generated config, the script that writes it out to be built and uploads the result, and its own files (icons, the Android plugin, the patch to Expo's launcher with Tendril's home screen). `google-services.json` there ties it to Tendril's Firebase project |
| `lib/device/open-page.ts` | The page behind the Tendril app's QR code: open the project, or get the app first |
| `backend/src/routes/projects.routes.ts`, `controllers/device.controller.ts` | Authenticated `GET /api/projects/:id/device-preview` (the QR's link, or why there is none yet) |
| `backend/src/routes/device.routes.ts`, `controllers/device.controller.ts` | **Public, unauthenticated**: `GET /api/device/:id/manifest` (what the phone actually fetches), `GET /api/device/:id/modules`, `GET /api/device/runtime/:version/:platform/*` and `GET /api/device/runtime/asset`. The WebSocket `/api/device/:id/live` is attached to the HTTP server in `lib/device/live-socket.ts` |
| `components/workspace/expo-qr.tsx` | The "Test on your phone" dialog: the platform toggle, the QR (the Tendril app's open page on Android for an app that needs it), the steps, notes about store-only packages, and the phone's reported errors. While no screen is built yet it checks again every 5 s |

The per-project Metro this replaced (a dev server per open project, a queue for its slots, a production `expo export`
after every edit as the fallback) was removed on 2026-12-25; see `docs/verified-code-plan.md` Phase 10b for the history.

---

## 8. Connect Backend (real Postgres/Auth/Storage)

**What it does**: a generated app starts with its data on the device, one `hooks/use<Name>` hook per collection in front
of local Zustand stores. "Connect Backend" creates a Supabase project in the creator's account and rewrites those hooks
to use it directly with `supabase-js`, as a verified change. "Disconnect" runs the same rewrite in reverse. Design and
security rules: `architecture.md` section 6.

**The flow**: link the Supabase account (OAuth) -> fixed setup steps, no AI -> tables, access rules and sample data ->
the hooks are swapped by template (edited ones by an AI rewrite, checked by the gates and `uiFreezeGate`) -> one new
version. After that the app talks only to the creator's project.

**Files involved** (under `backend/src/services/` unless said otherwise):

| File | Role |
|---|---|
| `frontend/components/workspace/backend-connect.tsx` | The Connect UI, including "Move to direct Supabase" for apps connected earlier |
| `shared/app-backend/providers.ts` | The provider catalogue both sides read: each provider's `features` (`push`, `serverApis`, `ai`), reserved key prefixes and client paths; `backendFeatures(doc.backend)`, which everything else asks instead of a provider's name; and the `lib/backend-calls.ts` contract |
| `app-backend/types.ts`, `registry.ts` | `BackendProvider` (the server side of a provider) and the list of them |
| `app-backend/app-client.ts`, `clients.ts` | `AppClient` (the code a built app talks to its backend with) and which one an app uses |
| `app-backend/client-config.ts` | The public values written into an app's client |
| `app-backend/supabase/client/` | Supabase's `AppClient`: `lib/supabase.ts`, its config, the hook templates and `callsSource` (its `lib/backend-calls.ts`: Edge Functions, RPCs and live changes) |
| `app-backend/supabase/push-tokens.ts`, `store/test-push.ts` | The test push: the provider's `push.tokensFor` reads the creator's phones from the app's database |
| `app-backend/supabase/schema-sql.ts`, `sync.ts` | Data model -> tables, grants, policies, computed fields; applying it and seeding. A field added later gives the records already there an empty value (`emptyValue` in `shared/app-runtime/field-values.ts`: no text, 0, false, an empty list, the first choice), since screens read it as its type says; dates, photos and links stay null, and so does a field that must be unique. Foreign keys come after every table and seeds link their relations in a second pass (`seedEmpty`), so a relation to its own collection (comment replies) or a cycle works |
| `app-backend/supabase/push-sql.ts`, `shared/app-runtime/notify-rule.ts` | A collection's `notify` rules: checked, then compiled into triggers that send push notifications from the app's own database |
| `app-backend/supabase/schedule-sql.ts`, `shared/app-runtime/schedule-rule.ts` | A collection's `schedule` rules (push, change fields or delete once a record's moment comes): checked, then compiled into `app_schedule_tick()`, which `pg_cron` runs every 5 minutes in the app's own database |
| `shared/app-runtime/roles.ts`, `app-backend/supabase/role-sql.ts`, `shared/manifest/roles.ts` | An app's roles (a cook, a teacher), named by the planner: checked, kept in the app's own database, asked by access rules and pushes, and compiled into `lib/roles.ts` (`useRoles`, `useRolePeople`) with the tabs and screens only they see |
| `app-backend/people.ts`, `app-backend/supabase/role-people.ts`, `controllers/people.controller.ts`, `hooks/use-people.ts`, `components/workspace/people-panel.tsx` | The workspace's People panel: who has each role, and giving or taking one by email |
| `components/workspace/preview-roles.tsx` | "View as" under the preview: the app as each role, while it has no backend to give them |
| `app-backend/supabase/live-sql.ts`, `shared/app-runtime/live-rule.ts`, `shared/manifest/live.ts` | A collection's `live: true` (other people's changes show by themselves): checked, announced by Supabase Realtime, and compiled into `lib/live.ts`, which reads the lists that show the change again |
| `app-backend/supabase/room-sql.ts`, `shared/app-runtime/room-rule.ts`, `shared/manifest/rooms.ts` | A collection's `room` rule (who is here, who is typing, a game's moves, none of it saved): checked, guarded by the record's own read rule, and compiled into `lib/rooms.ts` (`useRoom`, `useTyping`) |
| `app-backend/supabase/payment-sql.ts`, `payment-function.ts`, `shared/app-runtime/payment-rule.ts`, `shared/manifest/payments-client.ts` | A collection's `payment` rule (amount from the database through a relation): the paid field kept from clients and a paid record frozen, the provider-neutral `app-pay` Edge Function (start, check, redirect, webhook), and `lib/payments.ts` (`pay`, `usePay`) |
| `shared/payments/providers.ts`, `app-payments/gateway.ts`, `app-payments/razorpay.ts`, `app-payments/registry.ts` | Payment providers: each one's label, currency, limits and keys, and its gateway (the server-side checkout code the payment function runs); Razorpay (Payment Links) is the first |
| `app-project/push.ts`, `shared/manifest/push.ts` | The app's side of push: links the phone to who is signed in, asks for permission, opens the screen a tapped push names; `fitNotifyToScreens` fixes a fresh app's tap targets to the screens it has |
| `app-backend/supabase/delete-account.ts` | The Edge Function that removes a user and their files |
| `app-backend/supabase/export-files.ts` | The `supabase/` folder and README section an export gets |
| `app-backend/supabase/{connect,management,provision,public-config}.ts` | OAuth, the Management API, setup steps, public values |
| `app-backend/provision-session.ts` | The provider-neutral half of setup |
| `app-backend/backend.service.ts` | Status, disconnect, schema sync; data calls of apps reached through this server |
| `app-backend/app-backend.ts` | The `app_backends` row and the app doc's `backend` field |
| `agent/backend-conversion.ts` | `convertBackend(run, projectId, previousBackend)` |
| `verify/conversion-prompts.ts`, `conversion-coder.ts`, `gates/ui-freeze.ts` | The AI rewrite and its extra gate |
| `app-project/data-layer.ts`, `auth-layer.ts` | Writes the data hooks and the account hook, local or through an `AppClient`. Each change is a numbered version (`HookVersion`, now 5: the local store's create type-checks for a collection with photos, which a create leaves out) and an app's untouched hooks and stores move to the current one on its next edit or build (`upgradedHooks`) |
| `app-project/settings-layer.ts` | Writes `hooks/useSettings.ts` from the data model's `settings`: one hook, kept on the phone, that every screen shares, so a unit or alert switch on the settings screen reaches the screens it is about. The same file with or without a backend. A build adds it to a new app or with an app's first settings, and adds new settings to it while it is untouched; an app that keeps its settings its own way is left alone. A request is also told each hook the AI wrote itself (`describeOwnHooks` in `data-layer.ts`), whether or not its target files import it. |
| `shared/app-runtime/access.ts` | Access rules: presets, parsing, and members-only rules (`{ "member": "memberships.group" }`): `memberLink` resolves which membership collection and which field tie a record to its group (or says why it can't, for the manifest validator), `groupField` names the field that can't change; party rules (`{ "party": "book" }`: the creator or the owner of the record that relation points at, for requests and bookings) resolve through `partyLink`; `settleRules` makes an unresolvable members or party rule owner-only. Enforced in `supabase/schema-sql.ts` (policies calling a `security definer` membership function) and `app-backend/app-ops.ts` (a `within` scope). Local mode doesn't apply it, as with owner rules |

**Apps connected earlier** still call `/api/app-runtime/...` until moved. That path is `app-project/rest-client.ts`,
`api-client.ts`, `with-backend.ts`, `backend-remote.ts`, `routes/app-runtime.routes.ts`, `app-backend/app-ops.ts`
(access rules), `postgres-data/`, `supabase/{auth,storage,services,self-host}.ts`, `self-host-files.ts` and
`frontend/lib/backend/`.

**Server keys (Phase 5, step 1):** the manifest's optional `server.secrets` names the keys an app's server side needs
(`shared/manifest/server.ts`: UPPER_SNAKE_CASE, not `SUPABASE_…`, at most 8, a label, a sentence of help and an https
link). The workspace Integrations panel's **Keys** row lists them; each is pasted in and goes straight into the app's
Supabase project as an Edge Function secret.

**APIs with a key (Phase 5, step 2):** `server.apis` declares an API (base URL, key, header or query auth, endpoints
with a sample answer each). The planner puts it in the plan, or an edit patches it in. The compiler then writes
`lib/server.ts` with typed `useApi`/`callApi`, and screens read the API through it. Until the key is set, or while the
app has no Supabase backend, the calls answer with the samples. Once the app has a direct Supabase backend, the
backend deploys a generated Edge Function (`app-api`) that adds the key, forwards only what is declared, and
rate-limits callers. What an API answers is never a data collection. A detail screen named after an endpoint with
one `{param}` ("movie-detail" and `movie`) gets an `id` param and loads the item from that endpoint
(`screenRecord`'s sibling `screenApiItem`). Setting a key needs the Supabase OAuth app's
`edge_functions_secrets_write` scope; a connection without it gets a "connect again" message.

| File | Role |
|---|---|
| `shared/manifest/server.ts`, `manifest/schema.ts` (`server`) | The section and its checks (`server_secret` diagnostics) |
| `backend/src/services/app-backend/server-keys.ts`, `controllers/server-keys.controller.ts` | Declared keys plus which are set, and setting or removing one, on whichever backend keeps them (`BackendProvider.server.keys`); no value is stored or returned |
| `backend/src/services/app-backend/supabase/server-keys.ts`, `management.ts` (`listSecretNames`, `setSecrets`, `deleteSecrets`) | Supabase's keys: its project's Edge Function secrets, with the creator's linked account |
| `frontend/components/workspace/server-keys.tsx`, `project-integrations.tsx` (`KeysRow`), `hooks/use-server-keys.ts` | The Keys row and its list |
| `shared/manifest/server-client.ts` | `lib/server.ts` (types from samples, `useApi`, `callApi`) and `serverApisDoc`, the calls as the coder sees them |
| `backend/src/services/app-backend/supabase/api-function.ts`, `server-functions.ts` | The `app-api` Edge Function source and limit SQL, and deploying or removing them when `server_hash` changes (also at connect) |
| `backend/src/services/agent/prompts.ts` (`SERVER_API_DOC`), `protocol.ts` (`server` in the plan), `shared/manifest/migrate.ts` (`withPlanServer`) | How the planner and coder declare APIs, and how a plan's APIs reach the manifest |

**AI in apps (Phase 5, step 3):** `server.ai` declares **tasks** (one request with a typed result: summarize, suggest,
read a photo into fields) and **chats** (an assistant, optionally taking photos). The compiler writes `lib/ai.ts`
(`useAITask`, `runAITask`, `useAIChat`), and screens use it. Only an app connected to a backend gets AI: the router,
the planner (whose context says `Backend: connected.` or not, `history-to-input.ts`), `syncManifest` and the change
gateway (`ai_needs_backend` in `verify/workspace.ts`) all hold to that. Until its AI is chosen, the calls answer with
the samples. With a direct Supabase backend, a generated Edge Function (`app-ai`) runs the declared
task or chat with the instructions baked in. It uses the creator's own OpenAI-compatible key, or Tendril AI paid from
the creator's credits with a daily cap. The workspace Integrations panel's **AI** row picks which. Chat replies stream
(SSE) and grow on screen as they arrive; `streamFunction` in the generated `lib/backend-calls.ts`
(`supabase/client/files.ts`) reads them.

| File | Role |
|---|---|
| `shared/manifest/server.ts` (`ai`, `AI_KEYS`, `usesAi`) | The section, its limits, and the AI's key names, which `secrets` may not use |
| `shared/manifest/ai-client.ts` | `lib/ai.ts` (result types from samples, hooks, photo reading, sample fallback) and `serverAiDoc` for the coder |
| `backend/src/services/app-backend/supabase/ai-function.ts`, `function-common.ts`, `server-functions.ts` | The `app-ai` Edge Function source (own key through `npm:openai`, or Tendril AI), the prelude it shares with `app-api`, and deploying both |
| `backend/src/services/app-ai/tendril-ai.ts`, `controllers/app-ai.controller.ts`, `routes/app-ai.routes.ts` | `POST /api/app-ai/:projectId`: token check, daily cap, the gateway call (streamed for chats), usage row and charge |
| `backend/src/services/app-ai/ai-settings.ts` | The AI row's view and changes: issuing a Tendril token (only its hash is kept), or setting the creator's own key, through `BackendProvider.server.keys` |
| `backend/src/services/credits/credits.service.ts` (`chargeAppAi`) | Fractions of a credit collect in `app_ai_access.owed`; whole credits go to the ledger as `app_ai` |
| `frontend/components/workspace/app-ai-setup.tsx`, `project-integrations.tsx` (`AiRow`), `hooks/use-app-ai.ts` | The AI row and its form |
| `backend/src/services/agent/prompts.ts` (`SERVER_AI_DOC`), `verify/prompts.ts` | How the planner and coder declare AI features and use `@/lib/ai` |

**How to explain it to someone technical**: "Connecting a backend is a verified code change, not a flag. The app's
hooks move from local stores to `supabase-js`, and row level security generated from the data model protects the
data. Our server is not in the request path."

---

## 9. Export: Download as ZIP

**What it does**: exports the current project's complete file tree as a standalone, runnable Expo SDK 58 project packaged into a downloadable `.zip` archive. Unzipping it and running `npm install && npx expo start` gives a ready-to-run app.

**The flow**:

```mermaid
flowchart TD
    A["User clicks 'Download as ZIP' in Export menu"] --> B["Client sends GET /api/projects/[id]/export/zip via apiClient"]
    B --> C["Server validates project ownership"]
    C --> D["workspaceFromDoc extracts project files from AppDoc"]
    D --> E["buildExportFileMap: withBackend swap (if a backend is connected) + scaffoldFiles(null) + README.md\n(+ server/ and .env.example for a connected app)"]
    E --> F["zipFileMap packages files into Buffer using JSZip"]
    F --> G["Server streams application/zip with attachment header"]
    G --> H["Client receives blob, creates object URL, triggers download"]
```

**Files involved**:

| File | Role |
|---|---|
| `shared/app-project/scaffold.ts` | Shared scaffold files (`babel.config.js`, generic `metro.config.js`, `.gitignore`, `README.md`) |
| `lib/app-project/zip-export.ts` | `buildExportFileMap` (async: applies `withBackend`; `selfHost` adds the server) & `zipFileMap` (JSZip in-memory bundling) |
| `backend/src/routes/projects.routes.ts`, `controllers/export.controller.ts` | `GET /api/projects/:id/export/zip`: returns the zip buffer as an attachment (`Cache-Control: no-store`) |
| `components/workspace/workspace-header.tsx` | Export dropdown menu item with loading spinner and error handling |

---

## 10. Export: Push to GitHub

**What it does**: connects a creator's GitHub account via OAuth and exports the complete project directly to a GitHub repository (new or existing) with real-time step-by-step progress streamed via SSE. Subsequent pushes can update the existing branch or branch off to a new branch.

**The flow**:

```mermaid
sequenceDiagram
    participant U as User
    participant UI as GithubPushDialog
    participant API as /api/projects/[id]/github/push
    participant GH as GitHub Git Data API
    participant DB as Postgres

    U->>UI: Click "Push to GitHub"
    opt Not Connected
        UI->>U: Redirect to GitHub OAuth (/api/github/connect)
        U->>UI: Callback saves encrypted token in github_connections
    end
    U->>UI: Configure repo/branch & click Push
    UI->>API: POST /push (SSE stream request)
    API->>UI: step: "resolving-repo"
    API->>GH: Create repo or verify existing repo
    API->>UI: step: "reading-branch"
    API->>GH: GET ref for target/base branch (detects empty repo if 404)
    API->>UI: step: "building-tree"
    API->>GH: GET the branch's tree; refuse if the repo's app files changed since the last push (unless overwrite)
    API->>GH: POST /git/trees with the app's files on base_tree, plus deletions of stale app files
    API->>UI: step: "committing"
    API->>GH: POST /git/commits (points to new tree, sets parent sha)
    API->>UI: step: "updating-branch"
    API->>GH: PATCH or POST /git/refs (updates or creates branch ref)
    API->>DB: Upsert project_github_links
    API->>UI: done: {owner, name, branch, commitSha, htmlUrl}
    UI->>U: Display success state with link to commit on GitHub
```

**Files involved**:

| File | Role |
|---|---|
| `lib/github/config.ts` | GitHub OAuth client configuration & environment validation |
| `lib/github/connect.ts` | OAuth authorization URL, state cookies, token exchange, and encrypted persistence |
| `lib/github/api.ts` | GitHub Git Database API client (`listRepos`, `createRepo`, `createTree`, `createCommit`, `updateRef`, etc.) |
| `lib/github/push.ts` | `pushProject` orchestration (builds on the branch's tree, deletes only stale app files, refuses on conflicting repo edits with `RemoteDivergedError`), and commit message formatting |
| `lib/github/sync-rules.ts` | Pure rules for a linked repo: `diffTrees`, `conflictingChanges` (what a push would clobber), `staleOwnedPaths` (what a push deletes), `isPullable`, `isMachineManaged` (package.json, lockfile, `.github/`) |
| `lib/github/import.ts`, `lib/github/errors.ts` | `importFromGithub`: a new project from a repository Tendril exported (the repo's app source + `.tendril/project.json`), checked by `verifyChange`; `refuse` and `guardGithub` (expired-token handling) shared with pull |
| `lib/app-project/tendril-meta.ts` | `tendrilMetaFile` (what every export carries for import) and `readTendrilMeta` (strict reader for an untrusted repo's copy) |
| `lib/github/pull.ts` | `pullFromGithub`: the repo's changes to app source since the last push, checked by `verifyChange` and committed as a new version |
| `lib/http/sse.ts` | Generic Server-Sent Events headers and event encoder |
| `backend/src/routes/github.routes.ts`, `controllers/github.controller.ts` | `GET /api/github/connect` (starts the OAuth redirect, skipped when already connected with the needed scopes), `/callback` (completes it and stores the encrypted token), `/status` (configured / connected / login) and `/repos` (the repository picker) |
| `backend/src/routes/projects.routes.ts`, `controllers/github.controller.ts`, `lib/github/github.service.ts` | `GET /api/projects/:id/github` (the project's repo link and a suggested commit message) and `POST /api/projects/:id/github/push` (runs the push and streams SSE progress) |
| `components/workspace/github-push-dialog.tsx` | Push dialog with connection states, repository/branch controls, and live step progress |
| `components/home/import-github-dialog.tsx`, `hooks/use-github.ts` | **Import** in "Your projects": connect GitHub (returning to the home page), pick or type `owner/name`, and open the new project; also the shared GitHub status, repo list and import hooks |
| `components/workspace/github-sync.tsx`, `hooks/use-github-pull.ts` | **Pull changes** in the push dialog of a linked project, and the "repository has changes" prompt (pull, or overwrite) shown when a push is refused |
| `db/schema.ts` | `github_connections` and `project_github_links` tables |

---

## 11. Publish & EAS Builds: Native App Export & Web Hosting

**What it does**: compiles generated apps either into installable native packages (`.apk` / `.aab` for Android, `.ipa` for iOS) or publishes them as live websites via Expo EAS Hosting with a stable URL preserved across republishes. Offloads compute to the user's connected GitHub repository (GitHub Actions minutes) and their own Expo / EAS account. Links directly to EAS cloud-hosted artifacts and live web hosting URLs.

**The flows**:

```mermaid
sequenceDiagram
    participant U as User
    participant UI as PublishDialog / PreviewPanel
    participant API as /api/projects/[id]/publish & .../publish/web
    participant GH as GitHub API & Actions
    participant EAS as Expo EAS Cloud & Hosting
    participant WH as /api/publish/webhook & .../web-webhook
    participant DB as Postgres

    rect rgb(240, 248, 255)
    note right of U: Native App Build Flow
    U->>UI: Select platform, format, version & click Publish
    UI->>API: POST /api/projects/[id]/publish
    API->>DB: Seed/read project_app_identities & insert queued builds row
    API->>GH: Push eas.json, workflow, report script, and patched app.json
    API->>GH: Seal & PUT Actions secrets (EXPO_TOKEN, PUBLISH_WEBHOOK_SECRET)
    API->>GH: POST /actions/workflows/eas-build.yml/dispatches
    API-->>UI: { ok, buildId }
    GH->>EAS: eas build --platform <platform> --profile <profile> --wait --json
    EAS-->>GH: Build finished / failed (artifactUrl, error)
    GH->>WH: POST /api/publish/webhook (HMAC-signed report-build.js)
    WH->>DB: markReady / markFailed
    DB-->>UI: NOTIFY -> SSE status-stream -> refetch /api/projects/[id]/builds
    UI->>U: Display Ready badge + direct Download link
    end

    rect rgb(245, 255, 245)
    note right of U: Web Hosting Deploy Flow
    U->>UI: Click Publish to Web / Republish
    UI->>API: POST /api/projects/[id]/publish/web
    API->>DB: Atomic claim web_deployments (status: queued)
    API->>GH: Push eas-web-deploy.yml, report-web-deploy.js, and app.json
    API->>GH: POST /actions/workflows/eas-web-deploy.yml/dispatches
    GH->>GH: npx expo export -p web
    GH->>WH: POST /api/publish/web-webhook (ping: stage: "deploying")
    WH->>DB: markWebDeploying
    GH->>EAS: eas deploy --prod --json
    EAS-->>GH: Deployed (url)
    GH->>WH: POST /api/publish/web-webhook (status: "ready", url)
    WH->>DB: markWebReady (preserves URL across republishes)
    DB-->>UI: NOTIFY -> SSE status-stream -> refetch /api/projects/[id]/publish/web
    UI->>U: Show Live badge + Open / Copy Link buttons in Dialog & Preview toolbar
    end
```

**Files involved**:

| File | Role |
|---|---|
| `components/workspace/publish-dialog.tsx` | Native build picker, web deployment tab with 4-step progress row (Preparing → Building → Deploying → Live), URL copy/open, and build history |
| `components/workspace/preview-panel.tsx` | Preview toolbar chip displaying active deploy stage or ready pill with live host and copy-link button |
| `components/workspace/expo-connect-dialog.tsx` | Token-paste dialog connecting user's Expo Personal Access Token to their account |
| `components/workspace/workspace-header.tsx` | Dropdown menu links to Expo Connect / Publish dialogs and dynamic Publish button |
| `lib/publish/dispatch.ts` | Shared helper extracting default branch resolution, project push, secret upsert, workflow dispatch, and correlation |
| `lib/publish/eas-config.ts` | Profile naming, `eas.json` generator, `app.json` patcher, and workflow/script template builders for native builds |
| `lib/publish/eas-web-config.ts` | `patchAppJsonForWebDeploy`, `buildWebDeployWorkflowYaml`, and `buildWebDeployReportScript` for EAS web hosting |
| `lib/publish/web-deploy.ts` | Web deployment database helpers: `claimWebDeployment`, `getWebDeployment`, `markWebDispatched`, `markWebBuilding`, `markWebDeploying`, `markWebReady`, `markWebFailed` |
| `lib/publish/run-web-deploy.ts` | Orchestrates web deploy: workspaces app doc → patches app.json → dispatches `eas-web-deploy.yml` workflow |
| `lib/publish/app-identity.ts` | The bundle ID (one value for the iOS bundle identifier and Android package, `project_app_identities`): created on first use from the app's own app.json, or `com.<Expo username>.<app slug>` (email name if Expo isn't connected), made unique across projects; the old `com.anything.*` placeholder is never copied. `setBundleId` changes it until a native build has succeeded (`isIdentityLocked`), then refuses |
| `lib/store/store-settings.service.ts`, `lib/store/apply.ts`, `controllers/store.controller.ts` | Store settings (Store tab): read/save name, URLs, splash colour, permission texts and bundle ID; validate and store the icon (1024×1024 PNG, warns on an alpha channel) and splash; `storeExportFiles` + `applyStoreSettings` apply them to every export |
| `shared/app-project/store-readiness.ts` | Permission catalogue (permission → config plugin option), PNG header reader, bundle-ID rules, and `checkStoreReadiness` (the list shown on the Store tab and summarised on the Mobile tab). Besides the settings it reads the project's files and collections (L2.4): accounts without a delete-account call (blocks submission), empty `onPress` handlers, user-generated content with no report/block, and permission plugins declared but unused or used but undeclared |
| `components/workspace/store-settings-panel.tsx`, `hooks/use-store-settings.ts` | The Store tab of the publish dialog and the Mobile tab's "things to set" note |
| `lib/store/firebase.ts`, `lib/store/test-push.ts`, `components/workspace/push-setup.tsx` | Push for a published Android app: check the uploaded google-services.json against the app's package, ship it in exports, and send a test push to the creator's phone with Firebase errors in plain words. `PushSetup` is the push row of the workspace Integrations panel (§16c); `PushSetupNote` is the "Set up push" prompt in the chat and on Publish's Mobile tab |
| `lib/publish/github-secrets.ts` | Libsodium `crypto_box_seal` encryption for GitHub Actions repository secrets |
| `lib/publish/webhook-auth.ts` | `readSignedReport` (parse a workflow report, load its row, check the signature against the row's project) and Stripe-style HMAC-SHA256 signature generation and verification for publish webhooks, keyed per project: `projectWebhookSecret(projectId)` derives the key from the server's `PUBLISH_WEBHOOK_SECRET`, and `dispatch.ts` stores that derived key (never the server secret) in the builder's repo |
| `lib/publish/expo-connect.ts` | Personal Access Token validation via Expo GraphQL API, AES-GCM encryption, and connection management |
| `lib/publish/builds.ts` | Query helpers for build row lifecycle (`createQueuedBuild`, `markDispatched`, `markReady`, `markFailed`) |
| `lib/publish/run-publish.ts` | End-to-end native publish orchestration: `nativeExportFiles` → add the build workflow and report script → dispatch via `dispatchProjectWorkflow`, storing the build's native hash |
| `lib/publish/native-export.ts`, `lib/publish/native-hash.ts` | The files a build and an OTA update both push (export, patched app.json, eas.json, `configure-updates.js`) and the hash of their native make-up |
| `lib/publish/reports.ts`, `lib/publish/report-sweeper.ts` | Applying a build / web-deploy report once trusted (shared by the signed webhooks and the sweeper), and the sweeper that reads `tendril-report` artifacts from finished GitHub runs whose webhook never arrived |
| `lib/publish/publish-context.ts` | Checks shared by native build, web deploy and OTA update (built project, GitHub link + workflow scope, Expo), GitHub error mapping, and the webhook URL helper |
| `lib/publish/ota.service.ts`, `ota-updates.ts`, `eas-update-config.ts`, `controllers/ota.controller.ts` | Over-the-air updates: publish (refused with `needs_new_build` when the native hash differs from the installed build's), history, the `eas-update.yml` workflow and its report script, and the signed `update-webhook` |
| `components/workspace/updates-panel.tsx`, `hooks/use-ota-updates.ts` | The Updates tab of the publish dialog |
| `lib/store-credentials/` (`apple-key.ts`, `google-key.ts`, `jwt.ts`, `store-credentials.service.ts`), `controllers/store-credentials.controller.ts`, `routes/store-credentials.routes.ts` | Store keys: parse and check an App Store Connect key (ES256 token, list one app) or a Google Play service account (RS256 token exchange), store it encrypted per user, list/delete, and decrypt it for a submission |
| `lib/publish/submit.service.ts`, `store-submissions.ts`, `eas-submit-config.ts`, `controllers/submit.controller.ts` | Store submission: checks (ready AAB/IPA, matching key, readiness blockers, track or App Store Connect app ID), the repo secret, the `eas-submit.yml` workflow with `configure-submit.js` and `report-submit.js`, history, and the signed `submit-webhook` |
| `components/workspace/store-submit-dialog.tsx`, `hooks/use-store-submissions.ts` | The submit wizard, opened by **Submit** on a ready AAB or IPA build: blockers, key picker (or add one inline), track or app ID, and this build's submissions |
| `components/store/store-credentials-dialog.tsx`, `store-credential-form.tsx`, `hooks/use-store-credentials.ts` | **Store keys** in the account menu: list, delete and add keys (paste or pick the `.p8` / `.json` file) |
| `backend/src/routes/projects.routes.ts`, `controllers/publish.controller.ts`, `lib/publish/publish.service.ts` | `POST /api/projects/:id/publish` (validate target, insert the queued build, dispatch the native workflow), `GET .../builds`, `POST .../builds/:buildId/retry` (a new row, the old failure stays), `POST .../builds/:buildId/stop`, and `GET` / `POST` / `DELETE .../publish/web` (current deployment and run history; claim and dispatch; stop). Refetched by the dialogs whenever the status stream reports a change |
| `backend/src/routes/publish.routes.ts` | `POST /api/publish/webhook`, `/web-webhook`, `/update-webhook` and `/submit-webhook`: unauthenticated, HMAC-verified receivers for native build results and web-deploy stage pings and results. Mounted before the JSON body parser so the raw body can be signature-checked |
| `backend/src/routes/expo.routes.ts` | `POST /api/expo/connect` (validate and save a Personal Access Token), `GET /api/expo/status`, `POST /api/expo/disconnect` |
| `db/schema.ts` | `builds`, `web_deployments`, `project_app_identities`, `expo_connections`, `ota_updates`, `store_credentials` and `store_submissions` tables (partial unique indexes keep one in-flight build per target, update per project, submission per build) |
| `.github/workflows/eas-build.yml` | Generated GitHub Actions workflow running in user's repo to execute EAS build |
| `.github/workflows/eas-web-deploy.yml` | Generated GitHub Actions workflow running in user's repo to export web and deploy via EAS Hosting |
| `.github/scripts/report-build.js` | Generated Node script running in user's workflow to sign and report native build results back |
| `.github/scripts/report-web-deploy.js` | Generated Node script running in user's workflow to sign and report web deploy stage & result back |
| `eas.json` | Generated EAS configuration file defining production profiles with remote versioning |

---

## 12. Authentication

**What it does**: email + password sign-up/sign-in/sign-out for the builder app
itself. Supabase Auth checks the password; the backend then issues and tracks its own
session, so nothing about a session depends on a remote service after sign-in.

**The flow**:

```mermaid
flowchart TD
    A["You submit the
sign-in / sign-up form"] --> B["Backend asks
Supabase Auth to check
the email + password"]
    B --> C{"Valid?"}
    C -- "No" --> D["Error shown
(e.g. wrong password)"]
    C -- "Yes" --> E["Backend creates its own
session row (hashed token)
and sets a cookie"]
    E --> F["Every future request you make
includes that cookie"]
    F --> G["Every API route checks
the cookie through ONE
shared helper function"]
```

**Step by step, in plain English**:

1. You fill in the sign-in or sign-up form and submit.
2. The backend sends the email and password to Supabase Auth, which is the only thing that ever sees or checks the password.
3. If something is wrong (bad password, email taken, etc.), you get Supabase's message back; server-side failures get a generic one.
4. If it succeeds, the backend closes the Supabase session it just opened (it is never used again), creates a session of its own in the `user_sessions` table, and sets a cookie holding a random token. Only the token's hash is stored.
5. From then on, every request your browser makes includes that cookie.
6. Every protected part of the app checks it through one shared helper (`getCurrentUser`): look up the session row, then the user row (cached for 30 seconds).
7. Signing out deletes the session row, so it stops working immediately.

**Files involved**:

| File | Role |
|---|---|
| `frontend/components/auth/auth-dialog.tsx` | Sign-in modal UI: only "Continue with Google" and "Continue with GitHub" (the email + password form and the forgot-password and `/auth/reset` screens were removed from the UI on 2026-12-09; the backend routes still exist) |
| `frontend/components/auth/auth-provider.tsx` | React context exposing the current user. Signing out loads the landing page; so does an ended session, detected after any 401 or when the tab regains focus |
| `backend/src/routes/auth.routes.ts`, `controllers/auth.controller.ts` | `/api/auth/{session,sign-in,sign-up,sign-out}` |
| `backend/src/services/identity/index.ts`, `types.ts` | `identity`: the builder's sign-in provider behind the `IdentityProvider` interface |
| `backend/src/services/identity/supabase.ts` | The Supabase Auth implementation: password check on sign-up/in, the Google and GitHub OAuth URL and the token check for the return (`oauthUrl`, `signInWithToken`), then hands off to `sessions.ts` |
| `frontend/app/auth/callback/page.tsx`, `frontend/lib/auth-return.ts` | Where Google sign-in lands: reads the one-time code from the URL query, posts it to `/api/auth/oauth` (where it is redeemed with the PKCE verifier cookie), then returns to the page the user was on |
| `backend/src/services/identity/sessions.ts` | Issues, looks up and deletes our own sessions (`user_sessions`); stores only a SHA-256 of the token |
| `backend/src/services/session.ts` | Cookie name and options |
| `backend/src/services/users.ts` | `ensureUser`: creates the local `users` row (with the 30 signup credits, also written to `credit_ledger`) on first sight of an identity |
| `backend/src/services/credits/credits.service.ts` | `creditShortfall` (checked before a run starts: a minimum balance per task, plus the minimum of every run already going in the user's other projects, from `runningTasksOf` in `agent/run-store.ts`) and `chargeRun` (after a successful run: its `llm_usage` cost × `CREDIT_MARGIN`, one ledger row per run, deducted from `users.credits`; repair calls, `is_repair`, are never billed) |
| `backend/src/services/current-user.ts` | `getCurrentUser`, used by every protected route; throws `ServiceUnavailableError` if the session or user lookup fails twice. Caches a confirmed session for 30s; `forgetSession` drops it on sign-out |

**How to explain it to someone technical**: "Supabase Auth is only the password
checker. Our own `user_sessions` table is the source of truth for who is signed in, so
sessions last 30 days, can be revoked instantly, and need no network call to a third
party. Every protected API route calls the same helper to get the current user or fail
consistently."

---

## 13. Asset/file serving

**What it does**: images and other binary assets attached to a prompt, or generated/
used by a project, are stored in S3-compatible storage and served back through the
app rather than directly from the storage provider.

**The flow**:

```mermaid
flowchart TD
    A["You upload an image\n(e.g. with your prompt)"] --> B["Stored in S3-compatible\ncloud storage, not on this server"]
    B --> C["Only a 'key' (like an ID)\nis saved in the project"]
    C --> D["When the app needs to\nshow that image..."]
    D --> E["It asks THIS app's own\nroute for it,\nnever the storage bucket directly"]
    E --> F["This app fetches it from\nstorage and streams it back"]
```

**Step by step, in plain English**:

1. When you upload an image (say, attaching a reference photo to your prompt), it's stored in S3-compatible cloud storage — not saved directly on this server.
2. Only a short reference ("key") to that file is kept in the project's data.
3. When anything in the app needs to display that image later, it never talks to the storage bucket directly.
4. Instead, it asks this app's own file-serving route for it, using the project ID and the key.
5. That route fetches the real file from storage and streams it back — acting as a safe middleman so raw storage URLs/credentials are never exposed to the browser.

**Files involved**:

| File | Role |
|---|---|
| `lib/storage.ts` | Upload/fetch helpers against S3-compatible storage (AWS SDK) |
| `backend/src/routes/app-files.routes.ts`, `controllers/app-files.controller.ts` | `GET /api/app-files/:projectId/*key`: serves a stored asset by key, scoped to a project, with `nosniff`, `Content-Security-Policy: default-src 'none'; sandbox` and `Cache-Control: private, max-age=86400, immutable`; a missing or foreign key is a plain-text 404 |

---

## 14. Homepage: project cards, previews, and public sharing

**What it does**: signed-in users see their own projects on the homepage as cards
with a live, always-current mini preview of the app (not a stale screenshot) and a
three-dot menu (Open, Rename, Duplicate, Share, Export, Delete). Sharing a project
makes it visible to signed-out visitors in a public gallery; clicking a public card
opens a dialog where the visitor can actually use the generated app — real UI,
sandboxed sample data — without signing up, and **remix** it: one click copies the
app into their own private project (signing up first if needed). Signed-in users see
the same community gallery under their own projects.

**The flow**:

```mermaid
flowchart TD
    A["Homepage loads"] --> B{Signed in?}
    B -- yes --> C["GET /api/projects\n(own projects + isPublic/publicSlug)"]
    B -- no --> D["GET /api/public/projects\n(only projects marked public)"]
    C --> E["ProjectCard: live mini preview\n+ three-dot dropdown"]
    D --> F["PublicProjectCard: live mini preview"]
    E -->|Share toggle| G["PATCH /api/projects/[id]/visibility"]
    F -->|Click| H["PublicPreviewDialog\nGET /api/public/projects/[slug]"]
    G --> I["projects.is_public / public_slug"]
    H --> J["AppRuntimeProvider + RuntimeFrame,\nforced to a fresh local backend"]
```

**Step by step, in plain English**:

1. Every project card's preview is a real, live render of the app's first screen — it lazily mounts the same sandboxed iframe runtime the workspace canvas/preview uses (`RuntimeFrame`/`AppRuntimeProvider`), scaled down. There's no separate screenshot pipeline to keep in sync. App docs are ~140 KB each and count as database egress, so `GET /api/projects` leaves them out: an owner's card fetches its own (`GET /api/projects/:id/preview`) when it is first seen, and again only after the project's `updatedAt` moves. For the public grid the backend keeps the docs in memory and re-reads only those whose `updated_at` changed (`listPublicProjects` in `services/projects/projects.service.ts`). Every write to `preview_screens` must therefore set `updated_at`.
2. The three-dot menu on an owner's card calls one small owner-only route per action: rename and delete share `PATCH` / `DELETE /api/projects/:id`, duplicate and visibility each get their own sub-route, and Export reuses the existing `export/zip` route.
3. Turning "Share" on sets `projects.is_public = true` and generates a `public_slug` the first time (kept stable afterward). That's what makes the project show up in `GET /api/public/projects` and resolvable at `/p/[slug]`. The same toggle is also reachable from inside the workspace itself, via the header's Export menu → "Share project…" (`components/workspace/workspace-header.tsx`'s `ShareDialog`), which calls the identical `visibility` endpoint.
4. A signed-out visitor clicking a public card never gets the owner's real data or connected backend: the preview always runs against a brand-new `LocalBackend` (seeded from the project's own sample data, isolated to the visitor's browser), regardless of what the project is actually configured to use.
5. **Remix** (`POST /api/public/projects/:slug/remix`, `services/projects/remix.ts`) copies only the app itself — screens, data model, themes, code, design.md — into a new `ready` project owned by the caller, committed as version 1 ("Remixed from …"). The source's prompt, uploaded assets, chat history and backend data are never copied, and the remix gets its own backend like any new project. Making a project public therefore also makes it remixable, which the Share dialog says.
6. **Official templates** are ordinary public projects with no owner (`user_id` null), built by `npm run seed:templates` (`backend/scripts/seed-templates.ts`, a live run that spends model credits) from eight curated prompts, each paired with a design preset. They are published under fixed `template-<name>` slugs only after they build, list first in `GET /api/public/projects` (`isTemplate: true`, shown as a "Template" badge), and remix like any other public app. `--force` rebuilds (the old one stays live until the new build succeeds); `--only` picks some.
7. The same public payload (`screens`, `themes`, `dataModel`, `files`) also powers a standalone `/p/[slug]` page, so a shared link works for someone who never visits the homepage gallery.

**Files involved**:

| File | Role |
|---|---|
| `components/home/app-gallery.tsx` | Fetches + lays out the signed-in grid; `CommunityApps` (public grid + preview dialog) is shown to everyone |
| `components/home/card-carousel.tsx` | The grid both lists use. On phones it becomes a swipeable carousel: native scroll-snap, a CSS scroll-driven depth effect (`.carousel-slide` in `globals.css`) and a position bar |
| `components/home/project-card.tsx` | Owner's card: dropdown (rename/duplicate/share/export/delete dialogs) |
| `components/home/public-project-card.tsx` | Visitor's card: opens the preview dialog |
| `components/home/card-preview.tsx` | Lazy-mounted live mini render shared by both card types, cropped to the top of the app on a lit sage panel |
| `hooks/use-project-preview.ts` | One owned project's app doc for its card, cached by `updatedAt` |
| `components/home/public-preview-dialog.tsx`, `remix-button.tsx` | Fetches a public project client-side and renders it interactively; the Remix button, also on the template pages (`/p/[slug]`) |
| `hooks/use-remix-project.ts` | Remix mutation: signs the visitor up first if needed, then opens the new project |
| `backend/scripts/seed-templates.ts`, `scripts/build-from-prompt.ts` | Builds and publishes the official templates; `build-from-prompt` (plan + generate on a draft row) is shared with `eval-apps.ts` |
| `backend/src/services/projects/remix.ts` | Copies a public project's app doc into a new private project |
| `components/home/public-app-player.tsx` | Shared `AppRuntimeProvider` + `AppPreview` wiring (local-only backend), used by the dialog and the `/p/[slug]` page |
| `app/p/[slug]/page.tsx` | Standalone public page for a shared link (server-fetches, no client round trip) |
| `db/projects.ts` | `renameProject`, `deleteProjectForUser`, `duplicateProject`, `setProjectVisibility`, `listPublicProjects`, `getProjectDocs`, `getPublicProjectBySlug` |
| `db/sql/project-visibility.sql` | Adds `is_public` / `public_slug` to `projects` |
| `backend/src/routes/projects.routes.ts`, `controllers/projects.controller.ts` | `GET /api/projects/:id/preview` (a card's app doc), `PATCH` / `DELETE /api/projects/:id` (rename; delete, which also removes the stored assets), `POST .../duplicate`, `PATCH .../visibility` and `PUT .../design` (the project's own design.md) |
| `backend/src/routes/public.routes.ts`, `controllers/public.controller.ts` | `GET /api/public/projects` (the 24 most recently updated public projects) and `GET /api/public/projects/:slug` (the single-project preview payload), both unauthenticated, and `POST /api/public/projects/:slug/remix` (signed in) |
| `shared/app-runtime/app-doc.ts` | `projectFilesFromDoc`, `plannedRoutesFromScreens` — shared helpers also used by the workspace |

---

## 14b. Public pages and search visibility

**What it does**: the pages that explain Tendril to visitors, search engines and AI assistants, and the tags that say which pages may be listed. The plan and what is still to do: `docs/seo-plan.md`.

**How it works:**
- **One address.** `SITE_URL` (`https://tendril.co.in`) is used for canonical links, the sitemap and share cards. With `REDIRECT_APP_HOST=1`, page visits on `app.tendril.co.in` redirect there; `/api` does not, because OAuth callbacks, webhooks and apps already built call it.
- **What is listed.** The home page, the information pages, the legal pages and the official templates. An app someone shares is `noindex` and not in the sitemap, because they chose "Anyone with the link". Workspace, account, sign-in and admin pages are `noindex` too.
- **Numbers come from the code.** The pricing page reads `CREDIT_PACKS`, `SIGNUP_CREDITS` and `estimateBuildCredits`, so it can't drift from what is charged.
- A new public page uses `ContentPage` and `pageMetadata`, and is added to `PAGES` in `app/sitemap.ts`.
- **Visit counts** come from Vercel Web Analytics (`components/site-analytics.tsx`). `publicPageUrl` (`lib/analytics.ts`) drops signed-in pages and shared apps, and strips every query value except `utm_*`, because sign-in and reset links carry one-time codes there.

| File | Role |
|---|---|
| `frontend/lib/seo.ts` | `pageMetadata` (title, description, canonical, share card) and `NOINDEX` |
| `frontend/app/robots.ts`, `sitemap.ts`, `opengraph-image.tsx`, `public/llms.txt` | Crawler rules, the page list, the share image, a plain-text summary for AI tools |
| `frontend/app/guides/*`, `components/home/guide-page.tsx` | Guides: `GuidePage` adds the author, date and `Article` structured data to `ContentPage`. Example figures come from a real build; outside prices link to their source |
| `frontend/app/pricing`, `features/*`, `india`, `templates`, `about`, `components/home/content-page.tsx` | The information pages and their shared frame |
| `frontend/lib/templates.ts`, `GET /api/public/templates` | The official templates, refreshed hourly |
| `frontend/components/json-ld.tsx` | Structured data on the home page |
| `backend/src/middleware/origin.ts` | Trusts both `FRONTEND_URL` (the site) and `NEXT_PUBLIC_APP_URL` (the older app address) |

---

## 15. Images: seed photos, AI generation, uploads

**What it does**: gives a generated app real pictures, and lets you swap the picture on any element. There are three separate mechanisms.

**The flow**:

```mermaid
flowchart TD
    A["Build: the data model has\nrecords with blank image fields"] --> B["fillSeedImages: search the curated\nimage library (Postgres full-text)"]
    B --> C{"A good match in the\nright category?"}
    C -- "Yes" --> D["Photo URL (hosted on ImageKit)\nwritten into the seed record"]
    C -- "No" --> E["Left blank (themed gradient tile)\nand the query is logged as a miss"]
    F["You select an image in the\ncanvas editor"] --> G{"What do you want?"}
    G -- "Generate" --> H["POST /api/imagekit/generate:\nAI image, re-hosted on ImageKit"]
    G -- "Transform" --> I["POST /api/imagekit/transform:\nan ImageKit URL with the effect applied"]
    G -- "Upload" --> J["POST /api/imagekit/upload:\nyour file on ImageKit"]
    H --> K["Saved as an imageSrc canvas edit:\na codemod, no AI, verified like any edit"]
    I --> K
    J --> K
```

**Step by step, in plain English**:

1. The AI never writes an image URL. When a collection has an image field it only names a **category** (avatars, beauty, books, clothing, coffee, electronics, fitness, food, home, jewelry, movies, shoes, vehicles).
2. After the data model is written, `fillSeedImages` looks up one photo per blank image field in a curated library of real photos (stored on ImageKit, indexed in Postgres), using the record's own text plus its collection label. The category is a hard filter, a photo is never reused within one build, and four lookups run at a time.
3. When nothing fits well enough, the field stays empty on purpose: the app shows a themed gradient tile, which looks better than an unrelated photo. The query is recorded in `image_library_misses` so the library's gaps are visible and can be filled later.
4. Separately, in the canvas editor's image section you can generate an AI image from a prompt (with a style preset), apply effects such as "remove background" or "upscale" to an image, or upload your own. The result is saved as a normal canvas edit.

**Files involved**:

| File | Role |
|---|---|
| `lib/agent/seed-images.ts` | `fillSeedImages`: for each `image` field in the seed records, a description (`"<subject>, <setting>"`, written by the foundation agent) is looked up in the library; a miss gets the final URL of a photo queued for generation, and a blank field uses the older title lookup. Four at a time, emitting "Finding product photos (n/total)". No description is ever left in the result (`shared/app-runtime/image-fields.ts`) |
| `lib/image-library/match.ts` | `findLibraryImage` (tokenise, drop stopwords, `websearch_to_tsquery`, rank, category filter, `MIN_RANK_THRESHOLD` 0.05) for blank fields, `findLibraryImageByDescription` (every subject word must match, the setting only ranks; portraits search `avatars` and need the gender word) and `tokenizeQuery` |
| `lib/image-library/save.ts` | `saveGeneratedImage`: adds a finished generated photo to `image_library` so the next app can match it |
| `lib/image-jobs/queue.ts`, `worker.ts` | The `image_jobs` queue: `enqueueImageJobs`, the claim query (`for update skip locked`, 3-minute lease), and a poll loop (every 5 s, 3 jobs at once, started in `index.ts`) that generates with Cloudflare, uploads to the pre-assigned path, saves to the library and marks the job done. 3 attempts, then `failed`; a daily-limit error holds jobs until 00:01 UTC without using an attempt; any job still pending 30 minutes after it was queued is marked `failed` (`failTimedOutJobs`, run on every poll) |
| `lib/image-library/misses.ts` | `recordMiss`: upserts the unmatched query and bumps its hit count; never throws |
| `shared/image-library/categories.ts` | The twelve categories, shared by the data model and the matcher |
| `db/sql/image-library.sql`, `db/schema.ts` | `image_library` (with a generated weighted `tsvector` and a GIN index), `image_library_misses`, and (schema.ts, a normal migration) `image_jobs` |
| `backend/scripts/seed-image-library.ts` | Offline bulk import of photos into ImageKit and `image_library` |
| `lib/imagekit/index.ts` | ImageKit client: credentials from env, prompt-to-transformation parsing (`parsePromptToTransformations`), URL building, uploads (a simulated URL when no private key is set; `uniqueFileName: false` keeps the exact file name) |
| `lib/imagekit/generate.ts` | `generateImage` (Cloudflare FLUX.1 schnell and the AI gateway, in an order set by `NODE_ENV`, each the other's fallback; `ImageQuotaError` only when Cloudflare's daily free allowance is used up and nothing else could render) and `generateAiImage` for the canvas editor (`generateImage` when a provider is configured, else pollinations.ai) |
| `lib/app-project/kit-media.ts` | `Hero` (`title` is optional, so a detail screen shows its title once; with no image, title, subtitle or children it shrinks to the row its back button needs instead of an empty block of color): an edge-to-edge one (`rounded={false}`) that is the first thing on a `Screen`/`ListScreen` lifts itself through the top padding (`ScreenTopContext`, from `kit.ts`) so the photo runs under the status bar to the top of the phone, and its back button measures where the Hero sits and drops by the status-bar inset. In a `ParallaxScroll` header (`motion.ts`) the Hero hands its back action to the button `ParallaxScroll` keeps pinned while the header scrolls away (`ParallaxHeaderContext`), and keeps its text above the sheet that climbs over the header's bottom. The kit's `Photo`, plus `MediaCard` and `Hero`, draw the theme gradient under every photo and retry a still-being-generated one (new `?r=N` each time, because the CDN caches a 404 for about half a minute) |
| `backend/src/routes/imagekit.routes.ts`, `controllers/imagekit.controller.ts` | `POST /api/imagekit/generate`, `/transform`, `/upload` |
| `components/workspace/element-editor/image-section.tsx` | The editor UI that calls those three routes and saves the result as an `imageSrc` edit |

---

## 15b. Installing npm packages in generated apps

Generated apps may import `ALLOWED_PACKAGES` (`shared/app-project/project.ts`) and any npm package the project has added.

**Asking for one.** There is no list of allowed extra packages: any name on npm can be asked for in chat. Three things carry the request. A package the message names outright (an npmjs.com link, an `npm install ...` line, or plain words such as "using date-fns" or "with the dayjs library": a hyphenated or scoped name after using/use/with/via, or a plain name followed by library/package) is found in the text itself (`agent/package-mentions.ts`, run from `execute.ts` once the app exists), so it is added whichever way the message is handled. The fast router lists `packages` on its `edit` route (`verify/router.ts`, `agent/router.ts`); it no longer refuses a package. And the planner lists `packages` (`"name"` or `"name@1.2.3"`, at most 5) in `propose_plan`, or in `request_edit` for a change to a built app

Checks see an added package through `Workspace.packages`, which `applyChangeSet` carries into every changed workspace. During a check, `package.json` doesn't list the package yet, because it's rewritten only when the version is saved, so `addedImports(files, packages)` takes versions from the document first. That's how the render check gets the bundles. The shared-components step of a new build (`buildShell`, `typecheckComponents` in `agent/generation.ts`) and each new screen get the same `packages`, so a date helper written as a component can use the package too. Each added package gets a runtime when it is installed (`AddedPackage.runtime`, from `runtimeOf` in `shared/app-project/native-catalog.ts`): `js` (no native code: pre-bundled and run everywhere), `expo-go` (native code that Expo Go already carries) or `store` (native code no preview app has). The catalog `EXPO_GO_PACKAGES` lists what Expo Go (SDK 58) carries, with Expo's pinned versions (a test checks them against `bundledNativeModules.json`); asking for one of those gets that version, and the shared install `.device/_deps/sdk-58` holds the whole catalog (`sharedDepsPackageJson`, so `npm run device:deps` after the catalog changes). A package is only `expo-go` when it is itself in the catalog, because the phone's Metro finds the real module in that shared install. `runtimeOf` lives in `shared/app-project/prune.ts`; `native-catalog.ts` is data only (`EXPO_GO_PACKAGES`, and `WEB_PACKAGES` for the catalog packages that also have a working web build, today only `react-native-svg`, which the web preview then bundles for real). A bundle that needs a catalog package (`react-native-qrcode-svg` needs `react-native-svg`) leaves it external and records it in `AddedPackage.requires`, and `addRequestedPackages` adds it to the app too; `addedImports` also counts such catalog packages that are in `package.json` but not imported. A package the app lists but the server cache lacks (new server, or an old cache entry without a runtime) is reinstalled by `restorePackages` before the checks run.

What each preview loads: the web preview and the render check run the bundle for `js` and a stand-in for the other two (`packages/native-stub.ts`, served by `previewModule`: rendered as a component it shows its children or nothing, called any other way it returns another stand-in, and the statics React inspects on a component stay undefined, so the model can write the real code instead of being pushed off the package; a test renders it with real React and expects no warning). The phone gets the bundle for `js`, the real module for `expo-go` and the stand-in for `store` (`withPackageFiles` writes each to `_packages/`). The `expo-go` file is a guarded loader (`guardedLoader`): it requires the real module and falls back to the stand-in if that preview app turns out not to have it (the Tendril app has only part of the catalog), so the app opens either way. The Metro resolver skips a request that comes from inside `_packages/`, so the loader reaches the real package under the same name. A store build installs every added package from `package.json`.
(`agent/tools.ts`, `agent/protocol.ts`). `agent/add-packages.ts` runs before the build (`runGeneration`) or edit (`dispatchEdit` in `execute.ts`): it installs each one
through `packages/packages.service.ts` `addPackage`, records the exact versions in `AppDoc.packages` as a normal versioned change, and tells the chat about any it could
not add (or that need native code). A package every app already has (`isBuiltIn`: expo-notifications, expo-haptics…) is skipped without a word, since the router
lists what a change needs, not what is missing. The build then continues without a package that failed.

**Installing** (`services/packages/`): `spec.ts` accepts only registry names and plain versions (no URL, git or file specs). `npm.ts` runs npm without a shell and with a
reduced environment; installs use `--ignore-scripts --legacy-peer-deps`, a timeout and a 40 MB cap, into `.device/_pkgs/<name>@<version>/` (`location.ts`; `PACKAGES_ROOT`
moves it), one copy for every project. `inspect.ts` marks a package native when it or anything it installed has `ios/`, `android/`, a podspec, `expo-module.config.json`
or `binding.gyp`. A pure-JS package must bundle with esbuild (`bundle.ts`) or it is rejected (Node-only code can't run in a preview). A package with no types gets
`@types/<name>`, or an empty `declare module` stub, because strict mode fails an untyped import.

**Keeping it.** Every rebuild regenerates `package.json` from the template, so `AppDoc.packages` is the record. `versions/store.ts` `commitSnapshot` calls
`pruneProject(files, usage, doc.packages)`, which puts an added package in `package.json` while a file imports it and drops it when none does (the doc keeps the version).

**Checking.** The policy gate and `checkFile` use `isAllowedImport(spec, packages)` (a package's subpaths are allowed too). The typecheck gate adds `paths` for each package
into the cache, `@types` second (`packages/location.ts` `typeLookup`), and its stub files. The coder prompts list the project's added packages.

**Previewing.** The package files come from `package.json` (`addedImports(files)`), so nothing extra is streamed.
- Web preview: `hooks/use-package-bundles.ts` fetches `GET /api/packages/bundle` per import and `app-runtime.tsx` adds them to the module map under `pkg:<spec>`
  (`preview-runtime/modules.ts` `requireModule`). The previous modules are kept while one loads, so no half-loaded crash reaches the self-repair.
  The hook returns the same `bundles` object until a result changes (a memoized `combine`): each new module map is resent to the frames, and the app reboots on it.
- Render and layout checks: `withPackageModules(ws)` puts the same bundles in the workspace before it goes to the sandbox, which can't read the cache.
- Phone: each bundle is added as `_packages/<spec>.js` (`withPackageFiles`, in `device.service.ts`), and the phone runtime's loader
  serves it for the bare import (a stored export's `metroConfigForDevice` has one fixed resolver for the same). React and the platform's packages resolve to the shared install, so there is one copy of React.
- A package with native code that no preview app has (`runtime: "store"`) runs as a stand-in in every preview: `getDevicePreview` answers `storeOnly: [names]`, and
  the QR dialog shows the QR with a note that those packages won't work there. One that Expo Go carries (`runtime: "expo-go"`) runs for real on the phone and needs no note. A store build (Publish) installs the real package from `package.json`.

Curated native packages (camera, video, maps) are different: they are in the template and pruned like the other `OPTIONAL_PACKAGES`, so they need no install.

## 16. Model usage metering

**What it does**: records what every AI call cost, so spend can be looked at per project, per run, per build step and per screen.

**How it works**: every model call that succeeds writes one row to `llm_usage`: input, output, cached and reasoning tokens, the cost the AI gateway reports (in INR, with its input and output parts), the agent's name, the model and the latency. The agents SDK drops the gateway's `cost` field, so the code reads the raw usage itself, from the reply for non-streaming calls and from the last stream chunk for streaming ones. Which run, project, step and screen a call belongs to is carried in an `AsyncLocalStorage` context (`withUsageContext`), so the adapters that make the calls never need those ids passed in, and parallel screens each keep their own. Recording is fire-and-forget and never throws, so metering can't slow or fail a build; a call that errors returns no usage and is not recorded. The table has no foreign keys, so history outlives a deleted project, and per-run views group by `run_id` because finished `agent_runs` rows are pruned after two days.

**Files involved**:

| File | Role |
|---|---|
| `lib/usage/context.ts` | `withUsageContext` / `currentUsageContext`: the implicit run, project, step and screen ids |
| `lib/usage/record.ts` | `usageRow`, `rawUsageOf`, `recordModelCall`: shape one call into a row and insert it |
| `db/sql/llm-usage.sql`, `db/schema.ts` | The `llm_usage` table (including `is_repair`) and its `(project_id, created_at)` and `run_id` indexes |
| `lib/agent/agents.ts`, `lib/verify/coder.ts` | The call sites that record usage |

---

## 16a. Agent traces (admin)

**What it does:** `/admin/traces` lists each project (a session) with its turns, tokens, cost and failed turns, and a table of model calls by agent and model. Opening a project shows its turns, the chosen turn as a tree with a timeline, and for the chosen step what it does, its numbers and exactly what it sent and received. Only emails in `ADMIN_EMAILS` can read it.

**Files:**
- Recording: `backend/src/services/tracing/` (`context.ts` turns and spans, `gate.ts` checks, `fetch.ts` model calls, `queue.ts`, `store.ts` writing and pruning, `parse.ts`, `mask.ts`).
- Where spans start: `agent/execute.ts` (runs and steps), `agent/agent.service.ts` (repair, canvas edit), `agent/generation.ts` (screens, foundation, flows, prebuild), `agent/design-pick.ts`, `agent/backend-conversion.ts`, `verify/run.ts` (attempts and repair rounds), `verify/pipeline.ts` (checks), `verify/gates/responsive.ts`, `verify/flows.ts` and `verify/visual-review.ts` (Chromium), `agent/history.ts` and `versions/store.ts` (database), `image-jobs/worker.ts` (photos).
- Reading: `tracing/read.ts`, `controllers/admin-traces.controller.ts`, `routes/admin-traces.routes.ts`, `shared/trace-types.ts`.
- UI: `frontend/app/admin/traces/`, `frontend/components/admin/traces/`, `frontend/hooks/use-traces.ts`.

A new model call needs `traceAgent(name, ...)` around it to be listed under its agent's name. Any other new step that takes time needs `traceSpan(kind, name, ...)`, and a line in `components/admin/traces/descriptions.ts` saying what it does.

## 16b. Credits

**What it does**: every new user gets 30 free credits, and building and editing spends them. One credit is about one rupee of what the user pays, and credits are bought in packs through Razorpay.

**How it works**:
- **Before a run:** the agent endpoint checks the balance against a minimum for the task (3 for a plan, chat message, edit or backend setup; 15 for a build after approval), plus the minimum of every run already going in the user's other projects. Short of that, it answers `402` and nothing runs.
- **After a run:** a successful run is charged the summed gateway cost of its non-repair model calls × `CREDIT_MARGIN` (default 4), rounded up. A chat edit is billed as if our fixed instructions were always read from the prompt cache, which only keeps them 5 minutes: `uncachedInstructionsInr` (`usage/record.ts`) works out what each call paid extra, the run adds it up (`addUncached`), and `chargeRun` leaves it out, so an edit after a break costs the same as one right after another. The ledger's `cost_inr` stays what it really cost us. Repair calls, which only fix our own failed drafts, and failed runs are free. So is failed work inside a run that finished: `generation.ts` waives each screen that didn't build (the whole run when none did), `verified-edit.ts` waives an edit that never passed the checks or changed nothing (a question back to the person is still billed), and `backend-conversion.ts` waives a conversion that didn't verify (`waiveRun` / `waiveScreen` in `usage/context.ts`). Why a change failed is in the server log: `runChange` prints each rejected attempt's diagnostics (`[verify <project>] screen <id> attempt N failed at <gate>`). The charge happens before the `done` event, and a `credits` event tells the browser what it cost. A run that has started always finishes, so the balance can end slightly below zero.
- **AI photos:** a photo the AI gateway renders costs the user a flat 1 credit (`CREDITS_PER_IMAGE`, `PHOTO_CREDITS` in `shared/credits.ts` for the UI); Cloudflare's free allowance costs nothing. What it cost us is recorded beside it on the ledger (`gatewayImageCostInr` in `imagekit/generate.ts` reads the gateway's `/models` price list, since an image reply carries no cost). Each finished job records whether it was paid and what it cost (`image_jobs.paid`, `cost_inr`). On every tick the image worker (`image-jobs/worker.ts`) asks `projectsReadyToCharge()` (`image-jobs/queue.ts`) for projects with paid, uncharged photos and no pending job, and `chargeProjectPhotos` (`credits.service.ts`) sets `charged_at` on those jobs and writes one `images` ledger row in the same transaction. A build's photos are one row, a failed photo is free, and a restart neither loses nor repeats a charge. `POST /api/imagekit/generate` (the editor's Generate) needs a positive balance and charges each image. The UI says so at plan approval, in the editor, and after a build: the `credits` event's `photosPending` counts photos still rendering where the gateway renders them.
- **Ledger:** each change (signup grant, run charge, photos) is a `credit_ledger` row. A partial unique index allows one charge per run, so a run can never bill twice. `users.credits` is the running balance.
- **In the browser:** the workspace refreshes the signed-in user when a run ends so the header balance is current, shows "Used N credits" under the chat (with "N repair attempts were free" when the run had repairs, counted by `freeRepairCount` and sent in the `credits` event, or "No credits were used" when all of it failed), and shows the `402` message with no Retry button. An `error` event that marks a failed run (`free: true`) adds "No credits were used." under the message; the "Lost the connection" message does not, because that run may still be going. Fixing an error reported by the phone is not a run and is never charged, so the old line is cleared and it says "No credits were used". The plan card says "Failed attempts are free."
- **Top-ups:** `POST /api/credits/orders` creates a Razorpay order for a pack (`CREDIT_PACKS`, `shared/credits.ts`) and stores it in `payment_orders`; the browser opens Razorpay Checkout and reports the result to `POST /api/credits/confirm` (signature checked), and Razorpay's `payment.captured` webhook (`POST /api/payments/webhook`, HMAC-checked on the raw body) covers a closed tab. Both call `settlePayment`, which adds a `topup` ledger row and the balance in one transaction; the unique `credit_ledger.payment_id` makes a payment credit once. The credits come from our stored order, never from the request. The packs are on the Credits page and behind the "Buy credits" button under the `402` message in the chat.
- **Credits page (`/credits`):** the balance, the packs and the history (the user's `credit_ledger` rows through `GET /api/credits/ledger`, newest first, with "Show older" paging). The signed-in nav links to it, and a balance pill in the home and workspace headers (`CreditsPill`) opens it.
- **Cost hint:** the plan card shows "Building costs about X–Y credits" next to "Approve & build". It is `estimateBuildCredits(screens)` in `shared/credits.ts`, a fixed part plus a per-screen part (2 + 2 per screen up to 4 + 6 per screen), fitted on 26 real builds and a 10-app eval on 2026-12-10, not a prediction from the user's own history. Recalibrate it if prompts or models change.

**Files involved**:

| File | Role |
|---|---|
| `backend/src/services/credits/credits.service.ts` | `creditShortfall`, `chargeRun`, `freeRepairCount`, `creditsForCost`, `chargeImages`, `hasCredits` |
| `backend/src/services/credits/ledger.ts`, `controllers/credits.controller.ts`, `routes/credits.routes.ts` | `listLedger` (keyset-paged history joined to project names) and `GET /api/credits/ledger` |
| `backend/src/services/payments/` (`razorpay.ts`, `payments.service.ts`), `controllers/payments.controller.ts`, `routes/payments.routes.ts` | Order creation, signature checks, idempotent crediting, and the webhook route |
| `frontend/components/credits/buy-credits-dialog.tsx`, `hooks/use-buy-credits.ts` | `CreditPackList` (the packs, shared by the dialog and the page), `BuyCreditsButton`, and the Checkout flow (script loaded on demand, then order, pay, confirm) |
| `shared/credits.ts`, `shared/api-types.ts` (`CreditLedgerPage`) | `estimateBuildCredits`, `CREDIT_PACKS` and the history types |
| `frontend/app/credits/page.tsx`, `components/credits/credits-view.tsx`, `credits-pill.tsx`, `hooks/use-credit-ledger.ts` | The Credits page (balance, top-up, history), the header balance pill, and the paged history query |
| `backend/src/services/agent/agent.service.ts`, `execute.ts` | The check before a run starts, and the charge before `done` |
| `frontend/app/terms`, `privacy`, `refund` (`page.tsx`), `components/home/legal-page.tsx`, `site-footer.tsx`, `lib/site.ts` | Terms, Privacy and Refund pages (static, shared frame), the footer (links grouped as Product, Guides, Company and Legal) that links them and the support address, and the one place that holds the support email, operator name and "last updated" date. The account menu's "Report a problem" is a `mailto:` to the same address |
| `backend/db/schema.ts`, `backend/drizzle/0011_signup_credits_30.sql` | `credit_ledger` and the 30-credit default |
| `frontend/components/auth/auth-provider.tsx` (`refreshUser`), `workspace/use-agent.ts`, `workspace/chat-panel.tsx` | The balance refresh, the credits-used line and the `402` handling |

---

## 16c. Integrations page

**What it does**: `/integrations` shows every third-party account a creator can link, in one place. GitHub, Expo and Supabase are live; Firebase, Google Play, App Store, Stripe and Razorpay are listed as "Coming soon". A connected card shows the linked account and the projects that use it (a GitHub repo, Expo builds, a Supabase database), each linking to its workspace, and can be disconnected. Connecting from a project's workspace still works as before.

**How it works:**
- `GET /api/integrations` (`integrations.service.ts`) reads the existing tables: `github_connections` + `project_github_links`, `expo_connections` + `builds`, the Supabase provider's own connection + `app_backends`. There is no new table.
- Connect buttons start the same flows the workspace uses, without a project and with `from=integrations`: GitHub and Supabase OAuth (`requireProjectOwnerIfNamed` lets `projectId` be absent), and the Expo token dialog. The OAuth state remembers the origin, and `connectReturnUrl` sends the person back to `/integrations` (or `/workspace/<id>` when a project started it, or `/` otherwise). The page reads the outcome from the query once and removes it from the address.
- A provider's `connect.hasConnection` tries an expired link before calling it connected, so one the provider no longer accepts shows as not connected here and in the workspace, where connecting again repairs it.
- Disconnect (`DELETE /api/integrations/:id`) forgets only the account link; repos, builds and databases already made stay.
- The signed-in header nav is Projects, Integrations and Credits, with the balance pill (§16b).
- **Firebase (push)** is set up per app, because google-services.json is tied to one app's package. The Firebase card lists the apps that send notifications (`pushApps`, found in the database by a `jsonb_path_exists` over the app document's `notify` rules) and whether each has its file; each links to `/workspace/<id>?integrations=push`.

**In the workspace:** an **Integrations** button in the header opens a side panel (`project-integrations.tsx`) with this app's backend, push notifications, GitHub repository and Expo account, each with its status. Backend, GitHub and Expo hand off to their existing dialogs (the panel closes first; the backend dialog opens through `BackendControl`'s `openRequest`). The push row expands in place to the Firebase steps. Because push is easy to miss, a "Set up push" note (`PushSetupNote`) opens the panel at push from two places while the app sends push without a fitting Firebase file: under the chat (dismissible, remembered per project in this browser) and on Publish's Mobile tab when Android is picked.

| File | Role |
|---|---|
| `backend/src/services/integrations/integrations.service.ts`, `controllers/integrations.controller.ts`, `routes/integrations.routes.ts` | `getIntegrations`, `disconnectIntegration` and the two routes |
| `backend/src/services/frontend-url.ts` (`connectReturnUrl`), `middleware/requireProjectOwner.ts` (`requireProjectOwnerIfNamed`) | Where a connect flow returns to, and the optional project check on the connect routes |
| `frontend/app/integrations/page.tsx`, `components/integrations/` (`catalog.ts`, `integrations-view.tsx`, `integration-card.tsx`, `integration-details.tsx`) | The page: the catalog (names, categories, what each unlocks, connect URLs), the grid with filter and search, and the details panel |
| `frontend/hooks/use-integrations.ts`, `use-my-projects.ts` | The integrations query and disconnect mutation; the user's projects (also used by the home gallery) |
| `frontend/components/workspace/project-integrations.tsx`, `push-setup.tsx` (`PushSetupNote`), `workspace-shell.tsx` (panel state, `?integrations=push`, the dismissal) | The workspace Integrations panel and the push prompts |
| `frontend/hooks/use-project-links.ts` | `useProjectGithubLink` and `useExpoStatus`, shared by the panel and the GitHub, Expo and Publish dialogs |
| `shared/api-types.ts` (`IntegrationsView`) | The response type |

---

# Part 2: Deep Dives (technical internals)

Part 1 above explains *what* each feature does and roughly how. This part is for
when you need the exact mechanics: state machines, concurrency, the real algorithm
inside a gate. These sections assume you've read the matching feature section above
(§2 for D1-D4, §3 for D5-D7, §5 for D8).

---

## D1. The agent run lifecycle (mutex, heartbeat, SSE resume)

**What problem this solves**: only one AI run should ever exist on a project at once,
a run that dies with its server must not leave the project locked forever, and a
client should be able to refresh mid-run and pick up exactly where the stream left
off. A run waits in `agent_runs` until the dispatcher has a free slot, then executes inside
one backend process, so a restart ends a run that had started (one still waiting is kept);
what is durable is the lock, the queue and the event log, not the execution.

```mermaid
sequenceDiagram
    participant C as Client
    participant API as agent route
    participant RS as run-store.ts
    participant DB as Postgres
    participant W as dispatcher → executeRun

    C->>API: POST agent {action}
    API->>RS: wait out a repair / canvas-edit run (≤60s), then openRun(projectId)
    RS->>DB: expire stale runs, then INSERT agentRuns
    alt unique constraint collision (code 23505)
        DB-->>RS: insert fails
        RS-->>API: null
        API-->>C: 409 "The agent is still working"
    else insert succeeds
        DB-->>RS: runId
        RS-->>API: runId
        API->>W: wake dispatcher; it claims the run when a slot is free
        loop every 15s
            W->>DB: heartbeatAt = now()  (holdRun)
        end
        W->>DB: buffered INSERT agent_events (seq++, every 120ms)
        C->>API: GET SSE stream
        API->>DB: read agent_events WHERE seq > cursor (woken by the flush in-process, else polled)
        API-->>C: data: {...event}
    end
```

- **The mutex is a real DB unique constraint**, not an in-memory lock: `openRun`
  tries an `INSERT` into `agentRuns` and catches Postgres error `23505` (unique
  violation) as "someone else already has an active run for this project" — it
  returns `null` rather than throwing, and the route turns that into a `409`.
- **Staleness, not a graceful shutdown hook, is what frees a dead run**: a
  `running` run with no heartbeat for 90s, or a `queued` run older than 15 minutes,
  is swept by `expireStaleRuns`/`expireIfStale` the next time *anyone* calls
  `openRun` — so a crashed worker's lock self-heals the next time a request comes in,
  with no cron job needed.
- **Events are a log, not a live stream, under the hood.** `createEventSink`
  buffers events in memory, merges consecutive deltas for the same message/screen
  (so a thousand one-character `text` deltas become far fewer DB rows), and flushes
  every 120ms (or immediately on `done`/`error`). Writes are serialized through a
  `chain: Promise<void>` so two flushes can never interleave and corrupt `seq`
  ordering.
- **Resuming a stream is "replay the log from your cursor," not "hope the socket
  stayed open."** A client that (re)connects sends its last-seen `seq`; the server
  reads `agent_events WHERE seq > cursor` in a loop. When the stream is served by the
  same process that executes the run (the normal case), each flush wakes its followers
  immediately through an in-memory `EventEmitter`; otherwise (a reconnect that lands on
  another server instance) they poll every 150ms while actively streaming, 500ms once idle. They also separately poll the `agent_runs` row itself every 3s to
  notice a run finishing without a trailing event. A brand-new joiner gets a
  synthetic `snapshot` event (the current folded state) instead of being forced to
  replay every delta from the beginning.
- **In-process state is deliberately almost nothing.** `registry.ts`'s `LiveRun` is
  just `{projectId, runId, emit}` — a place to push events, not a place that holds
  "what happened so far." The actual run snapshot is *derived* on demand from the
  persisted event log (`foldSnapshot`). This is what lets any server process serve a
  reconnecting client, though only the process that started the run can keep executing
  it. At startup the backend also fails any run still `queued` from before the restart
  (`failOrphanedQueuedRuns`), so a project doesn't keep rejoining it; finished runs are
  kept for two days.

  **When the server restarts or dies mid-run, nothing is resumed on its own.** A restart
  would otherwise spend AI credits on builds nobody is watching, all at once. Instead:
  on a clean shutdown (a deploy) the server ends its in-flight runs at once
  (`failHeldRuns`, called from the SIGTERM/SIGINT handler in `index.ts`) with a retryable
  error; after a hard crash a run is declared dead once its heartbeat is 90s old. Either
  way the project is left marked planning or building, with no run going. When its owner
  opens it, the page sends `rejoin` (join a run that is going, or report one that was cut
  off, but never start anything). An edit to a built app leaves the phase "ready", so the
  page also rejoins when the chat's last message is the user's, and the server reports such
  an unanswered message as cut off and shows "The agent stopped responding" with a Retry
  button. Retry sends `resume`, which starts a new run for that project only; a build
  keeps every screen that finished and does just the rest. Other projects stay as they
  are until their own owners retry.

---

## D2. The orchestrator's planning flow

```mermaid
flowchart TD
    A["User message +\nlast 40 messages of history"] --> B["historyToInput:\nbuild system prompt with\nattached assets, built screens,\nand the EXACT current plan JSON"]
    B --> C["Stream the planner model\n(prose + tool call, one reply)"]
    C --> D["Prose deltas go straight to the chat;\nthe tool call's arguments arrive on\na separate channel"]
    D --> E["UI sees screen names appear\nbefore the plan JSON is even complete\n(plan_progress from the partial JSON)"]
    C --> F["toolCallsToPlannerReply on completion"]
    F --> G{"Reply shape?"}
    G -- "edit, but user\nclearly asked for a\nNEW screen" --> H["Fuzzy word-match check\n(Damerau-Levenshtein, catches\ntypos like 'screeb')"]
    H --> I["Re-ask planner once with\na nudge forcing a full plan"]
    G -- "no tool call, but a plan\nwritten as JSON in the prose" --> P["planInProse: salvage it"]
    G -- "plan JSON is malformed" --> J["Ask a cheap 'planFixer' model\nto repair ONLY the JSON syntax\n(no re-planning)"]
    G -- "valid plan, edit,\nor approve_build" --> K["Done: save the message,\nshow the plan, or apply the edit"]
```

- The planner replies with prose *and* one of three tool calls: `propose_plan` (an
  `AppPlan`), `request_edit` (`targets` + `instruction`, a small change to built
  screens) or `approve_build` (the user said yes). There is no tag content to hide any
  more: every text delta is prose for the chat, and the plan arrives as the tool call's
  arguments, which `ToolCallStreamAccumulator` rebuilds from the raw stream chunks.
- A plan that arrives as JSON inside the prose (the model forgot to call the tool) is
  salvaged by `planInProse` and logged as a warning; a plan that fails validation goes to
  the plan fixer.
- An `edit` is only honoured when the app has built screens; otherwise it is dropped. An
  approval counts only if a plan exists. A revision that merely adds screens to a built app
  is built immediately (`onlyAddsScreens`, below) and anything else waits in
  `awaiting_approval`.
- The first plan renames the project to the plan's `appName` (a `project` event updates the
  header), and a reply that asks to use public APIs instead of planning saves
  `apiQuestion` and returns the project to `draft`, so the question is asked only once.
- The planner always sees the **current plan verbatim**, not a description of it —
  this matters because a later check (`onlyAddsScreens`) does an exact structural
  diff between the old and new plan to decide whether a revision needs
  re-approval; if the model reconstructed unchanged screens slightly differently,
  that diff would misfire.
- Streaming is resilient to flaky starts: `streamTextWithTools` retries up to 3 times, but
  **only if nothing has streamed yet** — once the first token arrives, a failure
  mid-stream is not retried (you'd get a duplicated partial reply). A
  `finish_reason: "length"` truncation gets a special retry with reasoning disabled
  and a higher token budget, rather than being treated as a normal failure.
- `onlyAddsScreens` is deliberately conservative: a plan revision can skip
  re-approval only if every existing screen's id/name/presentation and the whole
  design block are byte-identical, and the only `navigatesTo` change allowed on an
  existing screen is *gaining* a link to a brand-new screen — never losing or
  changing one. Anything else requires the user to approve again.

---

## D3. The orchestrator's generation flow (building the app)

```mermaid
flowchart TD
    A["Compute 3 hashes from the plan:\ndata hash, shell/nav hash,\ncomponents hash"] --> B["Per screen: compare stored\nspecHash to decide\nreuse vs. rebuild"]
    B --> C["Data model, theme package and\nShell (nav/layout) builds\nrun in PARALLEL; screens wait\nonly for data + shell"]
    C --> D["Shell's generated files are each\nindependently checked + auto-fixed\nin parallel (up to 2 fix attempts)"]
    D --> E["Manifest compiled deterministically\n(no AI) + platform files merged"]
    E --> F["Saved to DB immediately —\nnav shows in preview before\nany screen finishes"]
    F --> G["Worker pool pulls screens\nfrom a shared queue\n(default concurrency: 3)"]
    G --> H["First screen starts first\n(sets the visual reference\nfor consistency)"]
    H --> I["At its first verdict, the rest start\n(its draft as reference, plus what\nthe verifier rejected in it, if any)"]
    I --> J["Each screen: runChange()\n— same gateway as a chat edit"]
    J --> K{"Did it verify?"}
    K -- "Yes" --> L["Use the new code"]
    K -- "No, but an old\nREADY version exists" --> M["Silently keep the old\nscreen (never breaks\na working screen)"]
    K -- "No, and no\nprior good version" --> N["Mark screen as error"]
    L --> O["commitSnapshot once\nall screens settle"]
    M --> O
    O --> Q["User flows played (flow-check.ts):\nall pass -> the summary says so;\nfailures -> up to 2 fix rounds through\nthe edit path, then a plain message"]
    Q --> P["Design check, only with DESIGN_POLISH=on\n(design-polish.ts): screenshot the tab screens + first\nscreen, a reviewer flags problems,\none fix pass through the edit path"]
```

- **User flows after a build** (`agent/flow-check.ts`, run by `runGeneration` once every screen
  built, after `commitSnapshot`). `playFlows` plays the plan's `flows` on the committed app; when all
  pass, the build summary says the app was tried and works. Failed flows go to `repairFlows` after the
  summary: up to 2 rounds of `runVerifiedEdit` aimed at the screens each failed flow went through
  (`FlowResult.screens`, from the preview's route messages), with the failing step and what was on the
  screen, each followed by a replay of only the failed flows. A round that leaves every flow failing exactly as
  before ends the loop, as a second one would likely repeat it at the same cost. Then one message: what now works, or
  plainly what still doesn't. Repairs are never billed (`repair: true`) and get their own `waived`, so a
  fix that changes nothing doesn't waive the build. No browser means no check and no message.
  Only planned flows whose every testID is still in the code are played (`playableFlows`): controls are found by
  testID and a save is read from the stored data, never from a sentence on the screen (`verify/saved-data.ts`). After
  a flow with exactly one save, a screen that opens without an id must look different (texts, icons, colors) from
  before it, or it fails with "nobody can see it".
- **User flows after an edit** (`reportFlowRegressions` in `agent/flow-check.ts`, called at the end of
  `runVerifiedEdit` when the change touched `app/`, `components/` or `hooks/`, after the reply). Plays all
  playable flows on the edited app (and those of older plans, which read labels); only the failing ones are replayed on the app before the edit, and a flow that
  passed before and fails after is reported in chat, never auto-repaired (the person may have renamed or
  removed that part on purpose). `repairFlows` passes `flowCheck: false`, since it replays on its own.
- **Flows in the evals** (`scripts/eval-apps.ts` `scoreSaved`, `eval/score-app.ts` `withFlows`): every
  live or `--replay` run plays each app's flows on the saved result; a failing flow is a miss, and the
  pass rate goes to the report and `eval/history.jsonl`. `eval/feature-tester.ts` then tries the app's
  hand-written goals (paid; on a saved run with `--replay <dir> --features`).
- **Only the screen in front counts** (`verify/flows.ts`): the stack keeps earlier screens mounted underneath,
  so a flow marks them covered (`data-pv-covered`) and neither reads their text nor taps their buttons.
- **Design check after a first build** (`agent/design-polish.ts`, run by `runGeneration` once
  the summary is posted; it never fails or bills the build). Off unless `DESIGN_POLISH=on`:
  in the 2026-12-23 eval its fix pass made two of five apps worse. It screenshots the tab screens
  plus the first screen (at most 5) the way an iPhone draws them, with the preview's icon font
  and the app's fonts (`screenshotScreens(..., { fonts: true })`; the plain layout-gate
  screenshots have neither), and `reviewDesign` (`verify/visual-review.ts`, fast model, vision)
  returns at most three `FIX <screen id>: ...` lines for visible problems from a fixed list (no
  focal point, flat type, colour misuse, crowded spacing, generic structure, broken text).
  Those go to `runVerifiedEdit` as one instruction, so the fixes pass the same gates as any
  edit. Without a browser the step does nothing. The eval
  (`eval:apps`) saves screenshots of each built app in `<run>/shots` (fonts, icons and
  image-CDN photos load, so they look as on a phone), and
  `--replay <run> --shots <dir>` renders a saved run with the current kit for free;
  `scripts/kit-gallery.ts` renders every kit component under three themes at 320 and 430pt
  (`--exemplars` renders the example screens instead).
- **Example screens** (`agent/exemplars/`): about ten hand-made screens, one per layout and
  one per dashboard focal pattern. `exemplarFor` picks the closest one for each new screen
  and `verifiedNewScreenPrompt` includes it as the quality bar to match (craft, not content).
  `exemplars.test.ts` runs each through the typecheck, policy and render gates.

- The foundation is parallel calls: `buildData` (a quick schema call — collections,
  fields, one example record each, settings, user, motion level — then a seeds call for
  the full seed records) and `buildThemes` (the theme package), running alongside the
  shell; each is skipped (no model call) if its hash didn't change since the last build.
  Screens only need the schema and motion level (they read colors through theme tokens),
  so they start as soon as schema and shell are ready, on a provisional theme package (no
  hash, so a build that dies early regenerates the themes). When the themes or the seeds
  land mid-build the preview updates. The render gate runs screens against the seed data,
  so each screen's verdict waits for the seeds; a collection still on its single example
  record (a build that stopped early) gets its seeds on the next build.
- The AI never writes an image URL itself (`lib/agent/prompts.ts`'s data rules: an
  `"image"` field is always `""` in the model's seed JSON). When a collection has an
  image field, the AI also sets that collection's `category` to its closest match from
  `IMAGE_LIBRARY_CATEGORIES` (`shared/image-library/categories.ts`: `avatars`, `beauty`,
  `books`, `clothing`, `coffee`, `electronics`, `fitness`, `food`, `home`, `jewelry`,
  `shoes`, `vehicles`), or omits it if nothing fits. Right after the foundation step produces
  that data, `lib/agent/seed-images.ts`'s `fillSeedImages()` fills every blank
  `"image"` field. It queries the curated ImageKit library first
  (`lib/image-library/match.ts`, querying `image_library` via Postgres full-text
  search + tags, with per-run de-duplication for variety). When the collection has a
  `category`, the query is **hard-filtered** to it — without that, a single shared
  word (e.g. "leather") could match an unrelated category's image (a watch instead of
  a shoe) purely on text overlap; with no `category` to filter on, it instead falls
  back to requiring 2+ overlapping tokens as a weaker safety net against that same
  single-word-fluke problem. If still no match meets the rank threshold, it records
  the query in `image_library_misses` (`lib/image-library/misses.ts`, upserting and
  bumping `hit_count`) and leaves the field blank: the kit's `MediaCard` and `Hero` fall back
  to a themed gradient tile, which looks better than a random unrelated photo (there is
  deliberately no stock-photo fallback). The seeds call now writes a description in each image field
  (`"flat white, ceramic cup on a wooden table"`) instead of `""`; a described field that misses the library is
  not left blank but queued: it gets its final ImageKit URL at once and a job in `image_jobs` generates the photo
  in the background (portraits are never generated). It only
  ever fills blanks, so a photo an earlier build or a manual edit already set survives
  later rebuilds (the data model is cache-keyed by hash, same as everything else in
  this step). Screens bind `<Image>` straight to that field (`lib/agent/prompts.ts`'s
  TECH_RULES) rather than ever hardcoding a URL literal.
- The screen worker pool has no explicit lock: it's `queue.shift()` inside plain
  async functions, which is race-free because JavaScript's event loop never
  preempts synchronous code — the `.shift()` call itself can't be interrupted
  mid-way by another worker.
- `generation-guard.ts`'s rule is the key reliability property of the whole
  generation step: **a failed regeneration can never make a screen worse than it
  was.** If screen X was `ready` before this run and the new attempt fails
  verification, the orchestrator just keeps the old code. Only a screen that never
  had a working version becomes `error`.
- Progress saves from multiple concurrent screen workers are serialized through a
  `saveChain: Promise<void>` — the exact same "promise chain as a queue" pattern
  used for the SSE event sink in D1.

---

## D4. Three ways code gets changed — one gateway, three entry points

A screen's code can change via a chat message, a canvas tap, or an automatic crash
repair. Only one of the three calls the AI.

```mermaid
flowchart LR
    subgraph Chat-driven edit
        A1["Chat message"] --> A2["runVerifiedEdit()"]
        A2 --> A3["AI model call\n(manifest-aware prompt)"]
    end
    subgraph Canvas tap-to-edit
        B1["Tap an element"] --> B2["applyCanvasEdit()\n(runs synchronously in\nthe HTTP request —\nno background job at all)"]
        B2 --> B3["codemod.ts\nNO AI call"]
    end
    subgraph Crash repair
        C1["Runtime error reported"] --> C2["repairFile()"]
        C2 --> C3["AI model call\n(crash message folded\ninto the instruction)"]
    end
    A3 --> D["runChange()\n(lib/verify/run.ts)"]
    C3 --> D
    B3 --> E["verifyChange() directly\n(skips runChange's\nrepair loop — codemods\ndon't get retried by the AI)"]
    D --> F["verify gates (D5)"]
    E --> F
    F --> G["commitSnapshot"]
```

- **Canvas edits bypass the agent run, not the lock.** `applyCanvasEdits` isn't dispatched
  through `executeRun`: it runs synchronously inside the HTTP request handler, because
  there's no AI call to wait on, just an AST rewrite plus the (fast) verify gates. It still
  takes a short-lived project lock (an `agent_runs` row of kind `canvas-edit`, as a crash
  repair takes one of kind `repair`) so it can't overlap an agent run, and the whole batch
  is all-or-nothing: edits that can't be placed are reported and skipped, but if the
  combined change fails verification nothing is saved (`422`). The screen then goes back to
  Edit Mode with every edit still there, to undo the last one and press Done again.
- **Crash repair reuses the exact same `runChange` state machine (D6) as a chat
  edit** — the crash message is simply folded into the instruction text sent to the
  model ("X crashed with: ..."), and `repair-cap.ts` (an in-memory
  `project:version:path → expiry` map, 30 min TTL) guarantees at most one repair
  attempt is ever claimed per exact file version, independent of whatever the
  client does.
- **`describeElement`** (used by canvas-driven *chat* messages, e.g. "make this
  blue" while an element is selected) turns a tapped element into one sentence of
  prompt text identifying the screen, source line, and visible text, so the model's
  "it"/"this" pronouns resolve correctly.

---

## D5. Inside the verify pipeline: how each gate actually works

```mermaid
flowchart TD
    A["ChangeSet proposed"] --> Lock["Global lock (promise chain) —\nall verify calls queue up\nand run ONE AT A TIME,\neven though screen generation\nitself is concurrent"]
    Lock --> P1["Parse gate\n(Sucrase, syntax only)"]
    P1 -->|fail| X["Return first failing\ndiagnostic — gates run in\nfixed order, short-circuit\non first failure"]
    P1 -->|pass| P2["Policy gate\n(rule checks)"]
    P2 -->|fail| X
    P2 -->|pass| P3["Typecheck gate\n(real warm tsc LanguageService)"]
    P3 -->|fail| X
    P3 -->|pass| P4["Render gate\n(shared jsdom window,\nreal preview bundle)"]
    P4 -->|fail| X
    P4 -->|pass| Y["All gates passed"]
```

**No global lock, a bounded width per gate.** The render gate's jsdom `Window` and the
typecheck gate's warm `ts.LanguageService` can't take two checks at once, so each lives in
a worker that runs one check at a time, and each gate keeps up to `VERIFY_CONCURRENCY`
(default 2, `gates/concurrency.ts`) such workers: type-check threads chosen by project
(so a project's warm service is reused), render processes chosen by shortest line, and
responsive checks limited by `createLimiter` (`services/limiter.ts`). `verifyChange`
itself takes no lock, so different changes overlap across gates; a build's checks (`inBackground()`) are let through at most `2 × VERIFY_CONCURRENCY` at a time, so an edit's check never queues behind a whole build. `scripts/verify-load.ts`
measures the effect without model calls.

### Parse gate (`lib/verify/gates/parse.ts`)
Uses **Sucrase**, not Babel or the TypeScript compiler — fast, syntax-only
transform with `transforms: ["typescript", "jsx"]`. A parse failure is just Sucrase
throwing; the error text is regex-scraped for `(line:col)` to build a `Diagnostic`.
Only checks files that actually changed (or all files, for a fresh build).

### Policy gate (`lib/verify/gates/policy.ts`)
A fixed rule list, in order:
1. **Import resolution** — every import must be a platform module, a `@/`/relative
   path to a real project file, or on an explicit allowlist of npm packages.
2. **Every `app/*` file needs a default export.**
3. **Forbidden APIs** — `fetch(` is allowed only inside `hooks/` (public APIs are called from
   a hook of the app, so screens stay on the data-layer boundary); `XMLHttpRequest`/
   `WebSocket` and `eval(`/`new Function(` are blocked everywhere (checked with comments
   stripped first). So is a count written before `pluralize` of the same value
   (`pluralize_count`): `pluralize` already includes the number, and an app showed "4 4 recipes".
   A new screen must also have the testIDs the plan's flows use on it (`missing_control`, `gates/flow-controls.ts`); controls drawn in a loop may share a template testID (``testID={`cell-${i}`}``).
   In an app with sign-in, `normalizePlan` names one screen everyone sees as the account screen (`PlanScreen.account`: the planner's choice, else the last main one). It is told to have "Sign out" and "Delete account" and is sent back without them (`missing_account_action`, `gates/account-actions.ts`); an edit that brings sign-in to an app is held to the same, on any screen. Publishing warns when an app has no sign-out, and still refuses a store submission without "Delete account".
4. **Reanimated dependency arrays** — `useAnimatedStyle`, `useDerivedValue`,
   `useAnimatedProps` and `useAnimatedReaction` must end with a dependency array
   (`reanimated_deps`). On device the worklets Babel plugin finds the shared values a
   callback reads; the Sucrase-compiled preview can't, so without the array the
   animation freezes after its first frame. Animating layout props (width, height,
   margins…) inside `useAnimatedStyle` is a *warning* (`animated_layout_prop`).
5. **Secrets** (`gates/secrets.ts`, `secret_in_code`, always an error) — live-credential
   shapes (Stripe secret keys, AWS key IDs, private keys, Anthropic/OpenAI keys, GitHub and
   Slack tokens, Supabase service-role JWTs) and `process.env` reads of credential-named
   variables (`SECRET`, `TOKEN`, `API_KEY`…, even `EXPO_PUBLIC_` ones), because app code ships
   in a public bundle. Scans comments too, and the message never repeats the value.
6. **Hardcoded colors** — more than 2 hex/rgba literals (excluding pure black/white)
   is an *error* (`literal_color`) when the change adds them, so the app keeps following
   the theme (dark mode, the theme switcher). A file that already had them keeps its
   count: an edit that doesn't add more only gets a warning, so unrelated edits to
   older screens aren't blocked.
7. **Data-layer boundary** (`data-boundary.ts`, `data_layer_boundary`) — in an app that has
   a hook layer, files under `app/` and `components/` may not import a store a hook wraps,
   `@/data/seed.json`, `@/lib/api`, `axios` or React Query (the root layout, which mounts the
   `QueryClientProvider`, is exempt). Only an *added* violation blocks a file.
8. **Loading state** (`loading-state.ts`, `missing_loading_state`) — a screen that
   destructures a data hook's `items`/`item` must also read that hook's `isLoading`, so only
   the area the records fill shows a skeleton while a connected app's first call is in flight.
   One hook feeding one `ListScreen` is fixed without the model (`withListLoading`), and a further
   hook in a file that already shows a loading state is only a warning.
   `useAuth` is not a data hook; a hook result kept whole (`tasks.isLoading`) is not judged.
   **Dead controls** (`dead-control.ts`, `dead_control`) — a `Toggle`, `SegmentedTabs`, `Chip` or field whose
   `useState` value is read by nothing but the control that sets it (°C/°F that converts nothing). State that is
   saved, passed on or read anywhere else is not judged. `reminders.ts` likewise rejects a switch labelled as a
   reminder, alert or notification in an app that schedules none. When the settings hold an alert switch and the app
   reads live data, a build holds the screen the app opens on to scheduling it (`alert_not_scheduled`), and the
   settings screen may keep its switch while that screen isn't built yet.
   **Whose record** (`record-identity.ts`) — `identity_by_name`: a record's field compared with `user.name` to decide
   what is "mine" (use `ownerId`); `record_id_case`: `.id.toUpperCase()` and the like, which break an invite code once
   the app has a backend. Only an *added* one blocks a file.
9. **Screen layout** (`layout.ts`, `layout_*`) — a TypeScript-AST check that a screen follows the
   kit's anatomy (fixed `header`, one scrolling body, fixed `footer`, floating `fab`/`dock`),
   which type checking and the jsdom render gate (no layout) can't see. Rules:
   `layout_list` (a hand-written vertical FlatList/SectionList: use `ListScreen`),
   `layout_scroll` (a vertical ScrollView inside a `Screen`/`ListScreen`: nested scrolls),
   `layout_map` (`items.map(...)` drawing a hook's whole collection as JSX in a screen: use
   `ListScreen`; a `.slice(...)` preview, an `HScroll` carousel, rows to choose from in a form (they have `selected` or `checked`) or a non-JSX map is fine),
   `layout_absolute` (an object with `position: "absolute"` and `bottom` in an `app/` file:
   use `fab`/`dock`/`footer`; a `LinearGradient`'s own style is exempt, since a photo scrim
   anchored to the bottom edge is what the rules prescribe), `layout_root` (a screen whose
   returned root isn't `Screen`/`ListScreen`, a component imported from `@/components/`, or
   a component of the same file whose own root is one of these, followed through any depth),
   `layout_footer` (a `StickyCTA` that isn't a footer), `layout_padded` (`padded={false}` on a
   scrolling `Screen` or any `ListScreen`: `Hero rounded={false}` and `HScroll` bleed to the
   edges themselves through the kit's screen-margin context, so every section keeps one
   margin), `layout_backdrop` (a `…Backdrop`/`…Background`/`…Glow` component laid out as a block of the
   page, where it takes up room and stops at the margins: pass it as the screen's `backdrop`), `layout_hard_glow` (a circle cut out of a gradient in such a component, which has
   a hard edge; also checked on a new build's shared components) and `layout_keyboard`
   (`KeyboardAvoidingView`/`SafeAreaView` in a screen, except inside a `Modal`). The
   responsive rules keep a screen working from 320 to 430pt wide: `layout_fixed_width`
   (a numeric `width`/`minWidth` over 300 in a style object), `layout_dimensions`
   (`Dimensions.get` in a screen: use `useLayout()`), `layout_inset_literal`
   (`paddingTop`/`top`/`bottom`... set to 54, 47, 44 or 34 in a screen),
   `layout_font_literal` (a numeric `fontSize`: use a `Text` variant),
   `layout_empty_gradient` (a self-closing `LinearGradient` alone in its box or set straight
   into a `Screen`/`Stack`/`Row`/`Section`/`Card`: a colored block that reads as a failed image;
   a progress fill with a `width` or a rule 16pt or thinner is let through) and
   `layout_scrim_top` (a `LinearGradient` styled with both `top` and `height` as
   percentages, which paints only a band: pin it with `bottom: 0`). Like the
   other policy rules only an *added* violation blocks a file, and the message names the fix
   so the repair loop can act on it. `eval/score-app.ts` runs the same check over built
   screens (a violation is an eval miss) and counts screens on `ListScreen`.
10. **Responsive layout** (`gates/responsive.ts`, `responsive-measure.ts`, `responsive_*`) — the
   same screens opened in Chromium at 360 and 375pt and at 393pt with large text (one page per check, switched between
   phones by the `device` host message, `Phone.switchDevice`), reporting
   `responsive_overflow` (not for what the kit's `backdrop` draws, which runs off the edge on purpose), `responsive_clipped` (neither looks at a pager's off-screen `aria-hidden` pages, such as the other top tabs, or at a map's pins, which wait unseen in its corner because no map loads here), `responsive_under_bar`, `responsive_overlap` (text mostly hidden behind a box that scrolls with it, found by hit-testing the text) `responsive_broken_word` (a word split across two lines; measured with slightly widened letters because the page has no network and lays text out in a narrower system font) `responsive_tab_bar` (a tab of the app's own bar that is off screen, under 44pt, covered or inside the bottom inset; reported once, not per screen) and `responsive_under_fab` (a control narrower than 60% of the screen, such as a row's check or Settle button, at least 40% under the kit's floating button, found through its `testID="kit-fab"`; the fix is an `IconButton` in the header or the control on the row's left) with the phone size and
   the measured amount, so the repair loop can say "on a 360pt-wide phone 'Brown Butter Squash
   Pasta' runs 22pt past the edge". Only a problem the edit added blocks (the base workspace is
   audited too, cached by a hash of the layout files). Shares the in-memory backend with the
   jsdom render gate through `render-host.ts`. See architecture.md for the sandbox, the budget and
   when it steps aside.
11. **User flows** (`lib/verify/flows.ts`, run after each build by `agent/flow-check.ts`) — plays a plan's
   `flows` (`AppPlan.flows`, steps `open` / `press` / `enter` / `expect`) in the same Chromium page
   as the responsive gate (`openPhone`, sharing its `phoneSlot` limit), each flow from a fresh copy of the app and its seed data. Controls
   are found by testID, results in the app's stored data. The evals' hand-written checks use label steps instead
   (`tap` / `type` / `see` / `notSee`, `LabelStep`), as they are written against an app that exists. A failed step is reported with what was on the
   screen (its texts and labels), for a repair. `scripts/run-flows.ts` plays flows on a saved eval app.
   The planner writes 2-4 flows in `propose_plan` (`flows`). `normalizePlan` (`agent/protocol.ts`) keeps a flow only if every step is one valid action
   on a planned screen (rewritten to its normalized id) and it expects a result after an action, at most 4 flows of 10 steps.
   Every screen prompt lists all flows (`verifiedNewScreenPrompt`, `flowsBlock`), so the buttons and
   fields carry the exact labels. Flows are not part of `screenBuildHash`, so editing them rebuilds nothing.
   An `Alert.alert` or action sheet is held open as the phone's `dialog` (`openPhone`; the gates never answer
   it, as before): a `tap` naming one of its buttons answers it, any other tap closes it first (Cancel, or
   its only button), and `see` / the failure outline include its text.

### Typecheck gate (`lib/verify/gates/typecheck.ts`)
Runs in a worker thread (`typecheck-worker.ts`, logic in `typecheck-core.ts`), so a
cold check (over a second) never freezes other users' requests; a worker that dies
fails its pending checks with `tsc_crash` and is replaced on the next one.
A genuinely **warm, reused** `ts.LanguageService` (not recreated per call) — up to
8 are kept in an LRU cache (`createServiceCache`), dropped after 3 minutes idle, checked
every minute so memory comes back when a project goes quiet. One per project: the
backend conversion uses the project's own key. Project files are mapped
into a virtual file system with version numbers that only bump when content actually
changes, so an unchanged file never invalidates the compiler's cached work; the real
`vendor/type-bundle` package types are read and parsed once and shared by every
project's service through one `DocumentRegistry` (they never change at runtime), while
each project's own files go to a registry of that service's own, since every project
uses the same virtual paths. Diagnostics are filtered: syntax errors always block; semantic
errors only block if they're in a curated list (missing name/export, type
mismatches, property-doesn't-exist, an unknown name in an object literal (a handler for an
event that doesn't exist), possibly-null, invalid JSX component) —
everything else downgrades to a non-blocking warning.
A check reports errors in the files the change touched and in the files that import them
(`importersOf` in `shared/app-project/project.ts`), so deleting a helper or renaming its export fails
the change instead of leaving an untouched screen that can't find it.

### Render gate (`lib/verify/gates/render.ts`)
The deepest gate. One shared jsdom `Window` (created once, reused for every check)
loads the **actual** `public/preview/runtime.js` — the exact same bundle the real
browser preview runs, not a mock. A few browser APIs jsdom lacks are shimmed
(`ResizeObserver`, `matchMedia`, `reportError`). The gate "speaks" the same
`postMessage` bridge protocol the real browser host does, with one deliberate
workaround: jsdom's synthetic `postMessage` doesn't set `MessageEvent.source`, which
the bundle's own bridge checks before accepting a message — so host→frame messages
are dispatched manually as `new MessageEvent("message", {data, source: window})` to
satisfy that check. An in-memory backend seeded from the project's sample data answers
the app's data calls. A connected screen's `@/lib/api` requests (the `"http"` RPC) are run
through the **real op dispatcher** on `app-backend/memory.ts`, an in-memory provider that
follows the server data routes' rules (foreign keys and delete rules, unique sets, derived
values, nulls-last ordering, keyset cursors), so a screen that filters, pages or expands a
relation sees what it will see against a database. Access rules are dropped there (seed
rows have no owner), since the gate checks that screens render and run, not who may do
what; anything outside that (theme and UI calls) is a safe no-op.

Per screen, the gate: mounts the screen, waits until it stops changing (`settle`: 40ms with
the same element count and text length, at most `MOUNT_WAIT_MS` 1.5 s; the markup itself is
not compared, because an animation rewrites inline styles every frame and used to make every
mount of an animated screen wait the full 1.5 s), then checks for (a)
any error reported over the bridge, (b) a "blank screen" heuristic (no text, no
input/image at all), (c) console errors matching React's infinite-render-loop
messages. It also tries a real record id and a deliberately missing id (tests the
not-found path), then clicks up to 12 buttons one at a time via real synthesized
`MouseEvent`s, stopping at the first one that throws. Only screens that changed, or
that import something that changed, are mounted — not the whole app on every edit.

---

## D6. The repair state machine

```mermaid
flowchart TD
    A["Attempt 1: send prompt,\nget ChangeSet"] --> B{"Verify gates (D5)"}
    B -- "Pass" --> C["state: committed — done"]
    B -- "Fail, attempts used < 4" --> D["Append repairPrompt(diagnostics)\nas the next message:\n'Send only what fixes these problems;\nyour change is kept as a draft'"]
    D --> A
    B -- "Fail, 4 attempts used\n(1 initial + 3 repairs)" --> E["state: needs_user,\nreason: exhausted —\n'app is unchanged'"]
```

- Up to **4 total model calls**: 1 initial attempt + `MAX_REPAIRS = 3` repair
  rounds. Every attempt — pass or fail — is recorded with timing (`modelMs`,
  `gatesMs`) and emitted to the UI as an `attempt` event, which is what powers the
  attempt log you can see per screen.
- The repair prompt tells the model nothing was applied (the app is unchanged) and that
  its previous change is **kept as a draft and the reply is applied on top of it**: send
  only what fixes the problems, preferably as small `edit_file` SEARCH/REPLACE hunks
  against each file as it last wrote it (it may have gained an import line since), with
  `write_file` only when most of a file changes. Files it doesn't mention stay as written,
  and a `patch_manifest` call replaces the previous one. This is what makes a repair
  round take seconds rather than a whole-file rewrite.
- Diagnostics text fed into the repair prompt is capped at 12 lines
  (`[gate] file:line:col message`, warnings excluded, with a "…and N more" tail) so
  a screen with many small issues doesn't blow the prompt budget.
- If the model replies with only a clarifying `ask_question` call and no code at all, the
  loop exits immediately as `needs_user`/`"question"` — no gate run happens, because
  there's nothing to verify yet.
- `runChange` itself never touches the database — it only returns a verified
  in-memory `Workspace`. The caller (orchestrator) is responsible for converting
  that into the DB's `AppDoc` shape and calling `commitSnapshot`. This keeps
  `lib/verify/**` entirely free of DB access, as documented in the architecture doc.

---

## D7. The fast router — skipping the planner for small edits

```mermaid
flowchart TD
    A["Chat message arrives"] --> B{"Does the project already\nhave ready screens + a manifest?"}
    B -- "No" --> C["Skip the router entirely —\ngo straight to the full planner"]
    B -- "Yes" --> D["One cheap, fast LLM call\n(maxTokens: 800,\none `classify` tool call)"]
    D --> E{"Classified as..."}
    E -- "question" --> F["Answer directly from\nproject structure —\nno file changes at all"]
    E -- "theme" --> T["runThemeEdit(): apply the\nrouter's color/radius change\nto the theme package —\nno screen rebuilt, no approval"]
    E -- "design_system" --> S["runVerifiedEdit() with kit/style.ts\nas its only target: the app-wide\nlook (control shapes, type scale)\nis one file, every screen follows.\nlookReview: screenshots of the screens\n(verify/visual-review.ts) go to the model,\none fix round if it sees a miss"]
    E -- "tab_bar" --> TB["runVerifiedEdit() with\ncomponents/AppTabBar.tsx as its only\ntarget, also with lookReview\n(a side-menu app goes to the planner)"]
    E -- "edit" --> G["Route straight to\nrunVerifiedEdit() with the\nnamed target screens —\nskips the full planner"]
    E -- "add_screen / structure" --> H["Always falls through to\nthe full planner\n(router never attempts\nthese itself)"]
    E -- "integration" --> I["Explain the capability gap —\nno ChangeSet produced"]
    E -- "unsupported" --> J["Ask a clarifying question"]
```

This is a real (cheap, fast-model) LLM call, not a keyword matcher — but it's
deliberately conservative: the prompt instructs it that when confidence is low, it
should default to `"structure"` (slow but correct — falls through to the full
planner) rather than guess `"edit"` and risk mis-scoping a change. `add_screen` and
`structure` are *always* handed to the full planner regardless of what the router
decides, by design — the router's "win" cases are `question`, `edit` and `theme`.

An answer to a question an earlier edit stopped on skips it too: the edit's `{ instruction,
targets }` were saved as `pendingEdit` on that message, so the reply resumes the same edit
(`pendingEditOf`, `resumedInstruction`) instead of being classified as a new request. A
message sent from "Edit with AI" on a screen, or with a selected element, skips the
router call entirely: it is an edit of that screen by construction, so it goes straight to
`runVerifiedEdit` (with `escalate`, so a request that needs a new screen still reaches the
planner).

`theme` covers look-only requests ("make the primary color deep teal", "pill-shaped
buttons"): the router returns the changed colors (hex) and/or corner style in the same
call, and `lib/agent/theme-edit.ts` applies them with `applyThemeChange`
(`shared/app-runtime/theme.ts`: colors to the active theme, re-deriving dependent tokens
such as `onPrimary`; the corner style to every theme), regenerates `theme/themes.json` /
`app.json`, and commits one version. The package keeps its hash, so the next build doesn't
treat it as a design change. Before this route existed such a request went through the
planner and rebuilt every screen.

Picking another theme in the switcher only changes `themes.activeId` on the stored doc (no version).
`workspaceFromDoc` puts that choice into the app's `theme/themes.json` whenever the files are read, so the phone
preview, exports and published apps open with it. A theme the person picked *inside* the running app is saved on that device and wins over it.

---

## D8. The codemod engine — how tap-to-edit becomes a code change with no AI

```mermaid
flowchart TD
    A["Client sends: eid = 'app/home.tsx:42:Text',\nnew text or style"] --> B["parseEid: regex split into\n{file, line: 42, tag: 'Text'}"]
    B --> C["Parse the REAL file with the\nTypeScript compiler API\n(full AST, TSX mode)"]
    C --> D["Find every JSX element whose\nopening tag starts on line 42"]
    D --> E{"More than one\ncandidate, ambiguous?"}
    E -- "Yes" --> F["Refuse — return an error\nrather than guess"]
    E -- "No" --> G{"Text edit or style edit?"}
    G -- "Text" --> H["Find the single text child\nor matching string attribute,\npreserve surrounding whitespace\n(keeps line numbers stable)"]
    G -- "Style" --> I["Only ~30 allow-listed RN style\nkeys; numeric props stripped of\n'px', theme-aware colors resolved\nvia useTheme()"]
    H --> J["Build a list of exact\ntext Spans (start/end/replacement)"]
    I --> J
    J --> K["Apply spans in REVERSE order\nso earlier edits don't shift\nlater offsets"]
    K --> L["Still runs through the\nverify gates (D5) —\njust with no AI round-trip"]
```

- The `eid` format (`file:line:tag`) is produced client-side, not here —
  `preview-runtime/modules.ts`'s dev JSX factory stamps every rendered element with
  its source file/line/tag the moment it's created, so the id is always traceable
  back to real source.
- Ambiguity is handled by refusing, never guessing — if more than one JSX element on
  that exact line matches, the edit fails cleanly instead of silently editing the
  wrong one.
- A theme-aware color edit (`"theme:accent:#ff6600"`) will actually insert a
  `const theme = useTheme();` line into the component if one doesn't already exist
  and `useTheme` is importable — the codemod can add a small amount of new code,
  not just rewrite existing values.
- A non-object `style={styles.foo}` reference is wrapped into a style *array*
  (`[styles.foo, { ...overrides }]`) rather than parsed, since React Native accepts
  arrays of styles — this avoids needing to understand an external `StyleSheet`
  definition at all.

---

# Part 3: Concepts & a full worked example

Part 1 covers *what* each feature does; Part 2 covers *how the mechanisms work*.
This part answers two more basic questions — "what even is a manifest/kit, and why
does it exist" — and then walks one app through its *entire* life, start to finish,
showing the real data at every step.

---

## C1. What is "the manifest," and why does it exist?

**In one sentence**: the manifest is a strict, validated JSON description of your
app's *structure* — its screens, how they're organized into tabs, and what data it
stores — kept completely separate from the actual code, so the navigation and data
types can be generated by a dumb, deterministic compiler instead of by the AI.

```mermaid
flowchart LR
    A["User intent\n('a recipe app with\na list and a detail page')"] --> B["AppManifest\n(strict JSON, validated)"]
    B --> C["compileManifest()\n— pure function, no AI,\nsame input always gives\nthe same output"]
    C --> D["app/_layout.tsx\napp/(tabs)/_layout.tsx\nlib/nav.ts\ndata/types.ts"]
    B -.->|"AI never writes\nthese files directly"| D
    B --> E["AI writes screen BODIES,\nreferencing lib/nav.ts\nand data/types.ts\nthat the compiler made"]
```

**Why this exists, not just "the AI writes whatever files it wants":** navigation
and routing are the kind of thing where *one wrong file* breaks the entire app —
not just one screen. Earlier versions of this product let the AI hand-write
navigation code, and it would occasionally produce a subtly broken tab bar or a
dangling route that crashed the whole preview. The fix wasn't "write a better
prompt" — it was to stop letting the AI touch that code at all. The manifest is the
*only* thing the AI (or a user edit) is allowed to change about structure; a
completely separate, non-AI compilation step turns that structure into real files,
the same way every time.

**What's actually in one** (simplified from the real Zod schema in
`shared/manifest/schema.ts`):

```json
{
  "schemaVersion": 2,
  "app": { "name": "Recipe Box", "slug": "recipe-box" },
  "screens": {
    "home": { "title": "Recipes", "presentation": "tab", "icon": "restaurant-outline", "collection": "recipes" },
    "profile": { "title": "Profile", "presentation": "tab", "icon": "person-outline" },
    "recipe-detail": {
      "title": "Recipe",
      "presentation": "stack",
      "params": { "id": "string" },
      "collection": "recipes"
    }
  },
  "navigation": { "tabs": ["home", "profile"], "initial": "home" },
  "collections": {
    "recipes": {
      "label": "Recipes",
      "fields": {
        "title": { "type": "string", "label": "Title" },
        "minutes": { "type": "number", "label": "Cook time (min)" },
        "photo": { "type": "image", "label": "Photo" }
      },
      "seed": [{ "id": "recipes-1", "title": "Weeknight Pasta", "minutes": 20, "photo": "https://example.com/pasta.jpg" }]
    }
  }
}
```

A few deliberate design choices worth calling out:
- Every object is `.strict()` — an unknown field is a validation error, not silently ignored.
- `presentation: "stack"` screens (like `recipe-detail`) are correctly **not** listed in `navigation.tabs` — they're pushed onto the stack from another screen, not a tab destination.
- Navigation can nest (version 2): `"within": ["home"]` on a stack screen pushes it inside the Home tab's own stack, so the tab bar stays under it (with several tabs listed, it opens in the stack of whichever tab it was opened from: an array group like `app/(tabs)/(home,saved)/<id>.tsx`, and each such tab gets a stack layout anchored on itself); `"group": "auth"` puts it in a route group with its own stack; `"drawer": true` in `navigation` shows the main destinations in a side drawer instead of a tab bar. URLs don't change: every screen stays `/<id>`.
- The bottom tab bar is the phone's native one unless the app has `components/AppTabBar.tsx`, the one part of navigation the AI may draw (`shared/manifest/tab-bar.ts`). The file is the switch: `applyChangeSet` recompiles the tabs layout when it is written or deleted, and the layout then uses expo-router's `Tabs` with that component, handing it each tab with a ready-made `button` (its press handler and accessibility props), so a restyle can't lose a route. The bar lies over the screens and is measured; its height becomes the bottom safe area they see, which the kit already pads for, and it hides while the Android keyboard is open. `navigation.tabBarOn: "android" | "ios"` keeps the native bar on the other platform. A rebuild with a new design keeps the file (`isShellFile` in `agent/generation.ts`). It is written by edits only: a first build always starts on the native bar.
- Changing tabs is animated by the compiled layout, never by a screen: the app's own bar uses expo-router's `shift` (a short slide and cross-fade), iOS's native bar cross-fades by itself, and on Android, where the native bar has no transition, each tab is wrapped in `TabEntrance` (a 200 ms fade and rise). The wrapper follows the navigator's focus events, because native tabs don't render a kept screen again when the tab changes. "Reduce motion" on the phone turns the first and last off.
- `validateManifest()` checks *cross-references* too, not just shapes: every tab screen must actually be in `navigation.tabs` and vice versa, every `icon` must exist in the app's known icon set, every `collection` reference must point at a real collection. These come back as the same `Diagnostic` shape the verify gates use (gate name `"manifest"`), so a broken manifest is caught the same way a broken screen is.
- `shared/manifest/migrate.ts`'s `fromLegacy` is what turns a looser, prose-friendly `AppPlan` (see E3 below) into this strict shape — the plan is what the AI reasons in; the manifest is what the compiler trusts.

---

## C2. What is `@/kit`, and why does it exist?

**In one sentence**: `@/kit` is a small, fixed set of pre-built, pre-themed UI
components (`Screen`, `Button`, `Card`, `Text`, `ListItem`, ...) that the AI is
steered to build every screen out of, instead of writing raw React Native/Expo
primitives from scratch every time.

```mermaid
flowchart TD
    A["Without a kit:\nAI writes raw &lt;View style={{...}}&gt;\nfor every button, every card,\nevery list row — every time"] --> B["Lots of surface area\nfor small styling mistakes\nand inconsistent spacing/colors"]
    C["With @/kit:\nAI writes &lt;Button label=... /&gt;\nand &lt;Card&gt;...&lt;/Card&gt;"] --> D["Kit components read all\nstyling from useTheme()\ninternally — AI can't\nhardcode a bad color"]
    D --> E["Every app automatically\nlooks visually consistent,\nand the policy gate can\nreject new raw hardcoded\ncolors"]
```

**Why this exists**: a component library isn't just about saving the AI typing
effort — it's a second narrowing mechanism, like the manifest, but for *visual*
code instead of *structural* code. If the AI could write arbitrary `<View
style={{backgroundColor: "#ff00aa"}}>` anywhere, every screen could end up visually
inconsistent, and the AI would occasionally pick colors or spacing that clash with
the app's actual theme. By giving it a closed vocabulary where every component
*already* pulls its colors and spacing from the active theme internally, visual
consistency becomes the default, not something the AI has to get right from
scratch on every single screen.

**The real component list** (from `lib/app-project/kit.ts`): `Screen`, `Stack`,
`Row`, `Text` (with a `variant`: largeTitle/title/heading/body/callout/caption/label), `Card`
(`variant`: elevated/outlined/tinted),
`Button` (`variant`: primary/secondary/ghost/danger), `IconButton`, `ListItem`,
`Stat`, `ProgressBar`, `TextField`, `Toggle`, `EmptyState`, `Badge`, `Icon`,
`Section`, `Divider`, plus `ListScreen` and `SearchField` (below). Every one of them reads from `useTheme()` — *none* of them
accepts a raw color prop as their primary styling mechanism. `Button` and a tappable
`Card` spring on press and `ProgressBar` springs to its value, through the motion kit.

The kit is split across four platform files, all re-exported from `@/kit` and synced
into every project by `platform-kits.ts`: `kit.ts` (the primitives above),
`kit-media.ts` (the image-led pieces that make a screen feel premium: `Hero`,
`MediaCard`, `Chip`, `HScroll`, `Avatar`, `AvatarStack`, `Rating`, `PriceTag`, `StickyCTA`),
`kit-signature.ts` (`kit/signature.tsx`: the focal patterns a home screen is built around, so
apps stop sharing one dashboard: `ProgressRing`, `TrendHero`, `WeekStrip`, `SegmentBar`,
`Bento`, plus `Wordmark` for the app's name on sign-in and welcome screens; the planner picks
one per app as its `signature`) and
`kit-tokens.ts` (`useTokens()`: the type scale, layered `boxShadow` strings and
gradients derived from the active theme). A screen is four regions, and the kit owns the arithmetic for all of them (safe areas, the tab bar, the keyboard): `Screen` takes a `header` (the fixed top: back button, title, search, chips, which never scrolls), a `footer` (the fixed bottom bar: a `StickyCTA`, a submit `Button`, a composer; it rises with the keyboard), a `fab` for the one floating action (it pads the content so nothing hides under it) and a `dock`. `scroll={false}` with `padded={false}` is a full-bleed body (a `ParallaxScroll`, a map). A list of records is a `ListScreen` instead: the same frame, but the body *is* the FlatList (or SectionList with `sections`), so it is the only thing that scrolls and fills the height under the header; it also owns the empty state (centred), skeleton rows while `loading`, `numColumns` grids, `inverted` chats, pull to refresh and `ListHeaderComponent` for content that should scroll away (a hero; the kit spaces it off the first row). `SearchField` is the shared search box. Both share one frame helper in `kit.ts` (`useFrame`), and a `StickyCTA` inside a `footer` drops its own bar chrome through `FooterContext`. Beyond that, it also takes a `dock` prop for a persistent bar several main screens share (a mini audio player): `Screen` docks it just above the tab bar with the screen margin on both sides and reserves room under the content, so the generic position is owned by the kit and the coder never picks a `bottom` number (CRAFT_RULES says to write such a bar once as a shared component); `Hero` takes `onBack` (a back button on a white circle, visible on any photo); `MediaCard` takes `overlay` (a price chip on the photo) and shows a tinted tile when it has no image. Tokens live in the kit rather than `@/theme`
so an app built before they existed picks them up with the normal kit resync.

**Responsive by construction.** `useLayout()` (in `kit-tokens.ts`, exported from `@/kit`)
returns the window's `width`/`height`, a `size` (`compact` under 360pt, `regular` to 413,
`large` from 414), `contentWidth` (capped at 480 minus the screen margins) and
`columns(minTile)` and `margin` (the screen margin for this phone: 16 on `compact`, 20 on
`regular`, 24 on `large`; points are already the same physical size on every phone, so only the
margin, not the spacing scale or font sizes, grows with the screen). `Screen` and `ListScreen` centre their content at a 480pt maximum, so a
tablet shows phone width; `ListScreen numColumns="auto"` fits tiles of `minTileWidth`;
`MediaCard width="70%"` is a share of `contentWidth`; `Hero` defaults to 0.72 of the width
(220-340) and its title shrinks to fit; `StatHero` sizes the day dots and the number from
the card width and divides out the system font scale. Kit `Text` caps font growth
(titles 1.3, body 1.6).

**Fonts.** The planner always picks a `design.fontPairing` from the curated set in
`shared/app-project/fonts.ts` (`inter`, `jakarta`, `manrope`, `grotesk` = Space Grotesk,
`rounded` = Nunito, and heading + Inter body pairings `editorial` = Fraunces, `luxe` =
Playfair Display, `athletic` = Oswald). Each pairing carries a `bestFor` list of app
categories, and the planner prompt matches the app's category against it (or the fonts a
design document names, when one of them is installed). The plan card in the chat
(`PlanFont` in `chat-panel.tsx`) shows the chosen pairing drawn in its own faces, served from
`/preview/fonts`, and its name comes from `fontPairingName`. The coder is told never to write a
`fontFamily`, because only the pairing's faces are installed and any other name falls back to the
system font. `platformFiles` writes it as the per-project `fonts/index.ts`
(`fontsSource`), which `require`s only the chosen `@expo-google-fonts/*` faces and names
a family per weight; the kit's type scale reads it, and `Screen` holds its content back
until `expo-font` has loaded them. `pruneProject` drops the unchosen font packages from
the exported `package.json`. A project without the file (built earlier) gets a system-font
version from `platformKitUpdates`. In the preview, `build-preview.mjs` copies the faces to
`public/preview/fonts/` and the frame declares an `@font-face` for each (`previewFontCss`).
A package-list change needs `npm run device:deps` again for the phone preview.

**Its sibling, `@/motion`** (`lib/app-project/motion.ts`), does the same for
animation: `Reveal` / `Stagger` (entrances, staggered list rows), `PressableScale`,
`AnimatedNumber` (count-ups), `Skeleton`, `ParallaxScroll` (stretchy hero header with a
fading title bar), `SwipeRow` (swipe-to-reveal actions), `Sheet` (draggable bottom
sheet in a real `Modal`: covers the tab bar, closes on the Android back button), `SegmentedTabs` (sliding selection pill) and `useMotion()` for raw Reanimated
code. All of them read the app's motion level from `motion/level.ts` (picked by the
foundation step: `subtle`, `expressive` or `bold`) and respect reduce-motion, so the
same screen code feels calm in a finance app and playful in a kids' app.

**`@/animation`** (`lib/app-project/animation.ts`) adds curated Lottie illustrations: `<Animation name="rain" />` for a weather app's current conditions, a flame for a streak, a trophy for a goal reached, or `art={<Animation .../>}` on an `EmptyState`. The model picks from a closed list of names (`shared/animation/catalog.ts`): the planner writes `Animation: <name>` into a screen's key elements, the coder is given the same names with a line on when to use each, and an invented name fails the typecheck. It is an optional module: `prune.ts` removes it and its Lottie packages from an app that never imports it, so those apps ship no extra native code, and a project that starts using it gets the packages added on its next save (which is a native change, so a published app needs a new store build, not just an update). Adding an animation means one catalog entry plus `npm run upload:animations`.

**`@/notifications`** (`lib/app-project/notifications.ts`) makes "remind me every day at 8" work. A collection's `reminder` rule in the manifest says which fields hold the schedule (a time of day, several times, weekdays, or a date with minutes before), and the compiled root layout (`shared/manifest/reminders.ts`) keeps the phone's notifications equal to the records: editing or deleting a record changes or cancels its notification, and tapping one opens the record. Screens only edit the fields, with `Toggle` and `TimeField` from `@/kit`. An app-wide daily reminder calls `useReminders` in the screen with its switch, and timers use `scheduleNotice`. Permission is asked for when someone first sets a reminder. In the browser preview a bell in the toolbar under the phone lists what is scheduled, with "Show now", or says the app isn't allowed yet. Notifying one person about what another did (push) is not supported yet. An alert about live data ("when KP goes above 5") is scheduled from the forecast by the screen the app opens on, so every launch refreshes it: one alert where each spell begins, over the whole forecast fetched and not only the hours shown; Android may deliver any of these up to an hour late.

**What AI-generated screen code actually looks like**, using only this vocabulary
(the real "Recipes" list screen for the example app used throughout this doc):

```tsx
import * as React from "react"
import { Screen, Section, ListItem, EmptyState } from "@/kit"
import { useRecipesStore } from "@/stores/useRecipesStore"
import { go } from "@/lib/nav"

export default function Home() {
  const recipes = useRecipesStore((s) => s.recipes)

  return (
    <Screen>
      <Section title="Recipes">
        {recipes.length === 0 ? (
          <EmptyState title="No recipes yet" message="Add your first recipe to get started." />
        ) : (
          recipes.map((r) => (
            <ListItem
              key={r.id}
              title={r.title}
              subtitle={`${r.minutes} min`}
              onPress={() => go("recipe-detail", { id: r.id })}
            />
          ))
        )}
      </Section>
    </Screen>
  )
}
```

Notice there is not a single hardcoded color, font size, or spacing value anywhere
in this file — every visual decision is delegated to the kit components and the
active theme. This is also *why* the policy gate (§D5) can meaningfully reject
"too many hardcoded hex colors": in a correctly kit-built screen, there should be
close to zero.

---

## E. A full worked example: empty workspace to a real app

This section threads one example app — "Recipe Box" — through every mechanism
described above, showing the **real shape of the data** at each step. Read this
after Parts 1-2; it's the "show me, don't just tell me" version.

```mermaid
flowchart TD
    E0["Empty workspace"] --> E1["User prompt"]
    E1 --> E2["Planner produces an AppPlan"]
    E2 --> E3["User approves the plan"]
    E3 --> E4["Plan converted to a strict AppManifest"]
    E4 --> E5["compileManifest(): nav.ts,\ndata/types.ts, layouts generated"]
    E5 --> E6["Each screen generated as a\nChangeSet, verified, committed"]
    E6 --> E7["App is live — v1 snapshot"]
    E7 --> E8["Small chat edit:\n'make the add button red'"]
    E8 --> E9["Big chat edit:\n'add a favorites screen'"]
    E9 --> E10["Tap-to-edit on canvas:\nchange a color directly"]
    E10 --> E11["v5 snapshot — current state"]
```

### E1. User prompt

```
Build a recipe app. People should be able to browse recipes with a cook
time, open one to see details, and see a simple profile tab.
```
This becomes the first `messages` row for a brand-new `projects` row (§1). No AI
has run yet.

### E2. Planner produces an `AppPlan`

The planner streams its reply and makes one `propose_plan` tool call (D2); the call's arguments are parsed into:

```json
{
  "appName": "Recipe Box",
  "summary": "A simple app for saving and browsing home-cooked recipes.",
  "targetUsers": "Home cooks who want a lightweight recipe list without ads or accounts.",
  "coreFeatures": ["Browse recipes", "View recipe details", "See your profile"],
  "design": {
    "style": "Warm, minimal, kitchen-friendly",
    "primaryColor": "#D97706", "accentColor": "#16A34A",
    "backgroundColor": "#FFFBF5", "surfaceColor": "#FFFFFF", "textColor": "#1F1B16",
    "cornerRadius": "soft", "typography": "Rounded, friendly sans-serif",
    "signature": "Tall rounded recipe photo cards with a floating time chip",
    "imagery": "Warm overhead food photography, full-bleed with a soft scrim",
    "elevation": "soft"
  },
  "navigation": "Two-tab bottom navigation (Recipes, Profile); tapping a recipe pushes a detail screen.",
  "screens": [
    { "id": "home", "name": "Recipes", "purpose": "Browse all saved recipes", "keyElements": ["Recipe list", "Add button"], "navigatesTo": ["recipe-detail"], "presentation": "tab", "layout": "hero-feed" },
    { "id": "profile", "name": "Profile", "purpose": "Show the signed-in user", "keyElements": ["Avatar", "Name", "Sign out"], "navigatesTo": [], "presentation": "tab", "layout": "profile" },
    { "id": "recipe-detail", "name": "Recipe Detail", "purpose": "Show one recipe's full info", "keyElements": ["Title", "Cook time", "Photo"], "navigatesTo": [], "presentation": "stack", "layout": "detail", "within": ["home"] }
  ]
}
```
This is shown to the user in the chat panel as the plan to approve — note this is
still a loose, prose-friendly shape (free-text `design.style`, `navigation`), not
the strict manifest yet.

A later step of a flow lists what the steps before it chose in `"carries"` (`["service", "startsAt"]`
on a confirm screen): `syncManifest` makes them the screen's params instead of a record's `id`, and
`routeContracts` tells both screens to pass and show them, so a chosen service isn't lost on the way.

The plan also decides where screens sit: `"within": ["home"]` opens Recipe Detail inside the
Recipes tab (the tab bar stays under it; `normalizePlan` adds any other tab that opens it
straight from its own screen, so opening it there never jumps tabs), `"group": "auth"` keeps the way in in a stack of
its own, `"top": "bookings"` makes a stack screen a top tab beside the Bookings tab's own screen
(Upcoming | Past; the tab's own view takes its label from `"topLabel"`, at most 4 others per tab),
and `"drawer": true` turns the tabs into a side drawer's items. `normalizePlan`
(`agent/protocol.ts`) drops a placement the manifest wouldn't accept, and `syncManifest`
copies them into the manifest on every build, so they are the plan's to change (the edit
coder is told to leave them). Moving a screen doesn't rebuild it (`screenBuildHash` leaves
the placement out); turning tabs into a drawer rebuilds the main screens, which then leave
their big title to the drawer's header. A screen that becomes a top tab, and the tab it sits
beside, are rebuilt the same way: the top-tabs layout names the section above the strip
(or the drawer's header does), so they leave out their own big title; a new top label only
recompiles the layout. The drawer's header and item labels take the app's font only
once `useFontsReady` says it has loaded: Android keeps a title's first measured width, so a
title drawn first in the system font was cut off when the wider font arrived.

`design.signature`, `design.imagery`, `design.elevation` and each screen's `layout`
archetype (vocabulary in `shared/agent/design.ts`) are the app's art direction. They are
optional, so plans saved before they existed still load. `artDirectionLines()` renders
them into the foundation, shell and new-screen prompts, so every screen is written
against the same direction instead of only the theme tokens.

The archetype also fixes the screen's structure: `LAYOUT_RECIPES` (same file, typed so every
archetype has one) gives the coder the exact skeleton, which container and what goes in the
fixed top, the scrolling body, the fixed bottom and the floating region, and
`verifiedNewScreenPrompt` injects it next to the description. There are thirteen archetypes: the
original eight plus `chat`, `grid`, `sectioned-list`, `search` and `full-bleed`. The planner
writes each screen's `keyElements` in those terms ("Fixed top: title, search, chips"), and what
the person says about where something sits or whether it scrolls overrides the default. A
design document that describes a custom bottom navigation or reserved bottom padding is
overridden in `designDocBlock`: the tab bar and the content padding belong to the platform
(a person can still ask for a bar of their own afterwards, see `tab-bar.ts` above).

**design.md.** Look and feel can also come from a document. `shared/agent/default-design.ts`
holds `DEFAULT_DESIGN_MD` (layout, type, imagery, rhythm, surfaces, color, motion) and
`designDocBlock(doc)`, which renders either the default or, when the creator uploaded one,
their `projects.design_doc` text as the only authority on look and feel. Rules that keep an
app correct (touch targets, states, kit usage) stay in `CRAFT_RULES`, so a custom document
replaces the default safely. The block rides in the per-call prompts, not the cached
instructions: `shellPrompt`, `verifiedNewScreenPrompt` and `verifiedEditPrompt`
always include it; the planner (`history-to-input.ts`) and the theme/data `foundationPrompt`
include it only for a custom document, so the plan's `design` is derived from it. The doc is
set at project creation (`designDoc` file on `POST /api/projects`, the prompt box's Design
button) or later via `PUT /api/projects/:id/design` (workspace header → project menu →
Project settings → `components/workspace/design-dialog.tsx`). The theme, shell and screen
hashes are plan-based, so changing the document applies to what is built or edited next
rather than rebuilding existing screens. Migration: `db/sql/project-design-doc.sql`.

**Design presets.** `shared/agent/design-presets/` holds ten ready-made design.md files, one
per file (`cinema-noir.ts`, `aurora-frost.ts`, `violet-orbit.ts`, `cobalt-ledger.ts`,
`volt-track.ts`, `skyline-mist.ts`, `sandstone-atelier.ts`,
`terracotta-table.ts`, `ink-and-paper.ts`, `sunrise-coral.ts`), exported through
`DESIGN_PRESETS` / `getDesignPreset(id)` in `index.ts`. Each is a `DesignPreset` (`id`, `name`,
`mode`, a one-line `bestFor` for matching a preset to a prompt, and the full `md`). They are
React Native documents: the YAML tokens and every rule are intact, the component snippets are
`View`/`Text`/`Pressable` with `BlurView`, `LinearGradient` and `boxShadow`, and icons are
Ionicons (outline default, filled active). A preset's `md` is meant to be stored in
`projects.design_doc` like an uploaded file, so nothing downstream changes. At project creation,
`createProject` (unless a design.md was uploaded) starts `pickDesignPreset` in the background from
`services/agent/design-pick.ts`: the `designPicker` agent (fast model, `DESIGN_PICKER_INSTRUCTIONS`
listing each preset's `bestFor`) answers with one `pick_design` call, and a failure or unknown id
falls back to the default design. The creator can also choose one: the prompt box's Design button opens a popover with `components/design/preset-list.tsx` (swatches, name, `bestFor`), an upload option and "Let Tendril pick"; a chosen preset is sent as the `designDoc` file, so the backend skips its own pick. The workspace design dialog shows the same list and saves a choice through `PUT /api/projects/:id/design`. `hooks/use-design-presets.ts` loads the presets with a dynamic import, which keeps their ~340KB of markdown out of the home page bundle; nothing in `frontend/` may import `@app/shared/agent/design-presets` statically. Each file is 30-38KB,
under `MAX_DESIGN_DOC_BYTES`, and is checked by `shared/agent/__tests__/design-presets.test.ts`.
Their fonts (Outfit, Space Grotesk, Raleway, Recursive and others) are not in
`shared/app-project/fonts.ts`, so the app falls back to its curated pairing until those are added.

### E3-E4. Approval, then conversion to a strict `AppManifest`

Once approved, `fromLegacy` (`shared/manifest/migrate.ts`) turns the plan above into
the exact `AppManifest` JSON shown in C1 — same three screens, but now
`navigation.tabs: ["home", "profile"]` is an explicit, validated array, each screen
has a concrete `icon` from the real icon vocabulary, and a `collections.recipes`
entry has appeared with concrete fields (`title`, `minutes`, `photo`) inferred from
the plan's `keyElements`.

### E5. `compileManifest()` generates the structural files

No AI call. Deterministic output (abbreviated, see D5/C1 for the full files):
`lib/nav.ts` gets a `ScreenParams` type with `"recipe-detail": { id: string }`, and `go()`
takes those params as optional (a record screen opened without an id creates a record or shows the first,
as the screens are told by `routeContracts`). Only a screen about a record gets the `id` param; a modal or
target screen about none (sign-in, checkout) takes no params, so `go("sign-in")` type-checks;
`data/types.ts` gets a `Recipe` type with `id`, `title`, `minutes`, `photo`,
`createdAt`; `app/(tabs)/_layout.tsx` gets a two-tab bar for `home`/`profile`.
These are saved to the DB immediately — the preview's nav already works before a
single screen has been generated.

### E6. Each screen is generated as a `ChangeSet`

For the `home` screen, the coder model (through `runChange`, D6) replies with:

```json
{
  "intent": "Build the Recipes list screen",
  "manifestPatch": [],
  "files": [
    { "path": "app/(tabs)/home.tsx", "op": "write", "content": "import * as React from \"react\"\nimport { Screen, Section, ListItem, EmptyState } from \"@/kit\"\n...(full file, shown in C2 above)..." }
  ]
}
```
This goes through all four gates (D5): parses fine, only touches an allowed `app/*`
file with allowed imports, type-checks against the real `Recipe` type from
`data/types.ts`, and mounts cleanly in the render gate with the seeded "Weeknight
Pasta" record. All three screens succeed, and the whole thing is committed as
**version 1**.

### E7. The app is live

`projects.preview_screens` now holds a full `AppDoc` (§6) with `screens: [...]`,
`manifest: {...}`, `data: {...}`. This is what the Canvas/Preview render (§5) and
what the Code tab (§6) browses.

### E8. Small edit: "make the add button red"

The fast router (D7) classifies this as `edit` with `targets: ["home"]` — no
re-planning. `runVerifiedEdit` sends a targeted edit instruction, and the model
replies with a **patch**, not a full rewrite:

```json
{
  "intent": "Make the Add Recipe button red",
  "manifestPatch": [],
  "files": [
    { "path": "app/(tabs)/home.tsx", "op": "edit", "hunks": [
        { "search": "<Button label=\"Add Recipe\" onPress={openAdd} />",
          "replace": "<Button label=\"Add Recipe\" onPress={openAdd} variant=\"danger\" />" }
    ]}
  ]
}
```
Verified, committed as **version 2**. Notice it used the kit's `variant="danger"`
prop rather than a hardcoded color — exactly the behavior C2 described.

### E9. Big edit: "add a favorites screen"

The router sees this needs a new screen and falls through to the full planner
(D7). The planner revises the `AppPlan`, adding a `favorites` entry; because this
*only adds* a screen without touching existing ones, `onlyAddsScreens` (D2) lets it
proceed without a second approval. The manifest patch looks like:

```json
{
  "intent": "Add a Favorites screen",
  "manifestPatch": [
    { "op": "add", "path": "/screens/favorites", "value": { "title": "Favorites", "presentation": "tab", "icon": "heart-outline", "collection": "recipes" } },
    { "op": "replace", "path": "/navigation/tabs", "value": ["home", "favorites", "profile"] }
  ],
  "files": [
    { "path": "app/(tabs)/favorites.tsx", "op": "write", "content": "/* new screen, built with @/kit, same shape as home.tsx */" }
  ]
}
```
The manifest patch alone is enough to trigger `compileManifest` to regenerate
`lib/nav.ts`, `data/types.ts`, and the tab layout with three tabs instead of two —
the AI never touches those files; it only added the `favorites` entry and wrote the
new screen's body. Committed as **version 3**.

### E10. Tap-to-edit: changing a color directly on the canvas

The user taps the "Add Recipe" button on the Canvas and drags a color swatch. The
client sends (D8):

```json
{ "eid": "app/(tabs)/home.tsx:14:Button", "style": { "backgroundColor": "theme:accent:#16A34A" } }
```

No AI call. `applyElementEdit` finds the `<Button>` on line 14, resolves
`"theme:accent:#16A34A"` to `theme.colors.accent` (inserting a `const theme =
useTheme()` if the file didn't already have one), and rewrites the file. The
result is handed **directly** to `verifyChange` as a one-element `ChangeSet` —
skipping `runChange`'s repair loop entirely, since there's no AI reply to retry:

```json
{
  "intent": "Inline edit",
  "manifestPatch": [],
  "files": [
    { "path": "app/(tabs)/home.tsx", "op": "write", "content": "/* entire file, with the one style prop changed */" }
  ]
}
```
Verified (all four gates still run) and committed as **version 4**.

### E11. Where things stand

Four committed versions, a live manifest with 4 screens (`home`, `favorites`,
`profile`, `recipe-detail`) and one data collection (`recipes`), and a complete
version history the user can diff or restore from (§6) — all without the AI ever
having hand-written a single navigation file.

---

## Quick reference: "how does X work?"

Use this table to jump straight to the section that answers a specific question.

| Question | Section |
|---|---|
| How does a prompt turn into an app? | §1 + §2 |
| How does the AI avoid generating broken code? | §3, D5 |
| Why can't the AI break navigation? | §4 |
| How does tap-to-edit work without an AI call? | §5, D8 (`lib/verify/codemod.ts`) |
| How do I see what changed between versions? | §6 |
| How does the QR-to-phone preview work? | §7 |
| How does a generated app talk to a database? | §8 |
| How does only-one-run-per-project actually work? | D1 |
| How does the AI decide plan vs. small edit vs. full replan? | D2, D7 |
| Are screens generated one at a time or in parallel? | D3 |
| What's the exact difference between a chat edit, a tap edit, and a crash repair? | D4 |
| Why is there a single lock around all verification? | D5 |
| How many times will the AI retry a failed change? | D6 |
| How does the AI avoid re-planning for tiny edits? | D7 |
| What is the manifest, really, and why can't the AI just write nav code? | C1 |
| What is `@/kit` and why does the AI have to use it? | C2 |
| Can I see real JSON for a plan / manifest / ChangeSet, start to finish? | Part E |
| How does login work? | §12 |
| What are the different AI agents, and what can each one do? | §2a |
| Where do the pictures in a generated app come from? | §15 |
| Where can I see what each AI call cost? | §16 |
| What happens when I connect or disconnect a backend? | §8 |
| How do exports and publishing work? | §9, §10, §11 |
