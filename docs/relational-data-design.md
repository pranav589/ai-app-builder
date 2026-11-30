# Design: relations, queries and ownership for generated apps

Status (2026-11-29): **phases 1 to 4 below are implemented** (ownership and access rules; relations, unique
sets, derived values, the query endpoint, and edits reaching the data model; the render gate and browser preview
answering queries; the data-hook layer, its prompts and rules, and hook-aware connect/disconnect). **No model run
has exercised phase 4**: it is verified by tests and the real gates only. The
sections describe the design as proposed; where the build differs, the "Implementation status" section after
§12 says how. Original note: written against the code as it was, with `Verify` marking what was not confirmed.

## 1. Why

A generated app's data layer is a set of flat, global collections. That is enough for single-user apps
(trackers, catalogs) and not enough for anything multi-user (social, marketplace, chat, booking with
accounts). Three gaps block those apps:

1. **No relations.** Field types are `string|text|number|boolean|date|image|enum`
   (`shared/app-runtime/data-model.ts:12`). A comment's post, a like's user, a follow's target are all faked
   as strings.
2. **No queries.** `AppDataApi.list(collection)` takes no arguments (`backend/src/services/app-backend/contract.ts:25`).
   CloudHike's implementation returns the newest 1000 rows (`cloudhike/app-data.ts:282`) and `snapshot`
   loads every collection whole (`app-ops.ts:36`). No filter, sort, pagination or joins.
3. **No ownership.** The server never looks at who is calling a data op. `ctx.session` is only used by `auth.*`
   ops (`app-ops.ts:41,72-78`). The per-project app key ships inside every built app, so today **anyone holding
   the key can read, edit and delete every row of every declared collection**, signed in or not. This is
   already a hole for any app that stores user data, independent of social features.

## 2. Goals and non-goals

Goals: make a feed/profile/likes/comments/follows app *correct* (not just good-looking) after "Connect Backend";
close the ownership hole; keep existing apps and exports working unchanged; keep one definition of the
semantics instead of one per runtime.

Non-goals (deliberately out of v1): OR/nested filters, joins beyond one level of `expand`,
full-text search, realtime, row rules that depend on another row ("post owner can delete comments"),
a user-written rule language, computed fields beyond count/exists.

## 3. Design principles

- **Declarative and small.** The AI picks from a short fixed vocabulary; the platform validates it with the
  manifest validator and enforces it in exactly one place. No expression language.
- **One semantics, many runtimes.** Today the same list/insert/update/remove behaviour is written separately in
  `cloudhike/app-data.ts` (Postgres), `frontend/lib/backend/local-backend.ts` (localStorage),
  `verify/gates/render.ts` `handleHttp` (in-memory), and copied into self-host exports. Adding filters,
  rules and relations to each by hand would drift. So the semantics live in a **pure shared module**
  and each runtime is a thin adapter (§6).
- **Additive and backward compatible.** Every new manifest key is optional; absent means today's behaviour.
- **Identity is not a profile.** The app's auth user (id, name, email, avatar) is a login record. People shown
  in the UI are rows in an ordinary `profiles` collection (§5.3). This is what lets demo/seed content have
  "other people" in it.

## 4. Data model additions

### 4.1 Relation field

```ts
{ type: "relation", to: "profiles", onDelete?: "cascade" | "setNull" | "restrict" }
```

- Stored as the target record's `id` (text). Postgres: `text references app_c_<to>(id)`.
- `onDelete` default: `setNull`. Use `cascade` for owned children (comments of a post).
- Generated type (`data/types.ts`): `author: string`. With `expand` the query result also has `author_`
  (typed as the target record), see §7.
- Validator (`validateManifest`): target exists; no relation to itself in v1; **seed referential integrity**
  (new diagnostic `dangling_relation`), mirroring the existing `unknown_field` seed check
  (`shared/manifest/schema.ts:112`).

### 4.2 Unique constraints

```ts
unique?: string[][]   // e.g. [["post", "ownerId"]] on likes
```

Needed so "like" / "follow" are idempotent and cannot double count. A violation answers **409** with a
stable code so generated toggle code can treat "already exists" as success.

### 4.3 Many-to-many

Always a junction collection (`likes`, `follows`). No array-of-ids field. A `json` field type is deferred;
multiple photos on a post are a child collection (`postImages`).

### 4.4 System fields

Every collection gets, server-controlled and not declarable (reserved like `id`/`createdAt` already are,
`schema.ts:110`): `ownerId` (text, auth user id of the creator, null for seed rows). Any `ownerId` sent by a
client in `insert`/`update` is **stripped**, never trusted.

