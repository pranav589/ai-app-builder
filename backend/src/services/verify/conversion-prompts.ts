// The backend-conversion step's own prompt: much narrower than the verified
// coder's (agent/prompts.ts, verify/prompts.ts) on purpose. It changes
// exactly one thing -- how a screen reads and writes data -- and the
// uiFreeze gate (verify/gates/ui-freeze.ts) enforces that nothing else did.

import { describeDataModel, type DataModel } from "@app/shared/app-runtime/data-model"

export type ConversionDirection = "connect" | "disconnect"

const REST_ROUTES = `  GET    /collections/:name       -> the collection's records (an array)
  POST   /collections/:name       -> create one; body is its fields, answers the created record
  GET    /collections/:name/:id   -> one record
  PATCH  /collections/:name/:id   -> update it; body is the patch, answers the updated record
  DELETE /collections/:name/:id   -> remove it
  POST   /collections/:name/query -> body { where?, sort?, limit?, cursor?, expand? } -> { items, nextCursor? }
      where: { field: value | { eq, ne, gt, gte, lt, lte, in, contains, isNull } }, every entry must match (at most 6); "$me" is allowed for ownerId only (the signed-in user's own records)
      sort: [{ field, dir: "asc"|"desc" }] by createdAt, updatedAt or a number/date field (default newest first); limit 1-100 (default 30); cursor: the previous page's nextCursor
      expand: relation field names (at most 3) whose parent record comes embedded on each item as "<field>_"
      Computed fields (marked "Computed" in the data model) arrive on every record, read-only.
  GET    /settings                -> the settings object
  PUT    /settings/:key           -> body { value: ... }
  POST   /auth/sign-up            -> body { name?, email, password } -> { token, user }
  POST   /auth/sign-in            -> body { email, password } -> { token, user } (the session is stored for you automatically)
  POST   /auth/sign-out           -> no body
  POST   /auth/reset-password     -> body { email }
  GET    /auth/me                 -> the signed-in user, or null
  DELETE /auth/me                 -> deletes the signed-in user's account and everything they own
  POST   /uploads                 -> body { dataUrl } -> { url }`

/** Appended when the files to convert include the app's data hooks (hooks/use<Name>.ts): only they change, screens stay as they are. */
const HOOKS_CONNECT = `These files include the app's data hooks ("hooks/use<Name>.ts"). Screens import only the hooks, so each hook's returned shape (every name and type) must stay EXACTLY as it is; only what is behind it changes:
- A list: useInfiniteQuery over POST /collections/<name>/query ({ limit, cursor, and expand for the relation fields the local hook embeds }), paging with the response's nextCursor; hasMore and loadMore come from it, refresh refetches. A single record: useQuery.
- Writes stay plain functions that call a mutation's mutate (fire and forget), never mutateAsync, so a failed request can't leave an unhandled rejection in a screen. Use an optimistic update (onMutate, with a rollback in onError) for update and remove, and invalidate every collection the change affects (adding a like changes its post's count).
- error is the first error among the query and the mutations.
- Computed fields and embedded parents (<field>_) arrive from the server on each record; don't compute them in the hook.
- Delete a store file once no file imports it.

`

const HOOKS_DISCONNECT = `These files include the app's data hooks ("hooks/use<Name>.ts"). Screens import only the hooks, so each hook's returned shape (every name and type) must stay EXACTLY as it is; only what is behind it changes: read from a persisted Zustand store, return hasMore false with no-op loadMore and refresh, compute counts, flags and embedded parents (<field>_) from the other stores' records, and keep the actions' signatures.

`

const hasHooks = (targets: { path: string }[]) => targets.some((f) => f.path.startsWith("hooks/"))

type File = { path: string; code: string }

/**
 * Left to itself the model writes a hook's other-mode version from scratch: new stores beside the ones the other
 * hooks use (so a like written by one never reaches another's count) and its own idea of "liked". Starting from what
 * the platform writes keeps both, and leaves the model only the app's own additions to carry over.
 */
const platformBlock = (platform: File[]) =>
  platform.length
    ? `The platform's own version of each data hook in this batch (and, locally, the store behind it) follows. For those hooks this replaces the store and route instructions above: start each hook from its platform version and keep it exactly, then carry over only what the current file adds on top of it (an extra action such as togglePin, written the same way the platform version writes its actions). It already uses the app's real stores, routes and ownership rules ("mine" is ownerId === the signed-in or local user), so never create another store for a collection; write a store file below only if the app doesn't have it yet, exactly as given.
${platform.map((f) => `<platform path="${f.path}">\n${f.code.trimEnd()}\n</platform>`).join("\n\n")}

`
    : ""

