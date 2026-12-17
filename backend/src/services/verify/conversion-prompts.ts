// The backend-conversion step's own prompt: much narrower than the verified
// coder's (agent/prompts.ts, verify/prompts.ts) on purpose. It changes
// exactly one thing -- how a screen reads and writes data -- and the
// uiFreeze gate (verify/gates/ui-freeze.ts) enforces that nothing else did.

import { describeDataModel, type DataModel } from "@app/shared/app-runtime/data-model"
import type { AppClient } from "../app-backend/app-client"

/** Appended when the files to convert include the app's data hooks (hooks/use<Name>.ts): only they change, screens stay as they are. */
const HOOKS_CONNECT = `These files include the app's data hooks ("hooks/use<Name>.ts"). Screens import only the hooks, so each hook's returned shape (every name and type) must stay EXACTLY as it is; only what is behind it changes:
- A list: useInfiniteQuery, one page at a time, embedding the parents the local hook embeds; hasMore and loadMore come from it, refresh refetches. A single record: useQuery.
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
    ? `The platform's own version of each data hook in this batch (and, locally, the store behind it) follows. For those hooks this replaces the store and backend instructions above: start each hook from its platform version and keep it exactly, then carry over only what the current file adds on top of it (an extra action such as togglePin, written the same way the platform version writes its actions). It already uses the app's real stores, backend calls and ownership rules ("mine" is ownerId === the signed-in or local user), so never create another store for a collection; write a store file below only if the app doesn't have it yet, exactly as given.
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

function connectPrompt(client: AppClient, targets: File[], data: DataModel, platform: File[]): string {
  return `Connect this app's data to its backend. For every file below that currently reads or writes a Zustand store (or local useState backed by one):
${client.guide}
- Use other React Query features (select, enabled, optimistic updates) wherever they genuinely fit, not just the minimum.
- A screen that still needs a loading state should use the query's own "isPending" instead of a Zustand "hydrated" flag.
- Once every file importing a given store under "stores/" has been converted, delete that store file with <delete>. Keep a store that's genuinely UI-only (not generated app data) exactly as it is -- this step only converts data access.

Data model (collection names and fields):
${describeDataModel(data)}

${hasHooks(targets) ? HOOKS_CONNECT : ""}${platformBlock(platform)}Files to convert:
${targets.map((f) => `<current path="${f.path}">\n${f.code.trimEnd()}\n</current>`).join("\n\n")}

Return the change now.`
}

function disconnectPrompt(targets: File[], data: DataModel, platform: File[]): string {
  return `This app's backend was just disconnected. For every file below that currently reads or writes through its backend client with useQuery/useMutation:
- Replace each useQuery read with a Zustand store instead: create (or reuse) a store under "stores/<name>Store.ts" (create<Store>()(persist((set, get) => ({...}), { name: "<name>", storage: createJSONStorage(() => AsyncStorage) }))), seeded from "@/data/seed.json", typed from "@/data/types". If more than one file in this batch needs the same collection, write that store once and have every file import it, not one copy each.
- Replace each useMutation write with a call to that store's own insert/update/remove action (defined on the store itself, not a separate hook).
- A screen whose data is only ever read by that one screen can use plain useState seeded from the store instead of reading the store directly, if that's simpler and doesn't need writes elsewhere.
- Remove the backend client and "@tanstack/react-query" imports from every file you convert.

Data model (collection names, fields and seed data to use):
${describeDataModel(data)}

${hasHooks(targets) ? HOOKS_DISCONNECT : ""}${platformBlock(platform)}Files to convert:
${targets.map((f) => `<current path="${f.path}">\n${f.code.trimEnd()}\n</current>`).join("\n\n")}

Return the change now.`
}

/** `client` is the backend to connect to, null to go back to local data. `platform`: the platform's own version of each hook among `targets` (see platformBlock). */
export function conversionPrompt(client: AppClient | null, targets: File[], data: DataModel, platform: File[] = []): string {
  return client ? connectPrompt(client, targets, data, platform) : disconnectPrompt(targets, data, platform)
}