### 4.4.1 Derived (computed) fields

Declared on the collection, read-only, returned on every `list`/`get`/`query`:

```ts
derived?: {
  likeCount:    { count: "likes.post" },                // rows in `likes` whose `post` is this row
  commentCount: { count: "comments.post" },
  liked:        { exists: "likes.post", by: "owner" },  // did the *calling user* create such a row
}
```

This is what makes a feed possible without N+1 requests, and it is also the answer to "a non-owner can
like a post, but only the owner may update the post, so who increments `likeCount`?": nobody; it is computed,
never stored. At most 4 per collection. A count does not expose the child rows, so it ignores the child's
read rule by design (counting is allowed even where listing is not).

## 5. Ownership and access rules

### 5.1 Rules

```ts
access?: "open" | "shared" | "private" | { read; create; update; delete }
// each of read/create/update/delete: "public" | "signedIn" | "owner" | "none"
```

| Preset | read | create | update | delete | Typical use |
|---|---|---|---|---|---|
| `open` | public | public | public | public | **Today's behaviour. Default for any collection without `access`.** |
| `shared` | public | signedIn | owner | owner | posts, comments, listings |
| `private` | owner | signedIn | owner | owner | a user's own tasks, journal, likes |

`owner` = the row's `ownerId` equals the caller's auth user id. Seed rows have no owner, so under
`owner` rules they are readable (if `read` allows) but not editable or deletable by anyone, which is the
right behaviour for demo content.

### 5.2 Enforcement

Exactly one place: `runAppOp` in `app-ops.ts`, using a pure `checkAccess(rule, user, row)` from the shared
module (§6) so the local backend applies the same logic.

- Resolve the caller once per request: `auth.current(ctx.session)`.
  **Verify:** the CloudHike implementation is a remote HTTP call (`cloudhike/app-data.ts:466`, `/get-session`).
  A per-request round trip on every data op is a latency cost; add a short in-process cache keyed by token
  (suggest 30-60 s, and evict on `signOut`). I have not confirmed the token format; if it is a verifiable JWT,
  local verification would remove the call entirely.
- `list`/`query` with `read: "owner"`: the server **adds `ownerId = caller`** to the SQL `where`.
  With `signedIn`: reject with 401 when anonymous.
