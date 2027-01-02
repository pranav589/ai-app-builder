# API Reference

All REST endpoints hosted by the Express 5 backend under `/api/**` (at `http://localhost:4000` locally). The URL paths and contracts are identical to the original routes, ensuring client compatibility while preparing for future mobile clients. Keep this doc in sync with the code — see the "Keeping docs in sync" section in [`CLAUDE.md`](../CLAUDE.md).

An interactive version of this doc was also published as a Claude Artifact.

## Cross-cutting conventions

- **Base URL**: `http://localhost:4000` (or `process.env.NEXT_PUBLIC_API_URL` on the frontend).
- **Auth**: Authenticated routes require user session via `anything_session` cookie or `Authorization: Bearer <token>` (supported for future mobile clients). Handled by `backend/src/middleware/requireUser.ts` (`401 {"error":"Unauthorized"}` when the token is missing or doesn't resolve to a user). `optionalUser` is used where a signed-out caller is fine (GitHub/provider OAuth callbacks, `GET /api/github/status`, `GET /api/expo/status`). `requireProjectOwner` (`middleware/requireProjectOwner.ts`) answers `404 {"error":"Project not found."}` when `:projectId` (or `?projectId=`) isn't the caller's. The cookie holds an opaque session token (see `user_sessions` in `docs/architecture.md`), and `POST /api/auth/sign-out` revokes it immediately. Returns `503` if the database is unreachable.
- **CSRF guard** (`middleware/origin.ts`): `requireTrustedOrigin` rejects a request whose `Origin` header isn't an allowed frontend origin (in production exactly `http://localhost:3000`, `http://127.0.0.1:3000` and `FRONTEND_URL`, compared as whole origins, never by prefix or suffix; outside production any origin) with `400 {"error":"Bad request"}`; a request with no `Origin` passes. `requireTrustedOriginJson` also requires `Content-Type: application/json`. Both are on every mutating route that browsers call, so a cross-site form POST can't act as the user.
- **CORS**: `cors()` with credentials, using the same origin allowlist. The one exception is `/api/app-runtime/**`, mounted first with its own wildcard CORS and no cookies, because built apps (APK, Expo, web, ZIP/GitHub exports) call it from anywhere.
- **Body limits**: JSON and urlencoded bodies up to 15 MB. The publish webhooks get the raw body (`express.raw`) so their HMAC can be verified.
- **Error shape** (`middleware/errorHandler.ts`): JSON error responses are `{"error": string}`, optionally with extra fields (`fieldErrors`, `extraFiles`, `reconnect`). An error that carries a machine-readable `code` is sent as `{"error": code, "message": string}`. An unexpected failure is always `500 {"error":"Internal Server Error"}` with the real message only in the server log, and a down database is `503`.
- **Status codes by convention**: `400` malformed input or a failed origin/content-type guard, `401` signed out, `404` not found *or* not yours (the two are never distinguished), `409` the project is busy or a precondition isn't met, `413` upload too large, `422` the request was understood but nothing could be applied (canvas edits), `503` a dependency is unavailable.
- **Layered Architecture**: Express Router (`backend/src/routes/*`) -> Controller (`backend/src/controllers/*`) -> Domain Services (`backend/src/services/*`) -> Database (`backend/db/*`). Controllers never touch the DB directly.

---

## Projects

### `GET /api/projects/:projectId/workspace`
Assembles everything the workspace needs in one call, for SSR loading and hydration: the project (with its stored app already unpacked into screens, theme package, data model and files), its uploaded assets with signed URLs, the app's backend, and the chat history. The app's kit files are the current ones, as the next save will store them, so the canvas offers what they can do.

- **Auth**: required (401 if signed out, 404 if not found/unauthorized)
- **Request**: none

**Response 200**
```json
{
  "project": {
    "id": "proj-1700000000000-a1b2c3",
    "name": "Recipe Tracker",
    "prompt": "Build a recipe tracker app",
    "phase": "ready",
    "platform": "mobile",
    "createdAt": "2026-11-10T12:00:00.000Z",
    "assets": [{ "id": "a1", "name": "logo.png", "type": "image/png", "size": 20480, "url": "https://signed.example/logo.png?sig=..." }],
    "screens": [{ "id": "home", "name": "Home", "state": "ready", "path": "app/(tabs)/home.tsx", "code": "..." }],
    "themes": { "themes": ["..."], "activeId": "light", "hash": "..." },
    "dataModel": { "collections": ["..."], "settings": {}, "user": { "name": "Alex" }, "hash": "..." },
    "files": { "app/_layout.tsx": "..." },
    "backend": { "provider": "local" },
    "backendInfo": null,
    "backendProviders": [{ "id": "supabase", "configured": true, "accountConnected": true }],
    "isPublic": false,
    "publicSlug": null,
    "designDoc": null
  },
  "messages": [
    { "id": "m1", "sender": "user", "kind": "standard", "text": "Build a recipe tracker app", "createdAt": "2026-11-10T12:00:00.000Z", "assets": ["..."] },
    { "id": "m2", "sender": "assistant", "kind": "plan", "text": "...", "plan": { "appName": "..." }, "createdAt": "..." }
  ]
}
```

- `phase` is the project's agent phase: `draft`, `planning`, `awaiting_approval`, `generating` or `ready` (an unknown stored value reads as `draft`).
- `themes` and `dataModel` are `null` until the foundation step has run. `files` holds every project file except the screens (layouts, components, platform modules, config); for an app generated before the backend redesign, the response swaps in the remote-backend data layer the same way an export does (`withBackend`).
- `backend` is the stored backend config (`{ "provider": "local" }`, or `{ provider, projectRef, region? }` once connected); `backendInfo` is its public status (see `GET .../backend`); `backendProviders` says which providers are configured on the server and which the user has linked. Credentials are never included.
- `messages` is the chat, oldest first, capped at 200. Each is a `StoredMessage` (`id`, `sender`, `kind` = `standard` \| `plan` \| `build`, `text`, `createdAt`, plus `plan` / `build` / `version` / `element` where they apply). The uploaded `assets` are attached to the first user message only.

---

### `GET /api/projects`
List the current user's projects: the 60 most recently created, newest first. The app docs are not included (each is
~140 KB); a card fetches its own from `GET /api/projects/[projectId]/preview`.

- **Auth**: required (401 if signed out)
- **Request**: none

**Response 200**
```json
{
  "projects": [
    {
      "id": "proj-1700000000000-a1b2c3",
      "name": "Recipe Tracker",
      "prompt": "Build a recipe tracker app",
      "status": "ready",
      "createdAt": "2026-11-10T12:00:00.000Z",
      "updatedAt": "2026-11-10T12:05:00.000Z",
      "assetCount": 1,
      "themeColor": "#8b5cf6",
      "isPublic": false,
      "publicSlug": null
    }
  ]
}
```

**Error 503**
```json
{ "error": "We're having trouble reaching our servers. Please try again in a moment." }
```

---

### `GET /api/projects/[projectId]/preview`
The project's app doc, for the live preview on its home page card.

- **Auth**: required; must own the project (404 otherwise)
- **Request**: none

**Response 200**
```json
{ "previewScreens": { "v": 2, "screens": ["..."] } }
```

---

### `PATCH /api/projects/[projectId]`
Renames a project.

- **Auth**: required; must own the project (404 otherwise)
- **Request**: `{ "name": string }`

**Response 200**
```json
{ "ok": true, "name": "New name" }
```

---

### `DELETE /api/projects/[projectId]`
Deletes a project. Dependent rows (messages, snapshots, builds, backend,
GitHub link, web deployments...) cascade via FK constraints; uploaded assets
are removed from storage after the row is deleted.

- **Auth**: required; must own the project (404 otherwise)

**Response 200**
```json
{ "ok": true }
```

---

### `POST /api/projects/[projectId]/duplicate`
Clones a project (screens, assets list, engine...) into a new, private project
owned by the same user.

- **Auth**: required; must own the source project (404 otherwise)

**Response 200**
```json
{ "project": { "id": "proj-1700000000111-d4e5f6", "name": "Recipe Tracker (copy)", "...": "same shape as GET /api/projects" } }
```

---

### `PUT /api/projects/[projectId]/design`
Sets the project's own `design.md` (Markdown text), or clears it. Every
generation and edit after this follows the document instead of the built-in
default design. Screens already built are not rewritten.

- **Auth**: required; must own the project (404 otherwise)
- **Request**: `{ "designDoc": string | null }` — `null` goes back to the default.
  The text must be non-empty, free of binary content and at most 40 KB.

**Response 200**
```json
{ "designDoc": "# Brand
Primary #FF3300. Fraunces titles. Sharp corners." }
```

**Error 400**: `{ "error": "The design file must be under 40 KB." }`

---

### `PATCH /api/projects/[projectId]/visibility`
Turns public sharing on or off. A public project appears in the signed-out
homepage gallery and is viewable (read-only preview data) via its public slug,
without auth. Enabling it the first time generates a `publicSlug`, which is
kept (not rotated) across future toggles.

- **Auth**: required; must own the project (404 otherwise)
- **Request**: `{ "isPublic": boolean }`

**Response 200**
```json
{ "isPublic": true, "publicSlug": "app-9f8e7d6c5b", "publicUrl": "https://example.com/p/app-9f8e7d6c5b" }
```

---

### `GET /api/public/projects`

An app whose owner connected a backend is returned (and remixed or duplicated) without it: `files` holds the local
data layer, with no address or key of the owner's backend.
Public, unauthenticated list of projects their owners have made public, for
the signed-out homepage gallery: the 24 most recently updated. Only public-safe
fields are returned (no `prompt`, `assets`, or `userId`).

- **Auth**: none

**Response 200**
```json
{
  "projects": [
    { "id": "proj-...", "name": "Recipe Tracker", "tagline": null, "themeColor": "#8b5cf6", "previewScreens": { "...": "..." }, "publicSlug": "app-9f8e7d6c5b", "isTemplate": false }
  ]
}
```

---

### `GET /api/public/templates`
The official templates (public projects nobody owns), by name and without their app docs. The
`/templates` page and the sitemap read it.

- **Auth**: none

**Response 200**
```json
{
  "templates": [
    { "name": "Roast", "tagline": "Order ahead from your corner coffee shop", "publicSlug": "template-roast", "updatedAt": "2026-12-11T09:00:00.000Z" }
  ]
}
```

---

### `GET /api/public/projects/[slug]`
Public, unauthenticated preview payload for one public project — everything
the sandboxed preview runtime (`AppRuntimeProvider`/`RuntimeFrame`) needs to
run the app interactively against a fresh local backend. 404s if the slug
doesn't exist or the project has since been made private.

- **Auth**: none

**Response 200**
```json
{
  "id": "proj-...",
  "name": "Recipe Tracker",
  "tagline": null,
  "isTemplate": false,
  "themeColor": "#8b5cf6",
  "screens": ["..."],
  "themes": { "themes": ["..."], "activeId": "light", "hash": "..." },
  "dataModel": { "collections": ["..."], "settings": {}, "user": { "name": "Alex" }, "hash": "..." },
  "files": { "app/_layout.tsx": "..." }
}
```

**Error 404**
```json
{ "error": "This app isn't available." }
```

---

### `POST /api/public/projects/[slug]/remix`
Copies a public project's app (screens, data model, themes, code, design.md) into a
new private project owned by the caller, saved as version 1. The source's prompt,
uploaded assets, chat history and backend data are not copied.

- **Auth**: required (any signed-in user)
- **Request**: no body

**Response 200**
```json
{ "projectId": "proj-1700000000222-a1b2c3" }
```

**Error 404** — the slug doesn't exist, the project is no longer public, or it has no built screens
```json
{ "error": "This app isn't available." }
```

---

### `POST /api/projects`
Create a project from a prompt (+ optional assets). This is what the homepage
prompt box submits to.

- **Auth**: required
- **Request**: `multipart/form-data` (not JSON) — `prompt` (string), `assets`
  (repeatable file fields, at most 8, each at most 10 MB and 25 MB in total; multer
  refuses a request beyond that before the handler runs: `400` "Too many files attached."
  or `413` "A file is too large."), and an optional
  single `designDoc` file (a `.md` / `.txt` design system the app will follow;
  stored as text on the project, not as an asset; 400 if empty or over 40 KB).
  When no `designDoc` is sent, a fast model call picks the design preset that best
  suits the prompt and its design.md is stored instead (the built-in default if
  that call fails). The response doesn't wait for that pick (about 2 s); the first plan does

**Sample request** (form fields)
```
prompt=Build a recipe tracker app with photo uploads
assets=<file1.png>
assets=<file2.png>
```

**Response 200**
```json
{ "projectId": "proj-1700000000000-a1b2c3" }
```

**Error 413**
```json
{ "error": "Those files are too large to upload together." }
```

**Other errors** (`shared/project-rules.ts` holds the limits, so the browser checks the same numbers first):
- `400` `"Describe the app you want to build."` (empty prompt), `"Keep your prompt under 4000 characters."`, `"Attach at most 8 files."`, a per-file problem (each asset at most 10 MB; allowed types are PNG, JPEG, WebP, GIF, PDF, plain text, Markdown, JSON and CSV), or a design-file problem (`"The design file is empty."`, binary content, over 40 KB).
- `413` is returned both for a request whose `Content-Length` exceeds 26 MB (25 MB of assets plus 1 MB of form overhead) and when the attached files total more than 25 MB.
- `500` `"We couldn't create your project. Please try again."` (the insert or an upload failed; uploaded files are removed).

**Notes**: uploads land in storage first, then the `projects` + first `messages`
row are inserted in one DB transaction (`engine` is always `"verified"`). If the
DB insert fails, already-uploaded files are deleted.

---

## Agent

### `POST /api/projects/[projectId]/agent`
The main driver — chat, plan approval, and backend-connect all go through this
one endpoint. **Response is a Server-Sent Events stream**, not a single JSON body.

- **Auth**: required + project ownership
- **Request body**: `{ action, text?, screenId?, element?, provider?, services? }`
  - `action` is one of `start`, `resume`, `rejoin`, `message`, `approve`, `backend` (anything else is `400 "Bad request"`).
  - `text` is trimmed; required (non-empty) for `message`, at most 4000 characters for any action (`MAX_PROMPT_LENGTH`).
  - `screenId` / `element` attach the chat message to a screen or to a tapped canvas element (`shared/agent/element-context.ts`), so "this" or "it" means something specific. The server routes such a message straight to a targeted edit, with no classification call.
  - `provider` is a backend provider id from `shared/app-backend/providers.ts` (`supabase`); `services` lists the services to set up. Both are used only by `action: "backend"`.