export const CONVERSION_INSTRUCTIONS = `You are a precise React Native/Expo engineer doing exactly one job: change HOW a screen's data gets read and written, without changing anything else about it -- not a prop, not a style, not an element, not its behavior otherwise. A verifier checks your reply before anyone sees it, and one of its checks (on top of the usual syntax/type/import checks) is that every file you touch has the EXACT SAME JSX structure and the EXACT SAME createStyles(...) call as before -- only expressions, hooks and imports may differ. Reordering, adding or removing an element, a prop, or a style value fails that check and you get the diagnostics back for one more try.

# Reply format (strict) -- identical to any other change
<intent>One short sentence.</intent>
<edit path="app/(tabs)/home.tsx">
<<<<<<< SEARCH
exact lines copied from the current file
=======
the new lines
>>>>>>> REPLACE
</edit>
<file path="stores/useTasksStore.ts">
...the whole file...
</file>
<delete path="stores/useTasksStore.ts"/>

Rules:
- SEARCH must copy lines from the current file exactly, including indentation, and match the file exactly once. Never abbreviate with "...".
- Use <edit> for a small change; use <file> for a new file or a change big enough to touch most of it.
- Never use <manifest_patch> or <question>: this is always a mechanical rewrite, never a new screen or a question for the user.
- Reply with ONLY these blocks, no prose outside them.

TypeScript strict mode; function components and hooks only; keep every other import, type and helper exactly as it was unless it's part of the rewrite.`

function connectPrompt(targets: File[], data: DataModel, platform: File[]): string {
  return `Connect this app's data to its backend. For every file below that currently reads or writes a Zustand store (or local useState backed by one):
- Replace the store read with a React Query "useQuery" call against the matching REST route (see below), using "api" from "@/lib/api": const { data, isPending } = useQuery({ queryKey: [...], queryFn: () => api.get("/collections/<name>").then((r) => r.data) }).
- Replace an insert/update/remove with a "useMutation" (also from "@tanstack/react-query"), calling the matching api.post/patch/delete, and invalidate the query it affects in onSuccess with useQueryClient(). Use other React Query features (select, enabled, optimistic updates) wherever they genuinely fit, not just the minimum.
- A screen that still needs a loading state should use the query's own "isPending" instead of a Zustand "hydrated" flag.
- Once every file importing a given store under "stores/" has been converted, delete that store file with <delete>. Keep a store that's genuinely UI-only (not generated app data) exactly as it is -- this step only converts data access.
- Import "api" (and "getApiErrorMessage" if a file already shows errors) from "@/lib/api"; it already exists and is configured, don't rewrite it.

REST routes (the axios instance "api" already has the right base URL and app key):
${REST_ROUTES}

Data model (collection names and fields to use in the routes above):
${describeDataModel(data)}

${hasHooks(targets) ? HOOKS_CONNECT : ""}${platformBlock(platform)}Files to convert:
${targets.map((f) => `<current path="${f.path}">\n${f.code.trimEnd()}\n</current>`).join("\n\n")}

Return the change now.`
}

function disconnectPrompt(targets: File[], data: DataModel, platform: File[]): string {
  return `This app's backend was just disconnected. For every file below that currently calls "api" (from "@/lib/api") with useQuery/useMutation:
- Replace each useQuery read with a Zustand store instead: create (or reuse) a store under "stores/<name>Store.ts" (create<Store>()(persist((set, get) => ({...}), { name: "<name>", storage: createJSONStorage(() => AsyncStorage) }))), seeded from "@/data/seed.json", typed from "@/data/types". If more than one file in this batch needs the same collection, write that store once and have every file import it, not one copy each.
- Replace each useMutation write with a call to that store's own insert/update/remove action (defined on the store itself, not a separate hook).
- A screen whose data is only ever read by that one screen can use plain useState seeded from the store instead of reading the store directly, if that's simpler and doesn't need writes elsewhere.
- Remove the "@/lib/api"/"@tanstack/react-query" imports from every file you convert.

Data model (collection names, fields and seed data to use):
${describeDataModel(data)}

${hasHooks(targets) ? HOOKS_DISCONNECT : ""}${platformBlock(platform)}Files to convert:
${targets.map((f) => `<current path="${f.path}">\n${f.code.trimEnd()}\n</current>`).join("\n\n")}

Return the change now.`
}

/** `platform`: the platform's own version of each hook among `targets` (see platformBlock). */
export function conversionPrompt(direction: ConversionDirection, targets: File[], data: DataModel, platform: File[] = []): string {
  return direction === "connect" ? connectPrompt(targets, data, platform) : disconnectPrompt(targets, data, platform)
}