- `get`: fetch, then check (404 rather than 403 for a row the caller may not read, so ids don't leak).
- `insert`: check `create`, set `ownerId = caller.id`.
- `update`/`delete` with `owner`: one atomic statement, `... where id = $1 and owner_id = $2`, not a
  read-then-write (avoids a race); zero rows means 404.
- Writes to an undeclared collection stay rejected on the public route (`declaredOnly`, unchanged).

### 5.3 Profiles

A normal collection, no special platform type:

```
profiles: handle, displayName, bio, avatar:image   access: shared   unique: [["ownerId"]]
```

Seed profiles are ownerless fake people. A real user's profile is created by the app's own onboarding screen
(insert, which stamps `ownerId`). "My profile" is `query profiles where ownerId = "$me" limit 1`.
Posts reference `author -> profiles`; the post's own `ownerId` is what permissions use, `author` is what the UI shows.

**`$me`** is the only magic value in a `where`, valid only for `ownerId`, resolved server-side so the client
never has to carry its own id.

## 6. One engine, three runtimes

New pure module `shared/app-runtime/query-engine.ts` (no Node/React/DB, so it satisfies the `shared` rules in
CLAUDE.md):

```ts
runQuery(snapshot: Record<string, Row[]>, model: DataModel, collection: string, q: Query, ctx: { userId: string | null }): { items: Row[]; nextCursor?: string }
checkAccess(rule: AccessRule, userId: string | null, row: Row | null): boolean
applyInsert / applyUpdate / applyRemove   // owner stamping, unique checks, onDelete cascade/restrict, derived fields
```

Adapters:

| Runtime | Today | After |
|---|---|---|
| Builder preview, `LocalBackend` | hand-written list/insert/update/remove over localStorage | delegates to the engine |
| Render gate `handleHttp` | hand-written, in-memory | delegates to the engine |
| CloudHike | SQL in `app-data.ts` | **compiles** the same `Query` to parameterised SQL (cannot reuse the in-memory evaluator); tested against the engine for equivalence (§11) |
| Self-host export | copy of `app-ops.ts` + `contract.ts` | unchanged mechanism; the engine file joins the copy list in `cloudhike/self-host.ts` (**Verify** that `app-data.ts` is also in that list; I only saw `app-ops.ts` and `contract.ts`) |

The SQL compiler is the only runtime that cannot share the evaluator, so an engine-vs-SQL equivalence test
(same fixtures, same queries, both must agree) is the main correctness guard.

## 7. Query

New op `query`, with a REST route `POST /:projectId/collections/:name/query` returning
`{ items, nextCursor? }`. The existing `GET /collections/:name` stays as is (bare array, 1000 cap) so apps
already built or exported keep working. POST avoids URL-encoding nested filters.

```ts
type Query = {
  where?: Record<string, Scalar | { eq?; ne?; gt?; gte?; lt?; lte?; in?: Scalar[]; contains?: string; isNull?: boolean }>
  sort?: { field: string; dir?: "asc" | "desc" }[]   // max 2, default createdAt desc
  limit?: number                                     // default 30, max 100
  cursor?: string                                    // opaque keyset cursor
  expand?: string[]                                  // relation fields to embed, one level, max 3
}
```

- **AND only.** An OR is two queries.
- **Keyset pagination** on `(sort fields..., id)`, not offset: a feed that gets new rows would otherwise
  skip or repeat items between pages.
- **Whitelisted by the data model.** Every field, operator and relation must be declared; values are
  parameters. Fields that only exist in the `extra` jsonb catch-all (`app-data.ts` "extra") are not queryable
  and answer 400. Field names go through the existing `effectiveFields` sanitiser.
- **Bounded cost:** at most 6 `where` clauses, 2 sort keys, 3 expands, `limit` 100.
- **Indexes** created by `ensureTable`: `owner_id`, every relation column, every `date`/`number` field.
  (Tables are small at this scale; revisit if not.)
- `expand` result shape: `{ ...post, author_: { ...profile } }` (underscore suffix so it cannot collide with a
  declared field name).
- Known v1 limit: "posts from people I follow" is two dependent queries (followee ids, then `author in [...]`).
  It breaks past ~100 follows; a restricted `inQuery` operator is the v2 fix.

## 8. Postgres mapping (CloudHike adapter)

Extends the existing layout (`app_c_<collection>`, one real column per declared field, `extra` jsonb):

- `owner_id text` + `index`.
- relation -> `"author" text references app_c_profiles(id) on delete <rule>`.
- `unique` -> `create unique index if not exists ... on (cols)`.
- `syncSchema` currently inserts collections in declaration order; with foreign keys it must **topologically sort**
  by relation and insert seeds parents-first. A cycle is a validator error.
- Migration stays additive (`add column if not exists`), consistent with "never deletes data"
  (`app-data.ts` comment above `syncSchema`). Consequence to document: **changing a relation's target later
  does not rewrite the old FK**; it needs a new field. Same limitation renames already have.
- `ownerId` on existing tables: `add column if not exists owner_id` (null for old rows), and existing
  collections keep `access: "open"`, so nothing changes for them.
- Derived fields compile to correlated `count(*)` / `exists` subqueries on the indexed relation column.

## 9. Manifest, types, prompts

**Manifest** (`shared/manifest/schema.ts`): all additions optional, so `schemaVersion` stays `1` and old
manifests validate. `fieldType` gains `relation` (+ `to`, `onDelete`); collections gain `access`, `unique`,
`derived`.

**Maintenance hazard:** the field-type list is currently duplicated in at least six places
(`data-model.ts` `FIELD_TYPES`, `data-model-types.ts`, the manifest `fieldType` enum, `PG_TYPE`,
`FIELD_TS_TYPE`, the `casts` map in `migrateLegacyDdl`). Consolidate to one table before adding a type,
otherwise `relation` will be added to some and silently missed in others.

**Generated types** (`generateDataTypes`): relation -> `string`; derived -> `readonly number`/`boolean`;
`Collections` map unchanged.

**AI-facing changes** (`agent/prompts.ts`):
- Planner/foundation picks one `access` preset per collection from the app's purpose ("social/marketplace" ->
  `shared`; "personal data with accounts" -> `private`; no accounts -> `open`).
- Foundation schema step must emit **explicit short ids** for parent seed rows so the seeds step can reference
  them. Today ids default to `${name}-${i+1}` (`normalizeSeed`); the AI needs to be told the ids of the parent
  collection when writing a child's seeds. The seed cap is 20 rows (`data-model.ts:34`) / 50 (manifest):
  a believable feed with likes and comments needs more relational seed than an LLM writes reliably, so consider
  deterministic seed expansion (e.g. the AI writes 6 profiles and 8 posts, a generator fills likes/comments)
  rather than raising the cap.
- `PLATFORM_API_DOCS` and the backend-conversion prompt (`verify/conversion-prompts.ts`) document `query`,
  `expand`, derived fields and `useInfiniteQuery`-style paging. The `ui-freeze` gate is unaffected.