| `action` | What the server does |
|---|---|
| `start` / `resume` | Opens (or reconnects to) the run the project's state calls for, without saving a message. Project status `draft` or `planning` → `plan` task; `generating` → `generate` task (continues an interrupted build); otherwise a `plan` task only if the last chat message is the user's. If a run is already live these **join it** (a snapshot, then live events) instead of returning 409. If there is nothing to do, a short stream of `phase` + `done` comes back. |
| `message` | Saves the user's message, then runs a `plan` task: the router, API gate and planner (see `docs/architecture.md` §3). |
| `approve` | Saves the approval message (`text`, default "Looks good, start building."), then runs a `generate` task. `409` if the project has no plan yet. |
| `rejoin` | What a page sends when it opens on a project that was planning or building. Joins a run that is going (like `start`/`resume`), but never starts work: with no run going it answers `error` (`retryable: true`, "The agent stopped responding. Retry to pick up where it left off.") + `done` for a project marked planning or building (its run was cut off by a restart or crash), or a `phase` + `done` otherwise. Retry then sends `resume`. |
| `backend` | Runs a `backend` task: provisions the project's backend on `provider` and converts the app's data layer. `409` + `reconnect: true` if the creator hasn't linked that provider account. |

**Credits**: a run only starts if the balance covers a minimum for its task (3 for a plan, chat message, edit or backend setup; 15 to build after approval), otherwise `402 { "error": "Not enough credits: ...", "outOfCredits": true, "needed": 15, "balance": 4 }`. Runs already going in the user's other projects have not been charged yet, so their minimums are added to `needed` (two builds at once need 30). The charge comes after a run that succeeds: the gateway cost of its model calls (`llm_usage`) times `CREDIT_MARGIN` (default 4), rounded up, one credit per rupee. An edit is billed as if our fixed instructions were in the prompt cache, whether or not they were. Calls that only repair our own failed draft (`llm_usage.is_repair`) are not billed. Work that failed is not billed either: a screen that didn't build (its `llm_usage.screen_id` is left out), and the whole run when no screen of a build succeeded, an edit never passed the checks or changed nothing, a backend conversion didn't verify, or the run itself failed. Also the balance may end slightly below zero because the cost isn't known up front. New users start with 30 credits.

**Timezone**: every action may carry `timeZone`, the creator's IANA timezone from their browser (`"Asia/Kolkata"`). The run reads the sample data's times as the creator's clock time in it and stores them in UTC, so the app's database holds the moment they meant. An unknown or missing value means UTC.

**Sample request — chat message**
```json
{ "action": "message", "text": "Make the login screen use a card layout", "screenId": "login", "timeZone": "Asia/Kolkata" }
```

**Sample request — approve a plan**
```json
{ "action": "approve", "text": "Looks good, start building." }
```

**Sample request — connect backend**
```json
{ "action": "backend", "provider": "supabase", "services": ["postgres", "auth", "storage"] }
```

**Response**: `text/event-stream`, one `data: <JSON>` event per frame. The event type
is the `AgentEvent` union in `shared/agent/types.ts`:

| `type` | Payload | Meaning |
|---|---|---|
| `phase` | `phase`: `draft` \| `planning` \| `awaiting_approval` \| `generating` \| `ready` | The project's phase changed |
| `status` | `text`, `since?` (epoch ms) | A progress label; sent only when the label changes, the client counts elapsed seconds from `since` |
| `project` | `name` | The project was named (after the first plan) |
| `design` | `designDoc` (string or null) | The design the first plan follows, when it was picked after the workspace page had loaded; null is the default design |
| `message_start` / `text` / `message_done` | `id`; `id` + `delta`; `message` (`StoredMessage`) | An assistant chat message streams in, then is stored |
| `plan_progress` | `screens: string[]` | Screen names the planner has proposed so far |
| `build_start` | `message`, `screens` | A build began; the chat shows a build card with these pending screens |
| `foundation` | `themes`, `data` | The theme package and data model the screens are built on |
| `files` | `files: Record<path, code>` | Non-screen project files (layouts, components, config), whole set. Sent before the `screen_done` of the same change, so a screen never arrives before a helper it imports |
| `screen_start` / `screen_delta` / `screen_done` | `id`, `index`, `total`; `id` + `delta`; `screen` (`GeneratedScreen`) | One screen streams in; a retry that rewrites the file resets the live draft |
| `build_progress` | `messageId`, `build` | Per-screen states (`pending`, `generating`, `ready`, `error`) |
| `snapshot` | `status`, `message?`, `screen?` | Catch-up state sent first when a client joins a live run |
| `backend` | `backend` (`BackendInfo`) | The app's backend changed (setting up, ready, failed) |
| `run_state` | `state`, `round?` | Verified-engine state: `received`, `routed`, `planned`, `writing`, `verifying`, `repairing`, `committed`, `answered`, `needs_user`, `failed` |
| `attempt` | `n`, `modelMs`, `gatesMs`, `ok`, `failedAt?`, `diagnostics?`, `tokens?` | One model call plus its gate run (`failedAt` is `manifest`, `parse`, `policy`, `tsc`, `render`, `bundle` or `uiFreeze`) |
| `error` | `message`, `retryable` | The run failed; it is followed by `done` |
| `credits` | `used`, `freeRepairs`, `failedWork?` | What the run cost, in credits; sent just before `done`, only for a successful run with something to report. `failedWork: true` means part or all of it failed and was not charged (`used` may be 0) |
| `busy` | none | Another run holds the project |
| `done` | none | Terminal event; the stream closes after it |

```
data: {"type":"phase","phase":"planning"}

data: {"type":"status","text":"Reading your message","since":1731941400000}

data: {"type":"text","id":"msg_1","delta":"I'll build a "}

data: {"type":"plan_progress","screens":["Home","Login","Profile"]}

data: {"type":"screen_start","id":"home","index":0,"total":3}

data: {"type":"screen_delta","id":"home","delta":"export default function Home() {"}

data: {"type":"screen_done","screen":{"id":"home","code":"...","state":"ready"}}

data: {"type":"run_state","state":"verifying","round":1}

data: {"type":"attempt","n":1,"modelMs":2400,"gatesMs":600,"ok":true}

data: {"type":"done"}
```

**Error responses** (returned as plain JSON instead of a stream, before a run starts)
```json
{ "error": "The agent is still working. Wait for it to finish, then send your message." }
```
Other cases:
- `400` `"Bad request"` (unknown `action`), `"Write a message first."` (empty `message`), `"Keep messages under 4000 characters."`.
- `401` signed out, `404` `"Project not found."`.
- `409` `"There's no plan to approve yet."` (`approve`), `"Connect your <Provider> account first."` with `"reconnect": true` (`backend`), `"The agent is still working."` (another run won the mutex).
- `404`/`400` from an unknown backend `provider` id, `503` database or AI gateway unavailable.

**Notes**: One run per project is enforced by a DB mutex (`services/agent/run-store.ts`); the run waits in a Postgres queue until one of `AGENT_MAX_RUNS` slots is free (its stream shows a `status` event with how many requests are ahead), then executes inside the backend process, and its events are stored in `agent_events` so a dropped client can reconnect with `start`/`resume` and pick up mid-run. The `409` "still working" answer is only for another *agent* run: when the project is held by a short runtime-crash repair or canvas edit, the request waits for it (up to 60 s) and then starts normally, so a message sent right after an edit isn't dropped. The HTTP request closing aborts the stream, not the run.

---

### `POST /api/projects/[projectId]/canvas-edit`
Save the Canvas inline edits made in one Edit Mode session (sent when the user clicks
**Done**) — **no AI model call**. Each edit is an AST codemod on the JSX element at its
`eid`; everything that could be placed is verified once and committed as one version.

- **Auth**: required + ownership
- **Request body**: `{ edits: Array<{ eid, text?, from?, style?, imageSrc?, props?, children? }> }` — 1 to 100
  edits, each with at least one of `text`, `style` (editable keys only), `imageSrc`, `props` or `children`.
  - `from` is the element's text as it is in the source, so a text edit targets exactly that text.
  - `style` works on kit components too. Besides looks and sizes it takes `position`, `left`, `top`, `right`, `bottom`,
    `marginInlineStart`, `marginBlockStart`, `zIndex` and `minHeight`; an empty string removes a key.
  - `props` sets what a kit component lets you choose (`shared/preview/kit-props.ts`): for example a Button's
    `variant`, a Badge's `tone`, or `size` (4 to 1000). Anything else is dropped.
  - `children` is `{ count, order: Array<{ eid, index }> }`: the element's children from now on. Each is
    child number `index` of the element `eid` in the current source, so one can come from another element
    of the same file; a child no edit lists is deleted. `count` is how many children the element has now,
    and an edit is refused when that doesn't match. Every element a child leaves needs an edit too.
  - A duplicate is a child listed again with a suffix on its `eid` that names the copy: `{ "eid": "app/home.tsx:40:Stack~c1", "index": 0 }`.
    Other edits in the same request change what's in it by the same suffix (`app/home.tsx:42:Text~c1`).

**Sample request**
```json
{
  "edits": [
    { "eid": "app/(tabs)/home.tsx:42:Text", "text": "Welcome back!", "from": "Welcome" },
    { "eid": "app/(tabs)/home.tsx:50:View", "style": { "backgroundColor": "#f5f5f5", "padding": "16px" } },
    { "eid": "app/(tabs)/home.tsx:40:Stack", "children": { "count": 2, "order": [{ "eid": "app/(tabs)/home.tsx:40:Stack", "index": 1 }, { "eid": "app/(tabs)/home.tsx:40:Stack", "index": 0 }] } }
  ]
}
```

**Response 200** — the new code of every file that changed. `failed` lists edits the
codemod couldn't place; they were skipped, the rest were saved.
```json
{
  "files": { "app/(tabs)/home.tsx": "export default function Home() { … }" },
  "version": 12,
  "failed": [{ "eid": "app/(tabs)/home.tsx:60:Text", "error": "That text comes from data or code, not a fixed string, so it can't be edited here. Ask in chat instead." }]
}
```
`version` is left out when the edits change nothing in the code: then `files` is empty and no version is made.
May also include `moved` (`{ oldEid: newEid }`, when a `children` edit changed lines: the elements whose id changed, and every element of a duplicate) and `extraFiles` (`{ path: code }`): a platform file (the kit) the project's
copy predates, for the preview to pick up.

**Error 422** — nothing was saved: no edit could be placed, or the combined change failed
verification (all-or-nothing; `error` then says in plain words what to undo).
```json
{ "error": "Nothing to change.", "failed": [], "extraFiles": { "kit/index.tsx": "…" } }
```
Other cases: `400` `"Bad request"` (not an array, empty, more than 100 edits, or an edit with no `eid` or no change), `404` unknown project, `409` `"The agent is busy."` (a running agent run; a canvas edit already in progress is waited for, up to ~4 s), `500` `"Couldn't apply that edit."`. Style values over 200 characters, non-editable style keys and an `imageSrc` over 4096 characters are dropped before the codemod runs.

---

### `POST /api/projects/[projectId]/repair`
Self-repair after a runtime crash in the preview.