## 10. Keeping no-backend apps ordinary: a data-hook layer

### 10.1 The problem

Today, before "Connect Backend", a generated app keeps data in **Zustand + AsyncStorage**, and connecting runs an
AI pass that rewrites the stores *and every screen that imports one* into `useQuery`/`useMutation`
(`architecture.md` §6; `pickTargets` in `agent/backend-conversion.ts`). Ownership, derived counts and keyset
paging make that rewrite much harder than a plain CRUD swap, and the docs put the verified-and-committed rate
at about 77% on one fixture (approximate; re-measure before relying on it).

### 10.2 Rejected: make `@/lib/api` the default

Generating against `@/lib/api` always, with a local engine behind it when unconnected, would remove the
conversion step. It is rejected because it makes every no-backend app, and every ZIP/GitHub export of one, carry a
fake HTTP client or a query engine that talks to nothing. That is not code a person would write in a plain Expo
app, it is hard to read and maintain, and rules/ownership mean nothing in a single-user app. It also cuts against
`TECH_RULES` ("the same way a developer writing a plain Expo app would"). The shared engine of §6 still exists,
but only on the platform side (builder preview, render gate); it never ships inside a user's app.

### 10.3 Design: screens talk to an app-owned hook, never to storage or the network

Convention for every collection a screen uses:

- One file per collection (or per closely related feature), `hooks/use<Collection>.ts`. It is **ordinary app
  code the AI writes**, not a platform module (the platform-owned `@/lib/backend` was removed on purpose, and this
  does not bring it back).
- Screens import only the hook. They never import a store, `@/lib/api`, `axios`, or `@tanstack/react-query`.
- The hook's return shape is the contract and is **identical before and after connecting**:
  `{ items, isLoading, error, hasMore, loadMore, refresh, create, update, remove, ...feature actions }`
  (e.g. `toggleLike`). Item types come from `data/types.ts`, which already includes relation ids and derived
  fields from §9, so `post.likeCount` and `post.liked` type-check in both modes.

Before connecting (idiomatic local code, what a developer would write):

```ts
// hooks/usePosts.ts
export function usePosts() {
  const posts = usePostsStore((s) => s.posts)
  const { addPost, removePost, toggleLike } = usePostsStore.getState()
  return { items: posts, isLoading: false, error: null, hasMore: false, loadMore: () => {}, refresh: () => {}, create: addPost, remove: removePost, toggleLike }
}
```

After connecting (only this file changes; the store file is deleted once nothing imports it, which the current
conversion already does):

```ts
// hooks/usePosts.ts  (sketch: check useInfiniteQuery options against the installed @tanstack/react-query version)
export function usePosts() {
  const qc = useQueryClient()
  const q = useInfiniteQuery({
    queryKey: ["posts"],
    queryFn: ({ pageParam }) => api.post("/collections/posts/query", { expand: ["author"], limit: 20, cursor: pageParam }).then((r) => r.data),
    // initialPageParam / getNextPageParam from the response's nextCursor
  })
  const toggleLike = useMutation({ /* insert or delete a `likes` row, then invalidate ["posts"] */ })
  return { items: q.data?.pages.flatMap((p) => p.items) ?? [], isLoading: q.isLoading, error: q.error, hasMore: !!q.hasNextPage, loadMore: q.fetchNextPage, /* ... */ }
}
```

Behaviour notes:

- **Derived fields and paging locally.** The local hook computes `likeCount`/`liked` itself and slices for
  `loadMore`; that is what a developer would do offline, and it keeps screens identical.
- **Rules and ownership** exist only when connected. Their errors (401/404/409 from §5/§7) surface through the
  hook's `error`; screens handle `error` the same way they always did.
- **Types never change** between modes, so the `typecheck` gate checks both versions of the hook against the same
  screens.

### 10.4 What the conversion becomes

- Targets: `hooks/**` plus the `stores/**` they wrap (connect; the stores are context and are deleted once
  unused), and hooks importing `@/lib/api` (disconnect). Screens are no longer targets, so **zero screen files
  change** (confirmed in §10.7.1), and `uiFreezeGate` passes trivially instead of being the main risk.
- For plain CRUD (list, get, create, update, remove, no derived fields) the rewrite can be a **deterministic
  template** driven by the data model, with no model call. The AI is used only for hooks with feature actions
  (`toggleLike`, `follow`) or hand-written derived logic, one file at a time.
- A hook whose rewrite exhausts its repair budget stays local (the existing rule: a conversion never blocks the
  connection; a working app on its old data layer beats a half-rewritten one), and now that failure is scoped to
  one collection instead of the app.

### 10.5 Enforcement

- New policy-gate rule (`data_layer_boundary`) in `verify/gates/policy.ts`: files under `app/` and `components/`
  may not import a store, `@/lib/api`, `axios` or `@tanstack/react-query`; only `hooks/**` may. Follow the
  precedent set for the 300-line limit and only flag a file for *adding* a violation, so existing apps that import
  stores directly keep editing normally.
- Add `hooks/` to the app-owned paths in `shared/verify/ownership.ts`. **Verify:** I confirmed `stores/` is
  app-owned there but did not read whether `hooks/` already is.
- `TECH_RULES` "State" section is rewritten around the convention (replacing the store-vs-`useState` wording for
  shared data), and the conversion prompts/templates are updated to match.

### 10.6 Costs and risks

- One extra small file per collection in every app. This is the repository pattern real apps use, but it is more
  indirection than a single-screen `useState`, so the rule applies only to data shared across screens or
  persisted (as `TECH_RULES` already says for stores); screen-local state stays `useState`.
- The model must follow the convention. The policy rule catches violations, but a first-pass rate hit is
  possible; measure it.
- Hook granularity (per collection vs per feature) is a prompt decision the AI can get wrong. Start with
  per-collection and let a feature action live in the same file.
- Existing store-based apps stay on the current conversion path until migrated; both paths exist for a while.
- Measured so far only on small apps (see §10.7.1); generation compliance is §10.7.2.

### 10.7 Spike before building phase 4

Plan: for the `notes` fixture and two more apps (a social feed, a marketplace), (1) compare the connect-time
conversion of a store-based app with that of a hook-layer app, and (2) generate apps with the hook convention and
measure compliance. Record (a) first-pass compliance, (b) conversion commit rate vs the current path, (c) screen
files changed on connect (target: 0), (d) time to connect. Proceed only if (b) is clearly better and (a) is
acceptable; otherwise keep today's conversion and treat the hook layer as optional.

#### 10.7.1 Result: conversion on hand-written fixtures (2026-11-29)

Setup: in memory, no database or CloudHike, using the production conversion model, prompt style, real gates and
`uiFreezeGate`. Two apps (`notes`: 1 collection, 2 screens; `pulse`: a small social app with 2 collections, 3
screens and a like toggle), each hand-written in two forms that differ only in how screens reach data. 5 trials
per arm. The harness (a conversion runner and four hand-written fixtures) was never committed and has been
deleted, so these numbers cannot be re-run from the repo.

| arm | committed | first pass | avg time | tokens in/out | screen files changed |
|---|---|---|---|---|---|
| notes, store-direct | 5/5 | 5/5 | 19.8s | 3595/3674 | 2 |
| notes, hook layer | 5/5 | 5/5 | 11.6s | 1960/2020 | 0 |
| pulse, store-direct | 5/5 | 5/5 | 22.8s | 4862/5576 | 3 |
| pulse, hook layer | 5/5 | 5/5 | 14.9s | 2601/2745 | 0 |

What it shows: **no reliability gap at this size** (20/20 first-pass), so these apps cannot separate the two
approaches on success rate. The hook arm was about 35-45% faster with about half the tokens, and changed zero
screen files, because only the hooks and the stores they wrap are rewritten. Reading the converted code, the like
toggle was correct in both arms; the store-direct arm duplicated the like mutation in each screen that used it,
the hook arm wrote it once.

What it does not show: large screens (the older fixtures use the previous `@/lib/backend` hooks, so they have no
store conversion targets and could not be used); whether the generator produces a good hook layer (these hooks
were hand-written); n is 5 per arm; the hook arm's prompt was a first draft while the store-direct prompt is the
tuned production one.

Findings that change the design:

- **`hooks/` was not app-owned**, so the gateway rejected AI writes there. Fixed by adding it to `isAppOwned`
  (`shared/verify/ownership.ts`).
- **`selectFiles` ignored `@/hooks/` imports** (`verify/context.ts`), so an edit would not show the model the
  hook behind a screen. Fixed by adding `@/hooks/` to the imports it follows.
- **Conversion targets are hooks and the stores they wrap**, not "hooks only" (§10.4): the model needs the store
  to reproduce its behaviour and to delete it.
- **Return actions as fire-and-forget (`mutate`), not promises.** Unprompted, the model returned `mutateAsync`,
  so a failed request rejects in a screen that does not catch it. The conversion prompt now says so.
- **Optimistic updates were absent in the hook arm (0/5)** and present in the store-direct arm (4/5), because
  the first hook prompt did not ask for them. The prompt now does.