- **Auth**: required + ownership
- **Request body**: `{ path: string, message: string }` (message ≤ 1000 chars, `path` can't contain `..`)

**Sample request**
```json
{ "path": "screens/profile.tsx", "message": "TypeError: Cannot read properties of undefined (reading 'name')" }
```

**Response 200 — fixed** (the repaired file comes back so the preview can reload it)
```json
{ "fixed": true, "path": "screens/profile.tsx", "code": "export default function Profile() { … }", "screenId": "profile" }
```
`screenId` is present when the file is a screen.

**Response 200 — nothing to apply**
```json
{ "fixed": false }
```

**Response 200 — already tried**
```json
{ "fixed": false, "reason": "already_tried" }
```

**Error 409** `{ "error": "The agent is busy." }` (another run holds the project; repairs don't wait) · **Error 500** `{ "error": "Couldn't repair that file." }` (or `"The AI agent isn't configured on the server yet."`).

**Notes**: the repair is one verified change (the Verified coder through the full gate pipeline, `repairFile` in `services/agent/repair.ts`), so a fix that would itself fail verification is not applied. At most one repair attempt per `(project, version, path)` tuple is enforced server-side (`repair-cap.ts`).

---

## Versions

### `GET /api/projects/[projectId]/versions`
List version history.

**Response 200**
```json
{
  "current": 7,
  "versions": [
    { "version": 7, "intent": "generate", "author": "usr_123", "createdAt": "2026-11-10T12:10:00.000Z" },
    { "version": 6, "intent": "edit", "author": "usr_123", "createdAt": "2026-11-10T12:05:00.000Z" }
  ]
}
```

### `GET /api/projects/[projectId]/versions/[version]/diff`
Diff a specific version against its parent.

**Response 200**
```json
{
  "version": 5,
  "parentVersion": 4,
  "intent": "edit",
  "files": {
    "screens/home.tsx": { "type": "modified", "before": "...", "after": "..." }
  }
}
```

**Error 400**: `version` path param isn't a positive integer. **Error 404**: unknown project, or `{ "error": "That version doesn't exist." }`. For the first version `parentVersion` is `null` and every file shows as added.

### `POST /api/projects/[projectId]/versions/[version]/restore`
Restore an older version. **Non-destructive** — creates a *new* version on top of
history rather than rewriting it.

**Response 200**
```json
{ "version": 8 }
```

**Error 409**
```json
{ "error": "The agent is working on this project right now. Wait for it to finish, then restore." }
```
**Error 400** (version isn't a positive integer), **404** (unknown project, or `"That version doesn't exist."`). A successful restore also refreshes the phone-preview build.

### `POST /api/projects/[projectId]/messages/[messageId]/undo`
"Undo this change" on an edit's chat reply (the card from `change` on the message): restores the version before that edit, the same as `.../restore` with that version, and marks the card `undone`. **Auth**: required; owner only; origin guard.

**Response 200** `{ "version": 9 }`. **404** unknown message. **409** with a message when the change has no earlier version, was already undone, is no longer the project's current version (something changed since, so it can't be undone on its own), or the agent is running.

---

## Theme

### `PATCH /api/projects/[projectId]/theme`
Switch the active theme.

**Sample request**
```json
{ "themeId": "dark-forest" }
```

**Response 200**
```json
{ "ok": true, "themeId": "dark-forest" }
```

**Error 404**
```json
{ "error": "That theme doesn't exist." }
```

**Notes**: patches only `previewScreens.themes.activeId` via `jsonb_set`, so it
never conflicts with a concurrent build writing screens.

---

## Backend (pluggable providers)

An app's backend runs on a **provider** (`shared/app-backend/providers.ts`: `supabase` today). The routes below are the same for every provider: the server looks up which provider
the app is on and hands the work to that provider's adapter.

A **direct** app (`backend.direct`) talks to its own project and uses none of the data routes below; they serve
apps connected before that. `direct: false` in the status means the app can be moved by running the `backend`
agent action again.

### `GET /api/projects/[projectId]/backend`
Backend connection status: which providers this creator has linked, and this app's backend.

**Response 200**
```json
{
  "providers": [{ "id": "supabase", "configured": true, "accountConnected": true }],
  "backend": {
    "provider": "supabase",
    "direct": true,
    "status": "ready",
    "projectId": "ch_proj_1",
    "projectName": "recipe-tracker-backend",
    "services": ["postgres", "auth"],
    "error": null,
    "connectedAt": "2026-11-10T12:05:00.000Z"
  }
}
```
Never returns credentials.

### `DELETE /api/projects/[projectId]/backend`
Disconnect the backend (keeps the actual project/data on the provider intact). `forgetAccount`
also forgets this creator's link to that provider.

**Sample request**
```json
{ "forgetAccount": true }
```

**Response 200**
```json
{ "ok": true, "files": { "lib/theme.ts": "..." }, "screens": [{ "id": "home", "state": "ready", "path": "app/home.tsx", "code": "..." }] }
```
`files` and `screens` are the project's code after its screens were switched back to local
storage, so the open workspace can show it without a reload. Both are omitted if that rewrite failed.

**Error 409**
```json
{ "error": "The agent is working on this app. Try again when it's done." }
```

---

### `GET /api/projects/[projectId]/server-keys`
**Auth**: owner. The keys the app's server side declares (manifest `server.secrets`) and whether each is set in its backend's secret store (on Supabase, its project's Edge Function secrets). Values are never returned.

**Response 200**:
```json
{ "backend": "ready", "provider": "Supabase", "keys": [{ "name": "OPENWEATHER_KEY", "label": "OpenWeather API key", "help": null, "url": "https://home.openweathermap.org/api_keys", "set": false }] }
```
`backend` is `"none"` (and `provider` null) until the app has a ready backend it talks to directly, on a provider that keeps keys; every key is then `set: false` and no provider is asked. `provider` is the backend's name. **Error 409**: the provider account must be connected again. **Error 502**: the provider refused.

### `PUT /api/projects/[projectId]/server-keys/[name]`
**Auth**: owner; trusted origin, JSON. **Request**: `{ "value": "<the key>" }` (trimmed, at most 4000 characters). Sets it in the app's backend's secret store; Tendril stores nothing. **Response 200**: the `GET` view, without the value. **Error 400**: empty or too long. **Error 404**: the app doesn't declare that name. **Error 409**: no ready backend that keeps keys, or the provider account must be connected again.

### `DELETE /api/projects/[projectId]/server-keys/[name]`
**Auth**: owner; trusted origin. Removes the key from the backend's secret store. **Response 200**: the `GET` view. Errors as for `PUT`.

### `GET /api/projects/[projectId]/people`
**Auth**: owner. The app's roles and who has each, read from its own backend.

**Response 200**:
```json
{ "backend": "ready", "provider": "Supabase", "roles": [{ "name": "cook", "label": "Cook", "joining": "given by you, or in the app by a manager", "people": [{ "id": "3f…", "name": "Asha", "email": "asha@example.com", "self": false }] }] }
```
`backend` is `"none"` (and `provider` null) until the app has a ready backend it talks to directly, on a provider that keeps roles; every `people` is then empty. `self` is true for someone who chose the role in the app. At most 500 people. **Error 409**: the app's database hasn't synced its roles yet.

### `POST /api/projects/[projectId]/people/[role]`
**Auth**: owner; trusted origin, JSON. **Request**: `{ "email": "asha@example.com" }`. Gives the role to the app account with that email. **Response 200**: the `GET` view. **Error 400**: not an email. **Error 404**: the app doesn't have that role, or nobody has signed up with that email. **Error 409**: no ready backend that keeps roles, or its database hasn't synced them yet.

### `DELETE /api/projects/[projectId]/people/[role]/[personId]`
**Auth**: owner; trusted origin. Takes the role away. **Response 200**: the `GET` view, also when they didn't have it. Errors as for `POST`.

### `GET /api/projects/[projectId]/ai`
**Auth**: owner. The AI behind the app's `server.ai`, read from which AI keys are set in its backend's secret store. Keys are never returned.

**Response 200**:
```json
{ "declared": true, "backend": "ready", "provider": "Supabase", "source": "tendril", "baseUrlSet": false, "modelSet": false, "dailyCap": 20, "spentToday": 1.4, "tendrilAvailable": true }
```
`source` is `"tendril"` (Tendril AI, paid with the owner's credits), `"own"` (the creator's own OpenAI-compatible provider) or null (not set up: the app shows sample answers). `baseUrlSet`/`modelSet` say whether the own provider's `AI_BASE_URL`/`AI_MODEL` are set. `spentToday` is credits used this UTC day, to one decimal. `tendrilAvailable` is false when this server has no public https `PUBLIC_API_URL` for app servers to reach. **Error 409**: the provider account must be connected again.

### `PUT /api/projects/[projectId]/ai`
**Auth**: owner; trusted origin, JSON. **Request**: `{ "source": "tendril", "dailyCap": 20 }` (1-500 credits a day) or `{ "source": "own", "apiKey"?: "<key>", "baseUrl"?: "https://…", "model"?: "gpt-4o-mini" }`.
- `"tendril"` issues a new token into the backend (`TENDRIL_AI_TOKEN`, `TENDRIL_AI_URL`) and keeps only its hash. When the app already has one, only the cap changes.
- `"own"` sets `AI_API_KEY`, plus `AI_BASE_URL` and `AI_MODEL` when given. Any of the three left out keeps what is already set; `DELETE` clears them.

Either choice clears the other's keys; `"own"` also revokes the Tendril token. **Response 200**: the `GET` view. **Error 400**: invalid settings, a missing key, or a base URL that isn't a public https address. **Error 409**: no ready backend that keeps keys, Tendril AI not available from this server, or the provider account must be connected again.

### `DELETE /api/projects/[projectId]/ai`
**Auth**: owner; trusted origin. Clears every AI key that is set and revokes the Tendril token. **Response 200**: the `GET` view.

### `POST /api/app-ai/[projectId]`
**Auth**: `Authorization: Bearer <the app's Tendril AI token>`. Called by the app's own `app-ai` Edge Function, not by browsers. Runs one call on the platform's fast model and charges the project's owner its cost times the credit margin; fractions of a credit build up and are charged as whole credits (ledger kind `app_ai`).

**Request**: `{ "messages": [{ "role": "system", "content": "…" }, { "role": "user", "content": "…" | [{ "type": "text", "text": "…" }, { "type": "image_url", "image_url": { "url": "data:image/jpeg;base64,…" } }] }], "json": true, "stream": false, "maxTokens": 1500 }`. At most 21 messages, 2 photos (data URLs or https) and 1500 tokens.

**Response 200**: `{ "text": "…" }`. With `"stream": true`, server-sent events instead: `data: { "text": "…" }` for each piece, then `data: { "done": true }`, or `data: { "error": code, "message" }` when the answer broke off (nothing is charged). The errors below still come as JSON, before the first event. The owner is charged for the whole answer even if the app disconnects.

**Errors** (`{ "error": code, "message" }`, the message fit to show in the app):
- **400** `input`: invalid request.
- **401** `token`: missing or wrong token.
- **402** `no_credits`: the owner has no credits.
- **429** `ai_cap`: the app reached its daily cap.
- **502** `upstream`: the model didn't answer; nothing is charged.

### `POST /api/projects/[projectId]/backend/data`
Generic data-access endpoint the *builder's own preview* calls at runtime (op-based RPC).
Requires the creator's session (same-origin JSON). Built apps (APK, Expo Go, web deploy,
exports) use `POST /api/app-runtime/[projectId]/data` below instead.
End-user auth for the generated app travels via the `x-app-session` header.

- **Request body**: `{ op, collection?, id?, ...op-specific fields }`
  Ops: `init`, `snapshot`, `version`, `list`, `get`, `query`, `insert`, `update`, `remove`,
  `settings`, `setSetting`, `upload`, `auth.current`, `auth.signUp`, `auth.signIn`,
  `auth.signOut`, `auth.resetPassword`. (`query` is the filtered, sorted, keyset-paged read with
  relation expansion described under the REST routes below.)

**Sample request — list**
```json
{ "op": "list", "collection": "recipes" }
```

**Sample request — insert**
```json
{ "op": "insert", "collection": "recipes", "values": { "title": "Pasta", "minutes": 20 } }
```

**Sample request — sign in (generated app's end user)**
```json
{ "op": "auth.signIn", "email": "user@example.com", "password": "secret" }
```

**Response 200**
```json
{ "result": { "id": "rec_1", "title": "Pasta", "minutes": 20 } }
```

**Error 503**
```json
{ "error": "The app's database is waking up. Try again in a moment." }
```
Other cases: `400` unknown op, `409` app not connected to a backend.

**Notes**: `snapshot` op batches multiple reads (`collections[]`, `settings`,
`auth.current`, `version`) into one response. `init` (creator only) creates/updates the
database tables for the app's data model. Every other op is run by the provider-neutral
dispatcher in `lib/app-backend/app-ops.ts` (shared with the public route below) on the
provider's `AppServices`.

---

### `POST /api/app-runtime/[projectId]/data`
The data, auth and storage calls of a **built app** (APK, Expo Go preview, web deploy,
ZIP/GitHub export). Same op-based RPC as the route above, but it's public and cross-origin
(`Access-Control-Allow-Origin: *`, `OPTIONS` preflight answered with 204): nothing is
authorized by cookies. The caller proves itself with the project's app key.

- **Auth**: header `x-app-key` must equal the key stored for the project (`app_backends.app_key`,
  minted the first time a connected project is built or exported). End users add
  `x-app-session` (their token from the provider's auth) as usual.
- **Ops**: same as above except `init` (rejected as an unknown operation; schema setup stays
  creator-only).
- **Limits**: only collections the app's data model declares (`404 Unknown collection.` on
  others; a `snapshot` returns `[]` for them); 240 requests/minute per project and caller IP (`429`); the IP is Express's `req.ip` (the address the trusted proxy saw), never the client-supplied first `X-Forwarded-For` entry.

**Sample request**
```http
POST /api/app-runtime/p_123/data
x-app-key: <app key>
x-app-session: <end-user token, optional>
content-type: application/json

{ "op": "snapshot", "collections": ["recipes"] }
```

**Response 200**
```json
{ "result": { "collections": { "recipes": [] }, "settings": {}, "user": null, "version": 12 } }
```

**Errors**: `403` missing/wrong key or app not connected (disconnecting the backend deletes the
row, which revokes the key), `404` unknown collection, `429` rate limited, `503` database waking
up. Responses never include internal error details.

**Access rules and record owners** (apply to this route, the REST routes below, and the builder's
own preview route alike). A collection in the data model may carry an `access` setting:
`"open"` (the default when absent: everyone may do everything, exactly the behaviour before rules
existed), `"shared"` (anyone reads; a signed-in end user creates; only the creator updates or
deletes) or `"private"` (only the creator reads, updates or deletes), or four explicit rules
(`read`/`create`/`update`/`delete`, each `public | signedIn | owner | none` or a members-only
`{ "member": "memberships.group" }`). The caller is the end user behind `x-app-session`.

- Every record carries `ownerId`: the end user who created it, `null` for seed rows and for records
  created without rules or without a session. The server sets it; an `ownerId` sent in a body is ignored.
- `401 Sign in to continue.` when a rule needs a signed-in user and there is no valid session.
- `403 You can't do that.` when a rule is `none`.
- Members-only: a record is visible (and changeable or deletable, when that rule is members-only too) to the members of
  its group (who created a membership record pointing at it) and to its creator; others get the same `404`/`null`/omission
  as under `owner`. `403 Only members of that group can do that.` when creating a record in a group the caller hasn't
  joined (or with no group). `403 A record can't be moved to another group.` when an update sets its group field.
- `404` for a record that exists but isn't the caller's under an `owner` rule (same as a missing
  one, so ids don't leak); `get` answers `null` and `list` simply omits it. Seed rows have no owner,
  so under `owner` rules nobody can change or delete them.
- A `snapshot` returns `[]` for a collection the caller may not read, so one private collection
  never fails an app's whole load.
- A session lookup is cached for 30 s per app, so signing out on another device can take up to that
  long to take effect on collections with rules.

---

### REST routes (built app, same auth as the route above)
What a **connected** app's `lib/api.ts` (an Axios instance; `lib/app-project/api-client.ts`) actually
calls, generated since the state-management redesign -- a pre-redesign app still calls the single
`POST /data` route above instead. Same auth, rate limit and `declaredOnly` as that route (each maps
onto the identical `{ op, ...args }` dispatcher through `handleRuntimeDataOp`), but each answers with
the bare resource, not an `{ "result": ... }` envelope.

| Method & path | Op | Request body | Response |
|---|---|---|---|
| `GET /api/app-runtime/[projectId]/collections/:name` | `list` | — | `Record[]` |
| `POST /api/app-runtime/[projectId]/collections/:name` | `insert` | the record's fields | the created `Record` |
| `POST /api/app-runtime/[projectId]/collections/:name/query` | `query` | `{ where?, sort?, limit?, cursor?, expand? }` (see below) | `{ items: Record[], nextCursor? }` |
| `GET /api/app-runtime/[projectId]/collections/:name/:id` | `get` | — | `Record \| null` |
| `PATCH /api/app-runtime/[projectId]/collections/:name/:id` | `update` | the patch | the updated `Record` |
| `DELETE /api/app-runtime/[projectId]/collections/:name/:id` | `remove` | — | `null` |
| `GET /api/app-runtime/[projectId]/settings` | `settings` | — | the settings object |
| `PUT /api/app-runtime/[projectId]/settings/:key` | `setSetting` | `{ "value": ... }` | `null` |
| `POST /api/app-runtime/[projectId]/auth/sign-up` | `auth.signUp` | `{ name?, email, password }` | `{ token, user }` |
| `POST /api/app-runtime/[projectId]/auth/sign-in` | `auth.signIn` | `{ email, password }` | `{ token, user }` |
| `POST /api/app-runtime/[projectId]/auth/sign-out` | `auth.signOut` | — | `null` |
| `POST /api/app-runtime/[projectId]/auth/reset-password` | `auth.resetPassword` | `{ email }` | `null` |
| `GET /api/app-runtime/[projectId]/auth/me` | `auth.current` | — | `AppUser \| null` |
| `DELETE /api/app-runtime/[projectId]/auth/me` | `auth.deleteAccount` | — | `null` |
| `POST /api/app-runtime/[projectId]/uploads` | `upload` | `{ dataUrl, name? }` | `{ url }` |

**Deleting an account** (`DELETE .../auth/me`, op `auth.deleteAccount`): needs the end user's `x-app-session` (`401` "Sign in to delete your account." without one). It deletes every record the user owns in every collection (children first; `409` "Your account can't be deleted yet because other people's items still depend on your data." when a restrict rule blocks it), then removes the sign-in identity: Supabase through its admin API with the project's service-role key (hard delete); a direct app calls its project's `delete-account` function instead. A provider without an admin API, which only works when that workspace's auth server has user deletion enabled (untested). The records go first, so if removing the identity fails the user is still signed in and can try again.

**Queries** (`POST .../collections/:name/query`, or `{ "op": "query", "collection": ..., ... }` on the
`/data` route). `GET .../collections/:name` stays as it was: every record, newest first, at most
1000. A query reads a collection the same way under the same access rules, but filtered, sorted and
paged. Every field, operator and size is checked against the data model; the first problem is
answered as `400` with a message that names it.

```jsonc
{
  "where": { "author": "u1", "score": { "gte": 5 }, "text": { "contains": "pasta" }, "ownerId": "$me" },
  "sort": [{ "field": "score", "dir": "desc" }],   // createdAt, updatedAt, or a number/date field; at most 2; default createdAt desc
  "limit": 30,                                     // 1-100, default 30
  "cursor": "<nextCursor of the previous page>",
  "expand": ["author"]                             // relation fields, at most 3
}
```

- **Filters are ANDed** (at most 6). A bare value means equals. Operators: `eq`, `ne` (also matches
  rows where the field is empty), `gt`/`gte`/`lt`/`lte` (numbers and dates), `in` (1-50 values),
  `contains` (text fields, case-insensitive), `isNull`. Fields: the declared ones, plus `id`,
  `ownerId`, `createdAt`, `updatedAt`. `"$me"` is valid only for `ownerId` and means the signed-in
  user (`401` when nobody is signed in).
- **Paging is by cursor, not offset**, so rows added while someone scrolls are never skipped or
  repeated. Rows come ordered by the sort keys (empty values last) and then by `id`. `nextCursor` is
  absent on the last page. A cursor only works with the `sort` it came from (`400` otherwise).
- **`expand`** adds, under `<field>_`, the record each item's relation field points at (`null` when
  it points at nothing or the caller may not read that collection).
- **Derived fields** declared on a collection (`likeCount`, `liked`, see `docs/architecture.md`) come
  back on every read of it: `list`, `get` and `query`. They are not part of a write's response.
- **Relations** (`type: "relation"` fields) hold the id of a record in another collection. Writing an
  id that doesn't exist answers `400 That refers to an item that doesn't exist.`; a unique set broken
  (a second like by the same person) answers `409 That already exists.`; deleting a record other
  records still point at, when their relation is `restrict`, answers `409 That can't be deleted because
  other items still use it.` (`cascade` deletes the dependants; the default `setNull` clears the
  pointer).

**Sample request — query**
```http
POST /api/app-runtime/p_123/collections/posts/query
x-app-key: <app key>
x-app-session: <end-user token>
content-type: application/json

{ "where": { "author": "u1" }, "limit": 2, "expand": ["author"] }
```
**Response 200**
```json
{
  "items": [
    { "id": "r1", "text": "hi", "author": "u1", "author_": { "id": "u1", "handle": "ann", "ownerId": null }, "likeCount": 3, "liked": true, "ownerId": "ua", "createdAt": "2026-11-29T10:00:00.000Z" }
  ],
  "nextCursor": "eyJzIjoiY3JlYXRlZEF0OmRlc2MiLC..."
}
```

**Sample request — insert**
```http
POST /api/app-runtime/p_123/collections/recipes
x-app-key: <app key>
content-type: application/json

{ "title": "Pasta", "minutes": 20 }
```

**Response 200**
```json
{ "id": "rec_1", "title": "Pasta", "minutes": 20, "createdAt": "2026-01-01T00:00:00.000Z" }
```

**Errors**: same shape as `POST /data` above (`{ "error": "..." }`), same status codes. A
ZIP/GitHub export's self-host server (`server/index.ts`) answers the identical routes, mapped by
hand (no Express there) in `self-host-files.ts` `SERVER_INDEX`.

---

### `GET /api/backend-providers/:provider/connect`
Start linking the creator's account on `provider` (`supabase`), an OAuth-like flow.
**Always a redirect**, not JSON.

- **Request**: query params `projectId` (optional; when given it must be the caller's project, else `404`), `services` (comma list), `reconnect` ("1"), `from` (optional, `integrations`)
- **Response**: `303` redirect to the provider's authorize URL, or back with `?provider=...&backend=connected` / `?provider=...&backend=error&reason=...`:
  to `/workspace/{projectId}` when a project is named, else to `/integrations` with `from=integrations`, else to `/`.
  Unknown `provider`: `404`.

### `GET /api/backend-providers/:provider/callback`
OAuth callback, the URL registered with the provider. **Always a redirect.**

- **Request**: query params `code`, `state`, or `error`
- **Response**: `303` redirect to `/` (not signed in), `/?backend=expired` (state cookie
  missing/expired/for another provider), or
  `/workspace/{projectId}?provider=...&backend=connected&services=...` (or `/integrations?...` / `/?...` when the flow
  started without a project, following `from`) / `?provider=...&backend=error&reason=denied|failed|expired|not_configured`

---

## Packages

### `GET /api/packages/bundle?name=<pkg>&version=<x.y.z>&spec=<import>`

Public (no cookie): the preview's code for one import of an npm package a project added (`spec` is the package or a subpath of it,
e.g. `date-fns/format`), as a CommonJS bundle with React and the platform's packages left out. Serves only packages already
installed in the server's cache; it never installs. `Cache-Control: public, max-age=31536000, immutable`.

- `200` `application/javascript`: the bundle. For a package with native code (Expo Go's or a store-only one), a stand-in module instead (components render their children, calls do nothing), because the browser has no native code, so the preview still opens.
- `400` `{ "error": "Name, exact version and a specifier of that package are required." }`: bad name, a version that isn't exact, or a `spec` outside the package.
- `404` `{ "error": "That package isn't available for the preview." }`: not in the cache, or it couldn't be bundled.

## Device preview

"Test on your phone": the QR code opens the project on the shared phone runtime (see `docs/architecture.md` §3).
No shared Wi-Fi is needed, and nothing builds or starts per project.

### `GET /api/projects/[projectId]/status-stream`
Server-Sent Events (`text/event-stream`) that tells the client when a project's builds or web deployment changed. It carries no row data: the client refetches the relevant `GET` above.

- **Auth**: required (user must own project; browsers send the session cookie via `EventSource` with `withCredentials`)

**Events** (`data:` lines; `: ping` comments every 15s keep proxies from closing the stream)
```json
{ "table": "builds" }
```
`table` is one of `builds`, `web_deployments`, `web_deploy_runs`.
```json
{ "resync": true }
```
Sent when the backend's database listener reconnected, so changes may have been missed: refetch everything.

### `GET /api/projects/[projectId]/device-preview`
What the phone dialog shows (auth required, owner only).

**Response 200**
```json
{
  "manifestUrl": "exp://192.168.1.50:4000/api/device/proj-abc123/manifest",
  "tendrilAppUrl": "http://192.168.1.50:4000/api/device/proj-abc123/open",
  "storeOnly": ["react-native-maps"]
}
```
`manifestUrl` is the link the QR code encodes. Its host is the request's `Host` header in production and the machine's LAN IPv4 address with this server's `PORT` in development, so a phone on the same network can reach a local backend. It is `null`, with `reason`, when there is nothing to open yet: `"no_screens"` (no screen has been built; the dialog checks again every 5 s) or `"no_runtime"` (the server has no phone runtime built, `npm run device:runtime`).

`tendrilAppUrl` is set for an app Expo Go can't run: the `GET /api/device/[projectId]/open` page below. The dialog puts it in the Android QR code instead of `manifestUrl`. `storeOnly` lists added packages with native code no preview app has (the phone runs the app without them). Both are absent otherwise. `404` project not found.

### `GET /api/device/[projectId]/manifest`
**Public, unauthenticated.** What the QR code / "Enter URL manually" link in Expo Go actually
opens (`exp://<host>/api/device/[projectId]/manifest`). Reads the `expo-platform` request header
(`ios` or `android`, defaulting to `android`) and returns an Expo Updates protocol manifest
(`multipart/mixed`, a `manifest` JSON part and an empty `extensions` part). A phone whose `Accept` names
`application/expo+json` but not `multipart/mixed` (an Expo development build) gets the manifest as plain JSON.

The manifest loads the shared phone runtime: `launchAsset.url` is `GET /api/device/runtime/[version]/[platform]/…` below (key `runtime-<version>-<platform>`, so the phone downloads it once per runtime version), `assets` lists the runtime's fonts, and `extra.deviceRuntime` is `{ "modules": "<GET /api/device/[projectId]/modules URL>", "assets": "<GET /api/device/runtime/asset URL>?path=" }`.

`extra.deviceLive.url` is the `WS /api/device/[projectId]/live?runtime=<platform>` URL below, and `extra.deviceErrors.url` is the `POST /api/device/[projectId]/errors` URL.
`extra.deviceProject` is the project's id (notifications carry it, so a tap opens the right project), and `extra.tendrilApp`, only on Android and only for an app Expo Go can't run, is the oldest Tendril app version that can.
404 (plain text) when the project doesn't exist, has no built screen yet, or the server has no phone runtime.

### `GET /api/device/[projectId]/modules?platform=android|ios`
**Public, unauthenticated.** The project's code for the phone runtime: every app file compiled to CommonJS for that platform (Babel with babel-preset-expo, the worklets plugin and, when app.json turns it on, the React Compiler), plus the added packages as `_packages/<spec>.js`. `Cache-Control: no-store`.

**Response 200**: `{ "rev": "3f9c0a1b2d4e5f60", "modules": { "app/index.tsx": "\"use strict\";…", "components/Card.tsx": "…" } }`. `rev` names this exact code (a hash of the modules and app.json); the phone reports it on the live socket, and later edits are sent as the difference from it. A file that doesn't compile is served as a module that throws a `SyntaxError` naming the file. `404` `{ "error": "Project not found." }`.

### `GET /api/device/runtime/[version]/[platform]/*path`
**Public, unauthenticated.** A file of the built phone runtime (the bundle, `metadata.json`, its fonts). Cached for a year (`immutable`): a new runtime has a new version. The bundle is sent gzip-encoded when the phone accepts it. `404` for a version that isn't current or a path outside the runtime.

### `GET /api/device/runtime/asset?path=<package path>`
**Public, unauthenticated.** An image or font file from the shared Expo dependencies (`node_modules`), for an app that imports one directly from a package. Only `ttf`, `otf`, `png`, `jpg`, `jpeg`, `gif` and `webp`; cached for a day. `404` for anything else or a path outside `node_modules`.

### `GET /api/device/[projectId]/open`
**Public, unauthenticated.** The HTML page an Android phone's camera opens for an app Expo Go can't run: **Open in Tendril** (an `intent:` link to the manifest above) and **Get the Tendril app**. A phone without the Tendril app comes back with `?missing=1`, which says to get it first. An iPhone is told it needs an Android phone. `404` (plain text) for an unknown project.

### `GET /api/device/tendril-shell/manifest`
**Public, unauthenticated.** The manifest of the Tendril app's home screen (an Expo Router app from `backend/tendril-shell/`, published with `npm run tendril-app -- --publish-shell`): the same Expo Updates manifest a project gets, for Android, with no live-preview or error-report addresses. The installed app opens it on every start. `404` before the first publish.

### `GET /api/device/tendril-app`
**Public, unauthenticated.** `302` to a one-hour signed link to the current Tendril app (APK). The address never changes; the file is uploaded with `npm run tendril-app -- --upload <apk>`.

### `GET /api/device/tendril-app/latest`
**Public, unauthenticated.** What an installed Tendril app downloads to update itself (version 4 and later): the build projects ask for (`TENDRIL_APP.version`), the same file `GET /api/device/tendril-app` serves, and the SHA-256 that `--upload` wrote next to it. The app checks the hash before it hands the file to Android's installer.

- `200` `{ "version": 4, "url": "<one-hour signed link>", "sha256": "<hex>" }`
- `404` `{ "error": "No Tendril app build is uploaded for this version yet." }`: that build has no checksum file yet.

### `POST /api/device/[projectId]/errors`
**Auth**: none (Expo Go can't send a login; the project id is the address, like the manifest). Where the phone preview reports an uncaught error. Mounted ahead of the global JSON parser with its own 16 KB limit (`413` above it).

**Request**: `{ "message": "x is not a function", "stack"?: string, "source"?: "global" | "react" | "promise", "fatal"?: boolean, "platform"?: "ios" | "android", "device"?: { "width": 360, "height": 800, "fontScale": 1.3, "osVersion"?: "14", "model"?: "Pixel 7" } }`. The message is cut to 500 characters and the stack to 4000. Anything else is replaced by a safe default; a `device` without a usable size or text scale is dropped (the report is still stored). `"promise"` is a rejection nobody handled. The latest `device` of an error is kept (`device_errors.device`).

**Response**: `204` stored. `400` not an error report (no message). `404` unknown project, or more than 60 reports a minute for it (in memory, per server process). Reports of the same error (same message and same function, not the line, so an edit doesn't make a new one) add to one row's `count`; at most 50 distinct errors are kept per project, the least recently seen going first. The phone sends each distinct error once and at most 20 a session.

### `GET /api/projects/[projectId]/device-phone`
**Auth**: required; owner only. The phone that has the project open in Expo Go right now (it describes itself when its live socket opens; kept in memory while it stays connected, the most recent one if several), so the preview can offer its size.

**Response 200**: `{ "phone": { "platform": "android", "width": 411, "height": 914, "insets": { "top": 36, "bottom": 24 }, "fontScale": 1.15, "osVersion": "14", "model": "Pixel 8" } | null }`

### `GET /api/projects/[projectId]/device-errors`
**Auth**: required; owner only. The project's errors, most recently seen first. An error a fix has changed code for (`fixed_at`) is left out until the phone reports it again, which also keeps its `fixAttempts`.

**Response 200**: `{ "errors": [ { "id": 3, "message": "...", "stack": "..." | null, "source": "global", "fatal": true, "platform": "android", "device": { "width": 360, "height": 800, "fontScale": 1.3, "osVersion": "14", "model": "Pixel 7" } | null, "count": 4, "fixAttempts": 0, "fixNote": null, "firstSeenAt": "2026-12-10T08:00:00.000Z", "lastSeenAt": "2026-12-10T08:05:00.000Z" } ] }`

### `POST /api/projects/[projectId]/device-errors/[errorId]/fix`
**Auth**: required; owner only; origin guard + JSON. "Fix this error": finds the file the error most likely came from (a phone's stack points into the bundle, so it searches the app's source for what the message and stack name), then runs the same repair as `POST /repair` (free, gated by parse/policy/tsc/render). The repair is told which phone the error came from ("Reported by a phone: 360×800 Android 14, large text."). At most 2 tries per error, counted in `fixAttempts`.

**Response 200**: `{ "fixed": true, "path": "app/error-test.tsx", "code": "...", "screenId"?: "...", "messages": [...] }`, or `{ "fixed": false, "reason": "gave_up" | "not_found" | "stuck" | "no_change", "messages": [...] }`: `gave_up` once 2 tries are used (the model is not called), `not_found` when no file matches (not counted), `stuck` when the agent could not make a change that passes the gates (its explanation is the chat reply), `no_change` when it found nothing to change. `messages` are the two chat messages saved for the outcome (the person's "Fix this error from my phone: …" and the assistant's answer), so they are also there after a reload. `404` unknown error or not the owner's, `409` the agent is busy (not counted), `400` bad id, `500` repair failed.

### `DELETE /api/projects/[projectId]/device-errors`
**Auth**: required; owner only; origin guard. Clears every reported error, or one with `?id=3`. **Response 200** `{ "ok": true }`.

### `WS /api/device/[projectId]/live?runtime=android|ios`
**Public, unauthenticated** WebSocket the phone runtime connects to. `runtime` (required) is the platform whose code the phone runs; without it, or on any other path, the upgrade is refused.

The phone sends `{"type": "device", "platform", "width", "height", "insets", "fontScale", "osVersion", "model"}` when it opens (see `GET .../device-phone`), and `{"type": "have", "rev": "<revision>"}` after it loads the modules and every time the socket reopens. The server answers `have` with whatever takes the phone from that revision to the current one, if anything, and later sends each edit the same way:

- `{"type": "modules", "rev": "<new revision>", "changed": { "<path>": "<code>" }, "removed": ["<path>"] }`: swap these in place (React Refresh keeps state).
- `{"type": "reload"}`: load the app again. Sent when a screen was added or removed, app.json changed, or the phone's revision is one the server doesn't have (it restarted with different code, or the phone is more than 64 revisions behind).

---

## Export

### `GET /api/projects/[projectId]/export/zip`
Download the full project as a standalone, runnable Expo project in a `.zip` archive.

- **Auth**: required (401 if signed out, 404 if project not owned)
- **Response 200**: Binary zip stream with headers:
  - `Content-Type: application/zip`
  - `Content-Disposition: attachment; filename="<project-slug>.zip"`
  - `Cache-Control: no-store`
- **Error 409** `{ "error": "Build the app before exporting or publishing it." }`: the project has no app files yet (its plan was never approved and built). The same 409 comes from `GET/POST .../github*`, `POST .../publish`, `POST .../builds/:buildId/retry` and `POST .../publish/web`; the publish routes check it before creating a build or deployment row. The workspace header disables Export and Publish until a screen has been built.
- **Store settings** (icon, splash, name, permission texts) are applied to `app.json`, and the images are included under `assets/store/` (see "Store settings").
- **`.tendril/project.json`** (apps with a manifest) carries the manifest, theme, data model and the files Tendril owns, so the repo or ZIP can be imported back as a project (see `POST /api/projects/import/github`). Every export, GitHub push and publish includes it.
- **Connected apps generated since the state-management redesign**: the stored project already has
  `lib/api.ts`/`lib/api-config.ts` and screens calling the REST routes above (connecting a backend
  converts them -- see `docs/architecture.md` §6), so the zip just contains those files as stored;
  nothing is swapped at export time. It still includes the provider's self-host files: `server/`
  (a self-host server answering the same REST routes, `self-host-files.ts`), `server/.env.example`,
  `.env.example` and a README section with step-by-step instructions for running either way.
- **Connected apps generated before the redesign**: if the project still carries a legacy
  `lib/backend/index.ts` and its backend is connected (any provider), `lib/backend/index.ts` is
  swapped at export time for the one that calls the legacy `/api/app-runtime/[projectId]/data`
  route (with `lib/backend/config.ts` holding the endpoint and app key); the zip gets the same
  self-host files as above. `GET/POST /api/projects/[projectId]/github*` export the same file set
  either way.

---

## GitHub Export

### `GET /api/github/connect`
Initiate GitHub OAuth flow with `repo` scope. Sets signed `gh_connect` state cookie and redirects to GitHub.

- **Auth**: required
- **Query**: `?projectId=<projectId>&reconnect=1&from=integrations`. `projectId` is optional: with one (it must be the caller's project, else `404`), the flow returns to that project's workspace; without, it returns to `/integrations` when `from=integrations` (the Integrations page) and to `/` otherwise (the home page's import).
- **Response 303**: Redirects to `https://github.com/login/oauth/authorize?...`. Without `reconnect=1`, an account that is already connected with every required scope skips GitHub and redirects straight back with `?github=connected` (to `/workspace/<projectId>`, `/integrations` or `/`). If the server has no GitHub OAuth app configured it redirects to `?github=error&reason=not_configured`.

### `GET /api/github/callback`
GitHub OAuth callback handler. Verifies state against `gh_connect` cookie, exchanges code for token, fetches user profile, and stores encrypted token in `github_connections`.

- **Query**: `?code=<code>&state=<state>` (or `?error=access_denied&state=...`)
- **Response 303**: Redirects to `/workspace/<projectId>?github=connected` (`/integrations` or `/` when the flow started without a project), or `?github=error&reason=denied|expired|not_configured|failed` (`denied` = the user cancelled, `expired` = a stale code, `not_configured` = bad client credentials). Redirects to `/` when the caller isn't signed in and to `/?github=expired` when the state cookie is missing, expired or for another user.

### `GET /api/github/status`
Check whether GitHub export is configured on the server and whether the current user has connected their account.

- **Auth**: optional
- **Response 200**
```json
{
  "configured": true,
  "connected": true,
  "login": "octocat"
}
```

### `GET /api/github/repos`
List repositories accessible to the connected GitHub user for the repository picker.

- **Auth**: required (401 if signed out or token revoked/expired)
- **Response 200**
```json
{
  "repos": [
    {
      "id": 123456,
      "name": "my-mobile-app",
      "full_name": "octocat/my-mobile-app",
      "owner": { "login": "octocat" },
      "private": true,
      "default_branch": "main",
      "html_url": "https://github.com/octocat/my-mobile-app"
    }
  ]
}
```
- **Error 401** (never connected, or GitHub rejected the stored token, which is then marked revoked)
```json
{ "error": "reconnect" }
```
- **Error 403** `{ "error": "rate_limited", "message": "..." }` when GitHub's API rate limit is hit.

### `GET /api/projects/[projectId]/github`
Fetch current GitHub repository linkage and server-computed suggested commit message for a project.

- **Auth**: required (401 if signed out, 404 if project not found)
- **Response 200**
```json
{
  "link": {
    "projectId": "proj-123",
    "userId": "usr_abc",
    "repoOwner": "octocat",
    "repoName": "my-mobile-app",
    "lastBranch": "main",
    "lastCommitSha": "6dcb09b5b57875f334f61aebed695e2e4193db5e",
    "updatedAt": "2026-11-19T12:00:00.000Z"
  },
  "suggestedMessage": "Update my-mobile-app: 24 files"
}
```
If unlinked: `"link": null`, `"suggestedMessage": "Export my-mobile-app: 24 files"`.

### `POST /api/projects/[projectId]/github/push`
Push full project to GitHub, streaming real-time SSE progress events.

- **Auth**: required (401 if signed out, 404 if project not found, 409 `{ "error": "not_connected", "message": "GitHub account not connected." }` if GitHub not connected, 400 for an invalid `target`: unknown `kind`, or a missing `name` / `owner`)
- **Headers**: `Content-Type: application/json`
- **Defaults**: `branch` defaults to `{ "mode": "existing" }` (the repo's default or last-used branch); `message` defaults to `"Update from Tendril"`; `overwrite` defaults to `false`. The pushed files are the same set as the ZIP export (`selfHost: true`), and the repo link (`project_github_links`) is saved after a successful push.
- **What a push touches**: it builds on the branch's current files, so anything Tendril doesn't own (the creator's workflows, docs, other files) survives. It writes the app's files, deletes app source (`app/`, `components/`, `hooks/`, `lib/`, `stores/`) the app no longer has, and leaves a README that already exists on the repo alone (only the first push writes one).
- **Conflicts**: pushing to the linked branch is refused when files the push would overwrite or delete (the app's source and the config it writes) changed on the repo since Tendril's last push (`lastCommitSha`). Changes to `package.json`, `package-lock.json` and `.github/` never count: the build workflow commits those itself. Send `"overwrite": true` to push anyway, or `POST .../github/pull` to take the changes first. Pushing to a new branch isn't checked. Publishing a build, web deploy or update pushes the same way and is refused with `409 remote_diverged` (see `POST .../publish`).
- **Request (Create New Repo)**
```json
{
  "target": { "kind": "create", "name": "my-new-app", "private": true },
  "branch": { "mode": "existing" },
  "message": "Export my-new-app: 24 files"
}
```
- **Request (Existing Linked Repo / New Branch)**
```json
{
  "target": { "kind": "existing", "owner": "octocat", "name": "my-mobile-app" },
  "branch": { "mode": "new", "name": "export-20261119-1400" },
  "message": "Add authentication screen"
}
```
- **Response 200**: `text/event-stream; charset=utf-8`
  - Step progress: `data: {"type":"step","step":"resolving-repo"}\n\n`
    (Steps: `resolving-repo` → `reading-branch` → `building-tree` → `committing` → `updating-branch`)
  - Done:
    ```json
    data: {
      "type": "done",
      "owner": "octocat",
      "name": "my-new-app",
      "branch": "main",
      "commitSha": "6dcb09b5b57875f334f61aebed695e2e4193db5e",
      "htmlUrl": "https://github.com/octocat/my-new-app/commit/6dcb09b5b57875f334f61aebed695e2e4193db5e"
    }
    ```
  - Error:
    ```json
    data: { "type": "error", "code": "name_conflict", "message": "Repository name already exists" }
    ```
  - Conflict: nothing is pushed, and `files` lists the repo's changed files (empty when Tendril's last commit no longer exists, so what changed can't be told):
    ```json
    data: { "type": "error", "code": "remote_diverged", "message": "The repository has changes that aren't in Tendril yet: app/home.tsx. Pull them in, or overwrite them.", "files": ["app/home.tsx"] }
    ```

### `POST /api/projects/import/github`
Creates a new project from a repository Tendril exported (`.tendril/project.json` at its root). Repositories Tendril didn't export are refused for now.

- **Auth**: required. Origin + JSON guard. No credits are used (no AI is involved).
- **Request**
```json
{ "repo": "octocat/my-app", "branch": "main" }
```
`repo` is `owner/name` or a github.com URL; `branch` is optional (the repo's default branch).
- **What is imported**: the app's source files (screens, components, hooks, lib, stores) come from the repo's own files, so edits made on GitHub come along. The manifest, theme, data model and the files Tendril owns (config, layouts, per-project modules) come from `.tendril/project.json`. The result goes through the same checks as an AI build (parse, policy, type-check, render) before anything is created. The project starts at version 1 ("Imported from GitHub @ <sha>"), linked to the repo and branch, with the head commit as its push baseline. Store settings (icon, privacy URL, permission texts) and backend connections are not imported.
- **Response 200**: `{ "projectId": "proj-1733400000000-a1b2c3" }`
- **Errors** (`{ "error": "<code>", "message": "..." }`): `400 invalid_repo`, `409 not_connected`, `401 auth_expired`, `404 repo_not_found`, `404 branch_missing`, `422 not_tendril_repo`, `422 invalid_project_file` (not valid JSON, a different version, an invalid manifest, theme or data model, or an unsafe path), `422 unsupported_backend` (the app was connected to a backend), `422 import_rejected` (a manifest screen's file is missing, a source file is binary or over 200 KB, or the checks failed; the message carries the diagnostics), `413 too_many_files` (over 300 source files).

### `POST /api/projects/[projectId]/github/pull`
Brings edits made on the linked repo back into the project as a new version.

- **Auth**: required, owner only. Origin guard.
- **What comes across**: changes to the app's source files since Tendril's last push or pull (screens, components, hooks, lib, stores; not the compiler-owned `app/index.tsx` and layouts, kit, theme, config or `package.json`). Changes to other files are reported as `skipped`. The changes are applied as an AI edit would be and go through the same checks (parse, policy, type-check, render); if any check fails, nothing is pulled and the diagnostics are returned.
- **Response 200** (`GithubPullResult`)
```json
{ "status": "pulled", "version": 12, "changed": ["app/home.tsx", "components/Card.tsx"], "skipped": ["docs/notes.md"] }
```
`status` is `up_to_date` (the repo is where Tendril left it), `no_app_changes` (the repo moved, but only files Tendril doesn't pull changed; `{ "status": "no_app_changes", "skipped": [...] }`, and the baseline moves forward) or `pulled`. A pull is recorded as a version labelled "Pulled from GitHub @ <sha>", and the push baseline (`lastCommitSha`) moves to the repo's head.
- **Errors** (`{ "error": "<code>", "message": "..." }`): `409 not_connected`, `409 not_linked`, `409 no_baseline` (push first), `409 run_active` (the agent is working), `409 branch_missing`, `409 history_changed` (Tendril's last push is no longer in the repo), `401 auth_expired`, `413 too_many_changes` (over 50 app files), `422 pull_rejected` (a binary or over 200 KB file, or the checks failed; the message carries the diagnostics).

---

## Auth

### `GET /api/auth/session`
Current session, if any.

**Response 200**
```json
{ "user": { "id": "usr_123", "name": "Pranav", "email": "p@example.com" } }
```
Signed out: `{ "user": null }` (an unknown or expired token also clears the cookie). If the session lookup itself fails: `503 { "user": null }`.

### `POST /api/auth/sign-in`
**Sample request**
```json
{ "email": "pranav@example.com", "password": "hunter2" }
```
**Response 200**: `{ "user": { ... } }`, sets the session cookie.
**Error 400**
```json
{ "error": "Check the highlighted fields", "fieldErrors": { "email": "Enter a valid email." } }
```
**Error 4xx from the sign-in service** (wrong password, and so on): `{ "error": "<message>", "code": "<provider error code>" }`, with the service's own status. 5xx messages are replaced by a generic one; an unreachable service answers `503`.

### `POST /api/auth/sign-up`
**Sample request**
```json
{ "name": "Pranav Bakale", "email": "pranav@example.com", "password": "hunter2" }
```
**Response 200**: `{ "user": { ... } }`, sets the session cookie.
**Response 202** `{ "confirmationSent": true }`: the account was created but "Confirm email" is on in Supabase Auth, so no one is signed in until the emailed link is followed. No credits are granted until the first sign-in.
**Error 429** `{ "error": "Too many accounts created from your network. Try again in an hour." }`: more than 5 sign-ups from one IP in an hour (counted in the server's memory).
**Error 403** `{ "error": "Temporary email addresses can't be used. ..." }` when the sign-in would create an account for a disposable-email domain (`isDisposableEmail`, `shared/auth-validation.ts`); an existing account is never affected. `GET /api/auth/session` answers `{ "user": null }` for such a token.
**Error 400** (same `fieldErrors` shape as sign-in, validated by `shared/auth-validation.ts`; also `name`, and an `email` error for a disposable-email domain) and **4xx/5xx from the sign-up service** (same mapping as sign-in; e.g. the email is already registered).
**Error 500** (partial failure)
```json
{ "error": "Your account was created, but we couldn't finish setting it up. Please sign in." }
```

### `GET /api/auth/google`
**Auth**: none. **Response 302** to Supabase's Google authorize URL (PKCE: it carries the S256 challenge of a fresh verifier), which returns the browser to the frontend's `/auth/callback` page with a one-time `code` in the query. The verifier is set as the `oauth_verifier` cookie (httpOnly, path `/api/auth`, 10 minutes). The callback page then calls `POST /api/auth/oauth`.

### `GET /api/auth/github`
Same as `GET /api/auth/google`, for GitHub. An account with no verified email address comes back from `POST /api/auth/oauth` as `400` "Your account has no verified email address...".

### `POST /api/auth/oauth`
Redeems the code from the Google/GitHub redirect, together with the `oauth_verifier` cookie this browser received from `GET /api/auth/google`, for our own session (the same cookie as a password sign-in). Origin + JSON guard. The verifier cookie is cleared on every attempt, so a code made in another browser (login CSRF) can't be redeemed here. **Error 429** `{ "error": "Too many accounts created from your network. Try again in an hour." }` when this would create a new account and the caller's IP already created 5 in the last hour (in-memory, per server process; returning users are never refused).

**Sample request**
```json
{ "code": "<code from the URL query>" }
```
**Response 200**: `{ "user": { ... } }`, sets the session cookie. The first sign-in creates the user with the free credits.
**Error 400** `{ "error": "Sign-in didn't complete. Try again." }` (missing or over-long code, or no `oauth_verifier` cookie). **4xx/5xx from the identity service** with the same mapping as sign-in (a forged, expired or already-used code, or one paired with another flow's verifier, is `400`).

### `POST /api/auth/forgot`
Emails a password-reset link. Origin + JSON guard. Same PKCE shape as the social sign-ins: the backend makes a verifier, keeps it in the `reset_verifier` cookie (httpOnly, path `/api/auth`, 1 hour) and sends only its S256 challenge, so the link works only in the browser that asked for it. The link returns to the frontend's `/auth/reset` page with a one-time `code` in the query. Asking again replaces the verifier, so only the newest link works.

**Sample request**
```json
{ "email": "pranav@example.com" }
```
**Response 200** `{ "ok": true }` for any well-formed address, whether or not it has an account (a 4xx from Supabase is swallowed so the answer never reveals that). More than 3 requests per address per hour also answer `200` but send nothing.
**Error 400** `{ "error": "Check the highlighted fields", "fieldErrors": { "email": "..." } }`. **Error 429** more than 10 requests from one IP in an hour (counted in the server's memory). **503/502** when the sign-in service is down or fails (5xx), so the person isn't told an email went out when it didn't.

### `POST /api/auth/reset`
Sets the new password and signs the person in. Origin + JSON guard. The `reset_verifier` cookie is cleared on every attempt that gets past the password check, so a link gets one try; a weak password is refused first and leaves the cookie, so they can correct it. On success every older session of that user is deleted (`user_sessions`), then a fresh one is issued (the same cookie as a password sign-in).

**Sample request**
```json
{ "code": "<code from the URL query>", "password": "a-new-password" }
```
**Response 200**: `{ "user": { ... } }`, sets the session cookie.
**Error 400** `{ "error": "Check the highlighted fields", "fieldErrors": { "password": "Use at least 8 characters" } }`, or `{ "error": "This reset link can't be used here. ..." }` (missing/over-long code, or no `reset_verifier` cookie: the link was opened in another browser). **4xx/5xx from the identity service** with the same mapping as sign-in (an expired, used or foreign code is `400`).

### `POST /api/auth/sign-out`
**Request**: none. **Response 200**: `{ "ok": true }`.

---

## Integrations

The account-level connections the Integrations page (`/integrations`) shows. Connecting still goes through each service's own route (`/api/github/connect`, `/api/backend-providers/:provider/connect`, `POST /api/expo/connect`).

### `GET /api/integrations`
**Auth**: required. Each live integration's state and the caller's projects that use it.

**Response 200**:
```json
{
  "accounts": {
    "github":   { "configured": true, "connected": true,  "account": "octocat", "projects": [{ "id": "p1", "name": "Snapshelf", "detail": "octocat/snapshelf" }] },
    "expo":     { "configured": true, "connected": true,  "account": "octo",    "projects": [{ "id": "p2", "name": "Ladle", "detail": "3 app builds" }] },
    "supabase": { "configured": true, "connected": false, "account": null,      "projects": [{ "id": "p3", "name": "Huddle", "detail": "huddle-db" }] }
  },
  "pushApps": [{ "id": "p4", "name": "Snapline", "ready": false, "detail": "Needs Firebase for Android" }]
}
```
`accounts` has `github`, `expo` and one entry per backend provider (`BACKEND_PROVIDERS`; today `supabase`). `configured` is false when the server has no OAuth app for it. `connected` means the link works: a backend provider's expired link is refreshed to find out, so one that died on the provider's side reads false (if the provider doesn't answer in 4 seconds, the stored state stands). A backend project's `detail` is its name at the provider, or "Setting up" / "Setup failed". `pushApps` lists the caller's apps that send push notifications (a collection with a `notify` rule); `ready` means a google-services.json is uploaded. Firebase is set up per app, so it has no account entry.

### `DELETE /api/integrations/:integrationId`
**Auth**: required; trusted origin. Forgets the account link for `github`, `expo` or a backend provider id (`supabase`). Projects keep what was already made with it (repos, builds, databases). **Response 200**: `{ "ok": true }`. Any other id: `404`.

---

## Credits

### `GET /api/credits/ledger`
**Auth**: required. The signed-in user's credit history, newest first (`credit_ledger`, see `docs/codebase-walkthrough.md` §16b). Paged by ledger id.

**Query**: `cursor` (optional): the `nextCursor` of the previous page; `limit` (optional, default 20, at most 50). Values that aren't positive integers are ignored.

**Response 200**
```json
{
  "entries": [
    { "id": 42, "kind": "usage", "amount": -11, "projectId": "prj_1", "projectName": "Notes", "createdAt": "2026-12-03T10:00:00.000Z" },
    { "id": 1, "kind": "signup", "amount": 30, "projectId": null, "projectName": null, "createdAt": "2026-12-01T08:00:00.000Z" }
  ],
  "nextCursor": null
}
```
`kind` is `signup`, `topup` (bonus credits are included in the amount), `usage` or `images` (AI photos: one entry for a build's seed photos once they have all rendered, with its `projectId`, or one image made in the editor, with `projectId: null`) or `app_ai` (whole credits of a generated app's Tendril AI use, with its `projectId`); `amount` is signed (negative spends). `projectName` is `null` for entries without a project and for a project that has since been deleted. `nextCursor` is `null` on the last page. **Error 401** when signed out.

### `POST /api/credits/orders`
**Auth**: required; origin + JSON guard. Creates a Razorpay order for a credit pack (`CREDIT_PACKS` in `shared/credits.ts`: `p50` ₹50 → 50 credits, `p100` ₹100 → 110, `p500` ₹500 → 600) and records it in `payment_orders`. The amount is fixed here, never taken from the browser.

**Request**: `{ "packId": "p100" }`

**Response 200**: `{ "orderId": "order_Abc123", "amountPaise": 10000, "keyId": "rzp_test_..." }`, which is what Razorpay Checkout needs. **Error 400** for an unknown pack, **502** when Razorpay refuses the order, **503** when `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` aren't set.

### `POST /api/credits/confirm`
**Auth**: required; origin + JSON guard. The browser reports a finished Checkout so credits show up at once.

**Request**: `{ "orderId": "order_Abc123", "paymentId": "pay_Xyz", "signature": "<hex>" }`, the three values Checkout returns. The signature is HMAC-SHA256 of `orderId|paymentId` with the key secret, and the order must belong to the caller.

**Response 200**: `{ "ok": true }`. Calling it again, or the webhook arriving as well, adds nothing: the unique `credit_ledger.payment_id` lets a payment credit once. **Error 400** when the signature or the order doesn't check out.

### `POST /api/payments/webhook`
**Auth**: none; Razorpay calls it. Mounted with a raw body ahead of the JSON parser, and the `X-Razorpay-Signature` header (HMAC-SHA256 of the raw body keyed with `RAZORPAY_WEBHOOK_SECRET`) is checked. Subscribe the Razorpay webhook to `payment.captured`. It credits a captured payment of one of our orders, so a payment still counts if the browser closed before confirming.

**Response 200**: `{ "ok": true }`, also for other events and for orders we didn't create (nothing is credited, and Razorpay doesn't retry). **Error 401** for a missing or wrong signature.

---

## Images (ImageKit)

Used by the canvas element editor's image section (`frontend/components/workspace/element-editor/image-section.tsx`) to generate, transform and upload the image a selected element shows. The chosen URL is then saved through `POST /api/projects/[projectId]/canvas-edit` as an `imageSrc` edit. All three routes require a signed-in user. Configuration (`backend/src/services/imagekit/index.ts`): `IMAGEKIT_PUBLIC_KEY`, `IMAGEKIT_PRIVATE_KEY`, `IMAGEKIT_URL_ENDPOINT` (the `NEXT_PUBLIC_IMAGEKIT_*` names are accepted as fallbacks). Without a private key the routes still answer, with a simulated URL instead of a real upload, so local development works without credentials.

### `POST /api/imagekit/generate`
Generates an AI image from a text prompt and hosts it on ImageKit.

- **Auth**: required; origin + JSON guard
- **Request**: `{ "prompt": string, "style"?: "photo" | "minimal3d" | "illustration" | "isometric" | "cyberpunk" | "watercolor" }`. A known `style` appends a style modifier to the prompt; an unknown one is ignored.

**Response 200**
```json
{ "ok": true, "imageUrl": "https://ik.imagekit.io/<id>/appforge/ai-generated/ai_1733000000000.jpg", "prompt": "a bowl of ramen", "creditsUsed": 3 }
```
`creditsUsed` is what the image cost the user: 1 credit when the AI gateway rendered it, as an `images` ledger entry; `0` when it came from Cloudflare's free allowance or pollinations.

**Error 400** `{ "error": "Prompt is required" }` · **Error 402** `{ "error": "You're out of credits. Add credits to generate images.", "outOfCredits": true }` when the balance is 0 or less (checked before anything is generated) · **Error 500** `{ "error": "Failed to generate AI image" }`

**Notes**: the image itself comes from Cloudflare Workers AI (FLUX.1 schnell, 1024×1024, needs `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_WORKERS_AI_TOKEN`) or from the AI gateway's `/images/generations` (`IMAGE_MODEL`, default `recraft/recraft-v4.1-flash-v2`); with both configured, production tries the gateway first and other environments try Cloudflare first, each falling back to the other. With neither it comes from pollinations.ai (free, no key). The backend downloads the bytes (60 s timeout; pollinations generates synchronously and slowly) and uploads them to `/appforge/ai-generated`, because asking ImageKit to fetch the URL itself times out. With no ImageKit credentials the pollinations URL is returned as-is.

---

### `POST /api/imagekit/transform`
Builds an ImageKit URL that applies transformations to an existing image. Nothing is uploaded or stored; it only computes a URL.

- **Auth**: required; origin + JSON guard
- **Request**: `{ "imageUrl": string, "prompt"?: string, "options"?: ImageKitTransformOptions }`
  - `prompt` is plain language, parsed into transformations: "remove background" → `e-removedotbg`, "shadow" → `e-dropshadow`, "generative fill" / "expand canvas" → `bg-genfill`, "upscale" / "enhance" → `e-upscale`, "retouch" → `e-retouch`, "grayscale" / "black and white" → `e-grayscale`, "sepia" → `e-sepia`, "blur" → `bl-6`. Anything descriptive left over (e.g. "change background to a modern kitchen") becomes `e-changebg-prompt-<text>`.
  - `options` are structured transforms: `background` (`remove` | `genfill` | a scene), `shadow`, `width`, `height`, `crop`, `quality`, `format` (`auto` | `webp` | `jpg` | `png`), `blur`, `grayscale`, `sepia`, `contrast`, `brightness`, `saturation`, `upscale`, `retouch`, `rawTransform`.

**Response 200**
```json
{
  "ok": true,
  "transformedUrl": "https://ik.imagekit.io/<id>/photo.jpg?tr=e-removedotbg:e-dropshadow",
  "appliedTransformations": ["e-removedotbg", "e-dropshadow"]
}
```

**Error 400** `{ "error": "imageUrl is required" }` · **Error 500** `{ "error": "Failed to transform image" }`

**Notes**: an existing ImageKit URL has the new steps merged into its `tr` parameter without duplicates; any other URL is routed through ImageKit's proxy form `{endpoint}/tr:{steps}/{host/path}`; a path without a scheme is treated as a path on the configured endpoint.

---

### `POST /api/imagekit/upload`
Uploads an image to ImageKit (`/appforge/user-uploads`, tags `appforge`, `user-upload`).

- **Auth**: required (no origin/JSON guard, since the body is usually multipart)
- **Request**: either `multipart/form-data` with a single `file` field (up to 12 MB), or JSON `{ "file": string (base64 data or an http(s) URL), "fileName"?: string }`

**Response 200**
```json
{ "ok": true, "url": "https://ik.imagekit.io/<id>/appforge/user-uploads/photo_x1.jpg", "fileId": "6521...", "name": "photo_x1.jpg" }
```

**Error 400** `{ "error": "File data or URL is required" }` · **Error 500** `{ "error": "Failed to upload image" }`

---

## Health

### `GET /health`
Liveness probe for the backend process (not under `/api`). Answers without touching the database.

- **Auth**: none

**Response 200**
```json
{ "ok": true }
```

---

## Internal / webhook

### `GET /api/app-files/[projectId]/[...key]`
Serves a stored asset (image, etc.) by key, scoped to a project.

- **Auth**: none — relies on an unguessable key plus the backend lookup
- **Response**: raw file bytes, `content-type` set from the asset, with
  `cache-control: private, max-age=86400, immutable` and a strict
  `content-security-policy: default-src 'none'; sandbox`

**Error 404** (plain text, not JSON): `Not found`

---

## Store settings

Applied to every export (ZIP, GitHub push, native and web publish). Owner only (`404` otherwise).

### `GET /api/projects/[projectId]/store-settings`
**Auth**: required. Creates the project's bundle ID on first call if it has none (see `docs/codebase-walkthrough.md` §11).

**Response 200** (`StoreSettingsView` in `shared/api-types.ts`)
```json
{
  "displayName": null,
  "appName": "Pocket Notes",
  "privacyUrl": null,
  "supportUrl": null,
  "ascAppId": null,
  "splashBackground": "#1A1A2E",
  "permissionText": { "photos": "Pick a cover photo for a note." },
  "iconUrl": "https://<signed S3 URL, 10 minutes>",
  "splashUrl": null,
  "bundleId": "com.pranavb.pocketnotes",
  "bundleIdLocked": false,
  "permissions": [{ "id": "photos", "label": "Photo library", "hint": "Pick a photo for your profile." }, { "id": "camera", "label": "Camera", "hint": "Take a photo of your receipt." }],
  "push": null,
  "readiness": [
    { "id": "privacy", "level": "warn", "message": "No privacy policy URL: both app stores ask for one in the listing." },
    { "id": "permission:camera", "level": "warn", "message": "Camera: explain why the app needs it, ..." }
  ]
}
```
`permissions` lists only what the app's config plugins ask for. `readiness` items are warnings for a build; a store submission is refused while the `privacy`, `icon`, `bundleId` or `deleteAccount` item is present (`deleteAccount` is the one `error`-level item: the app has accounts but no screen calls `deleteAccount`, which Apple 5.1.1(v) rejects). Other source-based warnings: `signOut` (accounts, but no screen calls `signOut`), `deadButtons`, `ugcModeration`, `unusedPlugin:<package>`, `missingPlugin:<package>` (`submitBlockers` in `shared/app-project/store-readiness.ts`). `ascAppId` is saved by the first iOS submission.

`push` is `null` unless the app has push rules (`notify` on a collection). Then:
```json
{
  "rules": ["When someone adds to likes, the photo's owner gets “someone liked your photo”."],
  "packageName": "com.pranavb.photos",
  "firebaseProject": "photo-share-1a2b",
  "firebaseProblem": null
}
```
`firebaseProject` comes from the uploaded google-services.json (`null` when none is uploaded). `firebaseProblem` says why the file no longer fits, e.g. the bundle ID changed since the upload. Such an app also gets the readiness warnings `pushBackend` (not connected to Supabase directly) and `pushFirebase` (no fitting Firebase file); neither blocks a submission.

### `PUT /api/projects/[projectId]/store-settings`
**Auth**: required. Origin + JSON guard. Omitted fields stay as they are; an empty string clears a text field.

**Sample request**
```json
{ "displayName": "Pocket Notes", "privacyUrl": "https://example.com/privacy", "supportUrl": "", "splashBackground": "#1A1A2E", "permissionText": { "photos": "Pick a cover photo." }, "bundleId": "com.pranavb.notes" }
```
`googleServices` (the text of google-services.json, `""` removes it) is sent on its own by the push section. Exports then carry the file and set `expo.android.googleServicesFile`.

**Response 200**: the updated `StoreSettingsView`. **Error 400** `{ "error": "<message>" }`: a URL that isn't `https://`, a colour that isn't `#RRGGBB`, a name over 30 characters, a permission text over 300 characters, an unknown permission id, an invalid bundle ID, or a `googleServices` that isn't google-services.json or has no Android app with the project's package. **Error 409**: the bundle ID is locked (a native build has succeeded) or another project uses it. A refused bundle ID saves nothing.

### `POST /api/projects/[projectId]/store-settings/icon` and `.../splash`
**Auth**: required. Origin guard. `multipart/form-data` with one `file` (PNG, at most 5 MB). The icon must be exactly 1024×1024.

**Response 200** `{ "settings": StoreSettingsView, "warning": "This icon has an alpha channel. ..." | null }`: the warning is set for an icon PNG with an alpha channel (the App Store rejects transparent icons; an RGBA file can still be fully opaque, so it isn't refused). **Error 400**: no file, not a PNG, or an icon of the wrong size. **Error 413**: over 5 MB.

### `POST /api/projects/[projectId]/store-settings/test-push`
**Auth**: required, owner only. Origin guard. No body. Sends "Test from Tendril" through Expo to every phone of the published app (its EAS project) signed in to an app account with the creator's email, then reads Expo's receipts about 5 seconds later.

**Response 200** `{ "sent": 1 }`. **Error 409** `{ "error": "<what to do>" }`: no Android build yet, the app isn't on Supabase directly, the push tables aren't in its database yet, no such phone, or Expo or Firebase refused the push (`InvalidCredentials`: no Firebase key on Expo; `MismatchSenderId`: the key and google-services.json come from different Firebase projects; `DeviceNotRegistered`). **Error 502**: Expo's push service didn't answer.

---

## Publish / EAS Builds

### `GET /api/projects/[projectId]/security-report`
**Auth**: required, owner only. What a connected app's access rules expose (L3.2). For an app that is not connected to a backend: `{ "connected": false, "collections": [], "issues": [] }`.
```json
{
  "connected": true,
  "collections": [{ "name": "tags", "read": "public", "create": "public", "update": "public", "delete": "public" }],
  "issues": [
    { "id": "publicWrite:tags", "collection": "tags", "message": "Anyone, even signed out, can edit records in \"Tags\". Set update and delete to the owner." }
  ]
}
```
Advice only; it never blocks a publish. Issue ids: `publicWrite:<collection>` (public edit/delete in an app with accounts), `publicPersonal:<collection>` (a publicly readable collection with an email/phone/address/password/token-like field), `publicCreate:<collection>` (public create in an app with accounts), `openRole:<collection>:<role>` (a role anyone may choose can edit or delete other people's records), `noAccounts` (no sign-in, everyone shares one data set).

### `POST /api/projects/[projectId]/publish`
Initiates a new native build (`.aab` / `.apk` / `.ipa`) for an Expo project. Pushes the project files and build configurations (`eas.json`, `.github/workflows/eas-build.yml`, `.github/scripts/report-build.js`) to the user's connected GitHub repository, registers secrets (`EXPO_TOKEN`, and `PUBLISH_WEBHOOK_SECRET` set to the project's derived webhook key, never the server's secret) via sealed box encryption, and triggers `workflow_dispatch`.

- **Auth**: required (user must own project)
- **CSRF guard**: required (`requireTrustedOriginJson`)
- **Prerequisites**: project must be pushed to GitHub (`not_linked` 409), GitHub must be connected (`github_not_connected` 409) with the `workflow` scope (`github_workflow_scope_missing` 409: reconnect in the Push dialog), Expo PAT must be connected (`expo_not_connected` 409).
- **Concurrency**: rejected if an in-progress build exists for `(projectId, platform, format)` (`build_in_progress` 409).
- **Validation**: `platform` is `android` or `ios`; `format` is `apk` or `aab` for Android and `ipa` for iOS; `version` is a semver string (`1.0.0`, pre-release and build suffixes allowed).
- **Error shape**: failures here use the coded form `{ "error": "<code>", "message": "<readable text>" }` (see the convention at the top), shown below by `error` alone.

**Sample request**
```json
{
  "platform": "android",
  "format": "apk",
  "version": "1.0.0"
}
```

**Response 200** (the GitHub dispatch has already been made when this returns; the build then moves through `queued` → `dispatching` → `building` → `ready` / `failed`, reported by the webhook)
```json
{
  "ok": true,
  "buildId": "98765432-abcd-ef01-2345-6789abcdef01"
}
```

**Errors**
- `400 {"error": "invalid_platform" | "invalid_format" | "invalid_version"}`
- `404 {"error": "Project not found."}` (an error with a status but no code is just `{ "error": "<message>" }`)
- `409 {"error": "not_linked" | "github_not_connected" | "github_workflow_scope_missing" | "expo_not_connected" | "build_in_progress"}`
- `409 {"error": "remote_diverged", "message": "..."}`: the repo has edits to the app's files that a publish would overwrite (the build is marked failed with the same message); pull them in or overwrite them from the Push dialog, then publish again. Applies to web deploys and updates too.
- `401 {"error": "github_auth_expired"}` (GitHub rejected the token; it is marked revoked)
- `502 {"error": "github_not_found" | "github_error"}` (usually a token missing `workflow` scope), `500 {"error": "publish_failed"}`

---

### `GET /api/projects/[projectId]/builds`
Lists all build attempts for a project, ordered latest first. Refetched by `PublishDialog` whenever `GET /api/projects/[projectId]/status-stream` reports a change.

- **Auth**: required (user must own project; `404` for any other project)

**Response 200**
```json
{
  "builds": [
    {
      "id": "bld_123",
      "projectId": "proj_abc",
      "userId": "usr_xyz",
      "platform": "android",
      "format": "apk",
      "version": "1.0.0",
      "status": "ready",
      "repoOwner": "alice",
      "repoName": "my-app",
      "workflowRunId": "12345678",
      "workflowRunUrl": "https://github.com/alice/my-app/actions/runs/12345678",
      "easBuildId": "eas-build-uuid",
      "artifactUrl": "https://expo.dev/artifacts/eas/abc.apk",
      "error": null,
      "needsIosCredentials": 0,
      "createdAt": "2026-11-20T12:00:00.000Z",
      "dispatchedAt": "2026-11-20T12:00:05.000Z",
      "finishedAt": "2026-11-20T12:04:30.000Z"
    }
  ]
}
```

---

### `POST /api/projects/[projectId]/builds/[buildId]/retry`
Retries a failed build by inserting a **new** build row (preserving historical failed records) and re-running the publish pipeline with the previous target platform, format, and version.

- **Auth**: required (user must own project)
- **CSRF guard**: required (`requireTrustedOriginJson`)

**Response 200**
```json
{
  "ok": true,
  "buildId": "new-retry-uuid"
}
```

**Errors**
- `404 {"error": "not_found", "message": "Build not found."}` (also when the build belongs to a different project)
- `409 {"error": "conflict", "message": "Only failed builds can be retried."}`
- `409 {"error": "not_linked" | "github_not_connected" | "expo_not_connected" | "build_in_progress"}`

---

### `POST /api/projects/[projectId]/builds/[buildId]/stop`
Marks a build that is still `queued`, `dispatching` or `building` as `failed` with `"Stopped by you."`, which frees the platform/format slot so a new build (or **Retry**) can start. It also asks GitHub to cancel the build's Actions run (best effort: a run that already ended, or a GitHub error, is ignored and the answer is still `200`). An EAS build already handed to Expo keeps going on Expo's servers. A late report from the run is ignored once the build has finished.

- **Auth**: required (user must own project)
- **CSRF guard**: required (`requireTrustedOriginJson`)

**Response 200**: `{ "ok": true }`

**Errors**: `404` build not found for this project, `409` (`not_running`) when the build already finished.

---

### `POST /api/publish/webhook`
Webhook called by the GitHub Actions runner (`.github/scripts/report-build.js`) upon completion or failure of an EAS build.

- **Auth**: verified via Stripe-style HMAC-SHA256 signature in `x-publish-signature: t=<timestamp>,v1=<hmac>` header. The key is derived per project from `PUBLISH_WEBHOOK_SECRET` (`HMAC(secret, "publish-webhook:<projectId>")`) and is the value stored as the repo's `PUBLISH_WEBHOOK_SECRET` Actions secret, so a signature only authenticates events for the project that owns the build/run. A missing signature, an unknown id and a bad signature all answer `401`. No user session.
- **Idempotent**: always returns 200 if the build was already marked terminal (`ready` or `failed`).

`status` is `ready` only with an `artifactUrl`; anything else (including `ready` with no artifact) marks the build `failed` with `error` or a default message. `easProjectId` / `expoOwner`, when present, are saved on the project's app identity.

**Sample request**
```json
{
  "buildId": "bld_123",
  "status": "ready",
  "easBuildId": "eas-build-uuid",
  "artifactUrl": "https://expo.dev/artifacts/eas/abc.apk",
  "error": null,
  "needsIosCredentials": 0,
  "workflowRunUrl": "https://github.com/alice/my-app/actions/runs/12345678",
  "easProjectId": "eas-project-uuid",
  "expoOwner": "alice"
}
```

**Response 200** — `{ "ok": true, "status": "ready" | "failed" }`, or `{ "ok": true, "alreadyFinished": true }` for a build that was already terminal.
```json
{
  "ok": true,
  "status": "ready"
}
```

**Errors**
- `400 {"error": "Missing buildId" | "Invalid JSON body"}`
- `401 {"error": "Invalid webhook signature"}`
- `404 {"error": "Build not found"}`

---

### `POST /api/projects/[projectId]/publish/web`
Initiates a new web deployment to Expo EAS Hosting for an Expo project. Pushes the project files and web deploy configurations (`eas.json`, `.github/workflows/eas-web-deploy.yml`, `.github/scripts/report-web-deploy.js`) to the user's connected GitHub repository, registers secrets (`EXPO_TOKEN`, and `PUBLISH_WEBHOOK_SECRET` set to the project's derived webhook key), and triggers `workflow_dispatch`.

- **Auth**: required (user must own project)
- **CSRF guard**: required (`requireTrustedOriginJson`)
- **Prerequisites**: project must be pushed to GitHub (`not_linked` 409), GitHub must be connected with `workflow` scope (`github_not_connected` / `github_workflow_scope_missing` 409), Expo PAT must be connected (`expo_not_connected` 409).
- **Concurrency**: rejected if an in-progress web deployment exists (`deploy_in_progress` 409).

**Sample request**
`POST /api/projects/[projectId]/publish/web` (no request body)

**Response 200**
```json
{
  "ok": true,
  "deployment": {
    "projectId": "proj_abc",
    "userId": "usr_xyz",
    "status": "queued",
    "repoOwner": "alice",
    "repoName": "my-app"
  }
}
```

**Errors**
- `409 {"error": "not_linked" | "github_not_connected" | "github_workflow_scope_missing" | "expo_not_connected" | "deploy_in_progress"}`
- `401 {"error": "github_auth_expired"}`
- `502 {"error": "github_not_found" | "github_error"}`
- `500 {"error": "publish_failed"}`

---

### `GET /api/projects/[projectId]/publish/web`
Returns the current web deployment record for a project. Refetched by `PublishDialog` and `PreviewPanel` whenever `status-stream` reports a change.

- **Auth**: required (user must own project; `404` for any other project)

**Response 200**
```json
{
  "deployment": {
    "projectId": "proj_abc",
    "userId": "usr_xyz",
    "status": "ready",
    "url": "https://my-app.expo.app",
    "repoOwner": "alice",
    "repoName": "my-app",
    "workflowRunId": "12345678",
    "workflowRunUrl": "https://github.com/alice/my-app/actions/runs/12345678",
    "error": null,
    "createdAt": "2026-11-20T12:00:00.000Z",
    "updatedAt": "2026-11-20T12:04:30.000Z",
    "dispatchedAt": "2026-11-20T12:00:05.000Z",
    "lastDeployedAt": "2026-11-20T12:04:30.000Z"
  },
  "runs": [
    {
      "id": "run_1", "projectId": "proj_abc", "userId": "usr_xyz", "status": "ready",
      "url": "https://my-app.expo.app", "repoOwner": "alice", "repoName": "my-app",
      "workflowRunId": "12345678", "workflowRunUrl": "https://github.com/alice/my-app/actions/runs/12345678",
      "error": null, "createdAt": "2026-11-20T12:00:00.000Z", "dispatchedAt": "2026-11-20T12:00:05.000Z", "finishedAt": "2026-11-20T12:04:30.000Z"
    }
  ]
}
```
`deployment` is the project's current-state row (`null` before the first deploy); `runs` is its history, newest first, at most 20. A deployment's `status` moves `queued` → `dispatching` → `building` → `deploying` → `ready` / `failed`.

---

### `DELETE /api/projects/[projectId]/publish/web`
Marks the in-flight web deployment (status `queued`, `dispatching`, `building` or `deploying`) and its current run as `failed` with `"Stopped by you."`, so a stuck deployment stops blocking new ones. The last live `url` is kept. It also asks GitHub to cancel the run's Actions workflow (best effort, as for builds).

- **Auth**: required (user must own project)

**Response 200**: `{ "ok": true }`

**Errors**: `409` (`not_running`) when no deployment is in flight.

---

### `POST /api/publish/web-webhook`
Webhook called by the GitHub Actions runner (`.github/scripts/report-web-deploy.js`) for mid-workflow stage pings (`stage: "deploying"`) and terminal deploy outcomes (`status: "ready"` or `"failed"`).

- **Auth**: verified via Stripe-style HMAC-SHA256 signature in `x-publish-signature: t=<timestamp>,v1=<hmac>` header. The key is derived per project from `PUBLISH_WEBHOOK_SECRET` (`HMAC(secret, "publish-webhook:<projectId>")`) and is the value stored as the repo's `PUBLISH_WEBHOOK_SECRET` Actions secret, so a signature only authenticates events for the project that owns the build/run. A missing signature, an unknown id and a bad signature all answer `401`. No user session.
- **Idempotent**: always returns 200 if the deployment was already marked terminal (`ready` or `failed`).

`runId` (the `RUN_ID` the workflow was dispatched with; it ties the report to one run so a late report from a superseded run can't overwrite a newer deployment) is required. The project is always the run's own: a `projectId` in the body is ignored. `status: "ready"` counts only with a `url`; otherwise the run is marked `failed`.

**Sample request (Terminal)**
```json
{
  "projectId": "proj_abc",
  "runId": "run_1",
  "status": "ready",
  "url": "https://my-app.expo.app",
  "error": null,
  "workflowRunUrl": "https://github.com/alice/my-app/actions/runs/12345678",
  "easProjectId": "eas-project-uuid",
  "expoOwner": "alice"
}
```

**Sample request (Mid-workflow Ping)**
```json
{
  "projectId": "proj_abc",
  "runId": "run_1",
  "stage": "deploying"
}
```
`stage` is `building` or `deploying`.

**Response 200**: `{ "ok": true, "stage": "building" | "deploying" }` for a ping, `{ "ok": true, "status": "ready", "url": "..." }` or `{ "ok": true, "status": "failed" }` for a terminal report.

**Errors**
- `400 {"error": "Missing projectId or runId" | "Invalid JSON body"}`
- `401 {"error": "Invalid webhook signature"}`
- `404 {"error": "Deploy run not found"}`

---

## Over-the-air updates (EAS Update)

### `GET /api/projects/[projectId]/updates`
**Auth**: required, owner only. **Response 200** (`OtaUpdatesView`):
```json
{
  "updates": [
    { "id": "uuid", "message": "Fixed the empty list", "status": "ready", "groupId": "eas-group-uuid", "workflowRunUrl": "https://github.com/alice/notes/actions/runs/1", "error": null, "createdAt": "2026-12-04T10:00:00.000Z", "finishedAt": "2026-12-04T10:03:00.000Z" }
  ],
  "build": { "id": "build-uuid", "platform": "android", "version": "1.2.0", "finishedAt": "2026-12-03T18:00:00.000Z" }
}
```
`build` is the newest ready build made since updates were turned on (it has a native hash); `null` until one exists. At most 20 updates, newest first. `status` is `queued | dispatching | publishing | ready | failed`.

### `POST /api/projects/[projectId]/updates`
**Auth**: required, owner only. Origin + JSON guard. **Body** `{ "message": "Fixed the empty list" }` (optional, at most 200 characters; defaults to "Update from Tendril").

Publishes the current app to installed production builds by dispatching `eas-update.yml` in the linked repo, at the installed build's version. **Response 200** `{ "ok": true, "updateId": "uuid" }`.

**Errors** (`{ "error": "<code>", "message": "..." }` unless noted): `400 { "error": "Keep the update message under 200 characters." }`; the same `409`s as `POST .../publish` (not built, `not_linked`, `github_not_connected`, `github_workflow_scope_missing`, `expo_not_connected`); `409 no_updatable_build` (no ready build since updates were turned on); `409 update_in_progress`; `409 needs_new_build` (the change alters dependencies or native config, so it can only ship in a new build); GitHub failures mapped as for builds.

### `POST /api/publish/update-webhook`
Called by `.github/scripts/report-update.js` when the update workflow ends. Same signature scheme and per-project key as `POST /api/publish/webhook`; an unknown `updateId` answers like a bad signature (`401`). Idempotent: a report for an update already `ready` or `failed` returns `200 { "ok": true, "alreadyFinished": true }`.

**Sample request**
```json
{ "updateId": "uuid", "status": "ready", "groupId": "eas-group-uuid", "error": null, "workflowRunUrl": "https://github.com/alice/notes/actions/runs/1" }
```
`status` is the publish step's outcome (`ready` or `failed`); `groupId` is read from `eas update --json` when present and may be `null`. **Errors**: `400` (bad JSON or missing `updateId`), `401`.

---

## Store keys and store submission

### `GET /api/store-credentials`
**Auth**: required. The signed-in user's saved store keys, newest first, never their secrets.

**Response 200**
```json
{ "credentials": [{ "id": "uuid", "kind": "google_play_sa", "label": "Google Play service account", "publicId": "uploader@my-app.iam.gserviceaccount.com", "createdAt": "2026-12-04T10:00:00.000Z", "lastValidatedAt": "2026-12-04T10:00:00.000Z" }] }
```
`kind` is `apple_asc_key` (`publicId` = the key ID) or `google_play_sa` (`publicId` = the service account's email).

### `POST /api/store-credentials`
**Auth**: required. Origin + JSON guard. Checks the key with Apple or Google, then stores it encrypted (AES-256-GCM, `SECRETS_ENCRYPTION_KEY`). Nothing is saved when the check fails.

**Sample requests**
```json
{ "kind": "apple_asc_key", "label": "My team key", "keyId": "ABC123DEFG", "issuerId": "69a6de7e-0000-47e3-e053-5b8c7c11a4d1", "p8": "-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----" }
```
```json
{ "kind": "google_play_sa", "json": "{ \"type\": \"service_account\", \"client_email\": \"...\", \"private_key\": \"...\" }" }
```
**Response 201**: the saved key, shaped like one `credentials` entry above.

The Apple check signs an ES256 App Store Connect token (team key: `iss` = issuer ID, 15-minute expiry) and calls `GET https://api.appstoreconnect.apple.com/v1/apps?limit=1`. The Google check exchanges an RS256 assertion (scope `androidpublisher`) at `https://oauth2.googleapis.com/token`; it proves the key works but not that it was invited to Play Console.

**Errors** (`{ "error": "<message>" }`): `400` for a malformed key ID, issuer ID, `.p8` or JSON file, an unknown `kind`, or a key Apple (`401`/`403` from Apple) or Google refused; `502` when Apple or Google couldn't be reached or answered unexpectedly.

### `DELETE /api/store-credentials/[credentialId]`
**Auth**: required. Origin guard. **Response 200** `{ "ok": true }`. **Errors**: `404 { "error": "Key not found." }`.

### `GET /api/projects/[projectId]/submissions`
**Auth**: required, owner only. **Response 200**
```json
{ "submissions": [{ "id": "uuid", "buildId": "uuid", "platform": "android", "track": "internal", "status": "submitted", "workflowRunUrl": "https://github.com/alice/notes/actions/runs/2", "error": null, "createdAt": "2026-12-04T10:00:00.000Z", "finishedAt": "2026-12-04T10:06:00.000Z" }] }
```
At most 30, newest first. `status` is `queued | dispatching | submitting | submitted | failed`; `track` is `null` for iOS. Kept live by the status stream (`store_submissions` events).

### `POST /api/projects/[projectId]/builds/[buildId]/submit`
**Auth**: required, owner only. Origin + JSON guard. Sends a `ready` AAB or IPA build to Google Play or App Store Connect (TestFlight) by dispatching `eas-submit.yml` in the linked repo. The store key is written to a repo secret (`GOOGLE_PLAY_SERVICE_ACCOUNT` or `ASC_API_KEY`) just before dispatch.

**Sample requests**
```json
{ "credentialId": "uuid", "track": "internal" }
```
```json
{ "credentialId": "uuid", "ascAppId": "1234567890" }
```
`track` (Android) is `internal` (default), `alpha`, `beta` or `production`. `ascAppId` (iOS) is the app's Apple ID in App Store Connect; it can be left out once a submission has saved it to the store settings.

**Response 200** `{ "ok": true, "submissionId": "uuid" }`

**Errors** (`{ "error": "<code>", "message": "..." }`): `404 build_not_found`; `409 build_not_ready` (not `ready`, or no EAS build id); `409 apk_not_submittable`; `400 credential_required`; `404` (key not found); `400 wrong_credential` (an Apple key for an Android build or the reverse); `409 not_ready` (the store settings are missing a privacy URL, an icon, or have a placeholder bundle ID); `400 invalid_track`; `400 asc_app_id_required`; the same `409`s as `POST .../publish` (`not_linked`, `github_not_connected`, `github_workflow_scope_missing`, `expo_not_connected`); `409 submission_in_progress` (this build is already being submitted); GitHub failures mapped as for builds.

### `POST /api/publish/submit-webhook`
Called by `.github/scripts/report-submit.js` when the submit workflow ends. Same signature scheme and per-project key as `POST /api/publish/webhook`; an unknown `submissionId` answers like a bad signature (`401`). Idempotent: a report for a submission already `submitted` or `failed` returns `200 { "ok": true, "alreadyFinished": true }`.

**Sample request**
```json
{ "submissionId": "uuid", "status": "failed", "error": "<last lines of the eas submit log>", "workflowRunUrl": "https://github.com/alice/notes/actions/runs/2" }
```
`status` is the submit step's outcome (`submitted` or `failed`); `eas submit` has no JSON output, so a failure carries the end of its log. **Errors**: `400` (bad JSON or missing `submissionId`), `401`.

---

## Native package releases

Native packages that no Tendril app has yet (see the Tendril release section of the walkthrough). Admin routes need a signed-in user whose email is in the server's `ADMIN_EMAILS` (comma-separated); anyone else gets `403`.

### `GET /api/native-releases`
**Auth**: admin. Every queued package, oldest first.

**Response 200**: `{ "requests": [ { "name": "toastify-react-native", "version": "7.0.0", "status": "pending", "reasons": ["only 400 weekly downloads"], "requestCount": 3, "since": null, "releasedAt": null, "firstRequestedAt": "...", "lastRequestedAt": "..." } ] }`. `status` is `pending` (the gate wants a person's decision; `reasons` says why), `approved`, `building`, `released` or `rejected`.

### `POST /api/native-releases/decision`
**Auth**: admin. **Request**: `{ "name": "toastify-react-native", "decision": "approved" | "rejected" }`. **Response**: `200` `{ "ok": true }`; `400` bad body; `404` no such package, or it is already in a build or released.

### `POST /api/native-releases/dispatch`
**Auth**: admin. Starts the Tendril app build now (otherwise the server starts one at most once a day) for every approved package. **Response 200**: `{ "started": true }`, or `false` when nothing is approved or a build is already running. `500` when `GITHUB_RELEASE_TOKEN` / `GITHUB_RELEASE_REPO` are not set or GitHub refuses.

### `POST /api/native-releases/callback`
**Auth**: `Authorization: Bearer <NATIVE_RELEASE_SECRET>`, sent by `.github/workflows/tendril-app.yml`. **Request**: `{ "since": 6, "ok": true }`. A success makes the build's packages part of the catalog (`released`); a failure puts them back to `approved`. **Errors**: `400` bad body, `401` wrong secret.

---

## Agent traces (admin)

What the builder agent did, step by step. Signed-in admins only (`ADMIN_EMAILS`); anyone else gets `403`. Types: `shared/trace-types.ts`.

### `GET /api/admin/traces/sessions?q=&page=`
**Auth**: admin. Projects with traces, latest first, 30 a page. `q` matches the project's name or id, or the owner's email. `errors` counts turns that failed, not checks that failed and were repaired.

**Response 200**: `{ "sessions": [ { "projectId": "proj-1", "projectName": "Tip Tally", "ownerEmail": "a@b.com", "turns": 5, "calls": 11, "inputTokens": 260507, "outputTokens": 14157, "cachedTokens": 36000, "costInr": 3.75, "errors": 0, "lastAt": "2026-12-29T13:35:15.000Z" } ], "hasMore": false }`

### `GET /api/admin/traces/sessions/:projectId`
**Auth**: admin. Every span of the project's latest 50 turns, oldest first, without content.

**Response 200**: `{ "projectId": "proj-1", "projectName": "Tip Tally", "ownerEmail": "a@b.com", "truncated": false, "spans": [ { "id": "...", "turnId": "run-1", "parentId": null, "kind": "turn", "name": "message", "status": "ok", "error": null, "startedAt": "...", "durationMs": 15400, "queueMs": null, "firstTokenMs": null, "model": null, "inputTokens": null, "outputTokens": null, "cachedTokens": null, "reasoningTokens": null, "costInr": null, "finishReason": null, "preview": "Rename the screen title" } ] }`. `kind` is `turn`, `step`, `screen`, `llm`, `check`, `browser` (Chromium), `db` or `image`; `queueMs` is time spent waiting for a free slot; `status` is `running`, `ok` or `error`. **404** when the project has no traces.

### `GET /api/admin/traces/spans/:spanId`
**Auth**: admin. One span with what it sent and received.

**Response 200**: `{ "span": { ... }, "attrs": { "settings": { "max_tokens": 12000 } }, "input": ["{\"role\":\"system\",...}"], "tools": "[...]", "output": "{\"text\":\"\",\"toolCalls\":[...]}" }`. For a model call `input` is one JSON string per message. Content is removed after 14 days (empty `input`, `null` `output`). **404** for an unknown id.

### `GET /api/admin/traces/stats?days=7`
**Auth**: admin. Model calls of the last `days` (1 to 90) by agent and model.

**Response 200**: `{ "days": 7, "rows": [ { "agent": "Verified coder", "model": "anthropic/claude-haiku-5.5", "calls": 3, "failures": 0, "p50Ms": 9500, "p95Ms": 12900, "inputTokens": 149671, "outputTokens": 5696, "cachedTokens": 36000, "costInr": 1.88 } ], "queue": { "waiting": 0, "bytes": 0, "dropped": 0 } }`

---

## Expo Connect

### `POST /api/expo/connect`
Validates a pasted Personal Access Token against Expo's GraphQL API (`https://api.expo.dev/graphql`), encrypts it via AES-GCM, and upserts an `expo_connections` record.

- **Auth**: required (session user)
- **CSRF guard**: required (`requireTrustedOriginJson`)

**Sample request**
```json
{
  "token": "expo_pat_abcdef123456"
}
```

**Response 200**
```json
{
  "ok": true,
  "username": "expo_developer"
}
```

**Errors** (coded: `{ "error": "<code>", "message": "<readable text>" }`)
- `400 {"error": "missing_token" | "invalid_token", "message": "..."}` (any `ExpoConnectError` from validating the token is a 400)
- `401 {"error": "Unauthorized"}`

---

### `GET /api/expo/status`
Checks if the current user has an active connected Expo Personal Access Token.

- **Auth**: optional (returns `{ connected: false }` if unauthenticated)

**Response 200**
```json
{
  "connected": true,
  "username": "expo_developer"
}
```

---

### `POST /api/expo/disconnect`
Disconnects the current user's Expo account by deleting their `expo_connections` record.

- **Auth**: required (session user)
- **CSRF guard**: required (`requireTrustedOriginJson`)

**Response 200**
```json
{
  "ok": true
}
```