- **The hook contract needs a single-record read** (`use<Name>(id)`); §10.3's return shape only listed the list.
- The same prompt/instruction changes were applied after this run; those two arms were not re-run.

#### 10.7.2 Result: generation compliance

**Partial, inconclusive (2026-11-29).** The run was stopped early to save AI credits: 6 of 18 planned trials
finished, all on one app (`pulse`, a 4-screen social app with posts and replies), plus one earlier smoke-test
trial on `tasks` (hook arm). The `tasks` and `market` apps were not run in the full test. Results were not
written to disk (the script saves at the end), so only the log lines survive; per-trial violation details and
the model's reasons for its questions were lost. The harness (now deleted, never committed) mirrored
`generation.ts` (lead screen, then the rest in parallel, side files merged last-writer-wins, every screen
through `runChange` and the real gates), then checked the assembled app. A re-run means rebuilding it.

| trial | screens | assembled app | convention violations | conversion | edits (search, pin) |
|---|---|---|---|---|---|
| pulse, stores #1 | 4/4 | ok | 4 (expected: stores are imported directly) | committed | both committed |
| pulse, stores #2 | 4/4 | ok | 0 | committed | both committed |
| pulse, stores #3 | | | | | gateway 500, not a test failure |
| pulse, hooks #1 | 4/4 | ok | 1 | committed | both committed |
| pulse, hooks #2 | 4/4 | ok | 0 | committed | search committed, pin asked a question |
| pulse, hooks #3 | 4/4 | ok | 0 | committed | search committed, pin asked a question |
| tasks, hooks (smoke) | 4/4 | ok | 0 | committed | search committed, pin asked a question |

Indications only, at n=3 on one app:

- **Generation with a data-layer step works.** Every trial that ran produced all screens, passed the assembled-app
  gates, and converted on connect (zero screen files changed, no stores left in the one trial inspected).
- **Compliance was good but not perfect:** 2 of 3 `pulse` hook trials and the `tasks` smoke trial had zero
  convention violations; one `pulse` trial had one screen or component bypass the hooks. This is the failure the
  `data_layer_boundary` policy rule (§10.5) exists to catch, and it appears to happen at a low rate.
- **A data-changing edit is the weak spot.** The pin request (a new persisted field plus a toggle) asked a question
  instead of building it in 3 of 3 hook-arm trials where it was run, and committed in both store-arm trials. The
  one reason I saw (smoke test, before a prompt fix) was that the model believed it could not edit the hooks or
  the generated types; the prompt was then changed to say hooks and stores are ordinary editable files, but the
  later trials still asked and I do not know why. Treat this as an open problem, not a result: either the
  prompt still undersells editability, the added indirection (field in manifest, type, store and hook) is too
  much for one edit call, or the edit context (`selectFiles`, one import level) hides the store behind the hook.
- **Not measured:** the store arm's data sharing (one store-arm trial had no store imports at all, so its
  data may not be shared across screens; not inspected); store-file collisions between parallel screens (the
  harness records them, but the data was lost); `tasks` and `market`; anything larger than 4 screens.

Next, if continued: re-run with results saved per trial, 2 trials of `tasks` and `market`, and first read why the
pin edit asks a question (a single logged trial is enough) before spending on more. (A likely cause was found and
fixed in phase 4, see Implementation status; it is not confirmed with a model run.)

### 10.8 Open alternative: require a backend for inherently multi-user prompts

For a prompt like "social media app", an offline version is a prototype at best. The planner could state that a
backend is needed and generate against the API from the start. Not designed: it would need a decision on how the
unconnected preview and exports behave, and it conflicts with the "ordinary code" goal if the app cannot run
without a server.

## 11. Compatibility, security, testing

**Compatibility.** Old manifests and built apps: unchanged (`access` defaults to `open`; `GET /collections/:name`
and the legacy `POST /:projectId/data` keep their shapes). Exports built before this ships keep calling the old
routes and stay `open`.

**Security.** The app key remains public by design (it is in the bundle), so rules are the only protection for
a connected app: the default for a *new* collection in an app that has sign-in must not be `open`. Suggest the
planner defaults to `shared`/`private` whenever any auth screen is planned. The existing 240/min rate limit
(`app-backend/rate-limit.ts`) stays; the query limits in §7 bound per-call cost. Rule evaluation happens
server-side only; the client-visible local engine is for preview and offline, never a trust boundary.

**Tests** (co-located `__tests__`, per CLAUDE.md):
- `shared`: engine unit tests (filters, sort stability, keyset cursor across inserts, unique, onDelete, derived,
  `checkAccess` truth table).
- `backend`: **engine-vs-SQL equivalence** on shared fixtures; app-ops rule tests (anonymous, other user, owner,
  seed row); atomic `update ... and owner_id` race; FK ordering in `syncSchema`; query whitelist rejects
  undeclared field/operator and `extra`-only fields.
- Render gate: a screen using `query` + `expand` mounts.
- Eval: add 3-4 relational prompts (social feed, marketplace, comments thread) to `backend/eval`, scored on
  commit rate *and* on a rule check (e.g. "user B cannot delete user A's post").

## 12. Phasing

1. **Schema and engine (shared only).** `relation`, `unique`, `access`, `derived` in the manifest + validator +
   type generation; the pure engine and its tests. No runtime change yet. Consolidate the field-type list here.
2. **Server.** `query` op and route, rule enforcement in `runAppOp`, SQL compiler, FKs/indexes/`owner_id`,
   session cache, self-host file list. Rules close the §1.3 hole for new collections.
3. **Preview parity.** `LocalBackend`, render gate and the preview `http` RPC delegate to the engine.
4. **AI.** Prompts, seed-id handling, conversion prompt, `PLATFORM_API_DOCS`, eval prompts.
5. **Spike the hook layer (§10.7) before building the conversion work in phase 4.** If it does not clearly beat
   the current conversion, phase 4 keeps today's store-to-query rewrite and the hook layer stays optional.

Docs to update when each phase lands (CLAUDE.md): `api-reference.md` (new route, rule errors 401/404/409),
`architecture.md` (§6 data plane, §9 persistence columns), `codebase-walkthrough.md`.

### Implementation status

**Phase 4 as built, and where it differs from §10.** The data layer is written by a **template**, not by the model
(`app-project/data-layer.ts`): §10.3 assumed the AI writes the hooks. A template gives every collection the same
contract for free, and screens built in parallel cannot clash over a store file (a risk the spike could not measure).
The cost is that a feature action (pin, follow) is an AI edit to the hook, and the only generated action is
`toggle(id)` on a junction collection (one relation, unique per signed-in user). What exists:

- *Layer.* Per collection, `hooks/use<Name>.ts` with `{ items, isLoading, error, hasMore, loadMore, refresh, create,
  update, remove }` and `use<Type>(id)`. Local: a persisted Zustand store behind it, with counts, flags and embedded
  parents (`<field>_`) computed from the other stores. Connected: React Query (`useInfiniteQuery` on the query route,
  `expand`, optimistic update and remove, refetch of the collections that count or embed this one). New apps get
  all of it; an app that has hooks gets the missing ones; an older app that reads stores directly is unchanged.
- *Types.* `data/types.ts` types `<field>_` (the embedded parent, optional) and `<Type>Input` (what a create takes).
- *Rules and prompts.* `TECH_RULES` "State" and the coder instructions are rewritten around the hooks; the new-screen,
  edit and repair prompts list the app's hooks; the coder prompt now documents how to change the data (`patch_manifest`
  on `/collections/...`).
- *Boundary.* `data_layer_boundary` in the policy gate (`verify/gates/data-boundary.ts`), only for apps with a hook
  layer, only for an *added* violation, root layout exempt.
- *Connect and disconnect.* Untouched hooks are swapped for the other mode's version with no model call
  (`swapDataLayer`); only edited hooks (and the stores they still import) go to the model, never screens. The
  conversion prompts know the query route and add the hook rules (same returned shape, `mutate` not `mutateAsync`,
  optimistic update and remove, `useInfiniteQuery`).
- *Edit context.* `selectFiles` follows a screen to its hook and on to the store behind it.
- *Eval.* Two "data" tasks (pin, favorites) were appended to `eval/tasks.ts`. No hook-layer fixture was created, so they
  run against the existing fixtures.

Found on the way: `pickTargets` treated every `stores/` file as a target in both directions, so a disconnect would
have sent just-restored stores to the model (fixed: connect only). The render gate shared one window, and with it one
React Query cache, across runs, so a second app using a key like `["posts"]` was answered with the first app's data
(fixed: a window that made server calls is dropped; the new tests exposed it).

**The pin edit.** The first hook-layer generation test asked a question instead of building "pin a post" in every
hook-arm trial. One cause is now fixed with some confidence: the coder prompt showed the manifest without its
collections and never said the data model could be changed with `patch_manifest`, so a request that needs a new
stored field had no documented way to be built. A scripted replay of that edit (new field, a `pin` action in the
hook, a screen change) passes every gate and reaches `doc.data` (`hook-edit.test.ts`), so the engine is not the
blocker. **Whether the model now builds it is not tested**: that needs a model run, which was not made.

**Not verified in phase 4:** any run of the model with the new prompts (generation compliance, the pin edit, the model
converting an edited hook); the browser preview of a hook-layer app; `npm run build`. **Known limits:** local hooks
do not apply delete rules or unique sets (only the connected server does); the local `toggle` assumes one user; the
type check reports an unknown key in an object literal as a warning (TS2353 is not in its blocking list), so a write of
a field the data model lacks is not stopped by it; `create` returns nothing and is not optimistic; the connected
`toggle` needs a signed-in user.

**Phase 3 as built, and where it differs from §6.** The design proposed one shared in-memory engine that the local
backend, the render gate and the preview would all call. What was built is smaller and, I think, better: the
render gate runs a screen's REST calls through the **real op dispatcher** (`app-ops.ts`) on a real in-memory
provider (`app-backend/memory.ts`), so rules, query validation, expansion and derived values are not written
twice. `shared/app-runtime/rest-ops.ts` holds the one REST-to-op table for TypeScript. Two parts of the design were
**not** done, on purpose: (1) the on-device `LocalBackend` is not rebuilt on the engine. A generated app that is
not connected keeps its data in Zustand and never calls `@/lib/api`, so `LocalBackend` only serves apps from
before queries existed; it now answers a query with "Queries need a connected backend". (2) The browser preview of
a *connected* app already goes to the real server (`ServerBackend`), so it already applies the rules; it only
needed the `query` route, which is added. The render gate drops access rules (it checks that screens render and
run, and its sample user would fail owner rules on seed rows). The in-memory provider was checked against real
Postgres on 308 filter x sort x page-size combinations over data with ties, nulls and shared timestamps (identical
rows, identical order); that comparison is not in the suite, but `memory.test.ts` holds the scenarios.

Phase 1 and 2 as built (this section is the source of truth where it differs from the text above):

- **Done.** `access` presets and rules enforced in `runAppOp`; `ownerId` on every record; `relation` fields with
  real foreign keys and `onDelete`; `unique` sets; `derived` count / per-user flag; `POST .../collections/:name/query`
  with filters, sorting, keyset paging, `$me` and `expand`; parents-first table creation and seeding; the
  self-host export server (new files and route); the foundation prompt teaches `relation`, `unique`, `derived`.
- **Phase 4** (the hook layer, `TECH_RULES`, conversion, typing `author_`) is described at the top of this section. `PLATFORM_API_DOCS` documents only `@/theme` and was not changed: the hooks are described per request, from the app's own files.
- **Differences from §4-§7.** `expand` is done in the dispatcher (a query on the parent collection through the same
  rules) rather than in the provider. Record types mark `ownerId` and derived fields **optional**, so existing
  generated code that builds a record without them still type-checks. `derived` and `unique` are dropped, like
  `access`, unless the plan has a sign-in screen. Date sort keys compare at millisecond precision (a cursor carries
  milliseconds; the column has microseconds). Writes answer the record without derived values. `ne` also matches
  rows where the field is empty. Query sorts are limited to createdAt, updatedAt, number and date fields.
- **Found and fixed on the way.** Edits changed `data/types.ts` but never `doc.data`; they now do (§9 in
  `architecture.md`). `ON DELETE RESTRICT` reports SQLSTATE 23001, not 23503, found only by running the data layer
  against a real Postgres.
- **How it was verified.** Unit tests, plus one run of the real data layer and dispatcher against an in-process
  Postgres (PGlite, installed in a scratch folder, not a dependency): schema and foreign keys, seeding order, unique,
  cascade and restrict, derived counts per viewer, owner-atomic updates, paging across ties and nulls in both
  directions, two-key sorts, every filter and `$me`, expansion, and upgrading tables created before these existed.
  That run is not part of the test suite. **Not verified:** CloudHike's own Postgres (its extensions, limits and
  permissions) and its auth service; an AI actually choosing relations, `unique` and `derived` well.

## 13. Open questions

1. Adopt the data-hook layer (§10), pending the spike? And should the planner require a backend for inherently
   multi-user prompts (§10.8)?
2. Should the default for a *new* collection in an app with sign-in be `shared` or `private`? (This design says
   `shared` for social-shaped apps, `private` for personal-data apps, chosen by the planner.)
3. Is `ownerId`-only ownership enough, or do you need "owner of the parent row" rules (post owner moderates
   comments) in v1? Excluded here because it needs a join in every write check.
4. CloudHike specifics I could not confirm from code: session token format (affects §5.2 caching), whether its
   Postgres is configured to allow foreign keys and the DDL the adapter runs under `DIRECT_URL`, and any
   per-project table or connection limits.
