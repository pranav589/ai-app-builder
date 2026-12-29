import type { DataCollection, DataModel } from "@app/shared/app-runtime/data-model-types"
import type { FileMap } from "@app/shared/verify/types"

// How a built app talks to its backend: everything about the code it contains. The hook generator, conversion,
// prompts and gates work only through this, so a new provider adds an AppClient (listed in clients.ts) and
// nothing else in the builder changes. Pure: no database or network here.

/** What a collection's generated hook is made from, worked out once for every client (app-project/data-layer.ts). */
export type HookShape = {
  collection: DataCollection
  model: DataModel
  /** Exported names: the list hook, the single-record hook, and the record's types. */
  hook: string
  one: string
  type: string
  input: string
  patch: string
  /** Relation fields whose parent record is embedded under `<field>_`. */
  expand: string[]
  /** Set for a junction such as likes: the hook gets `toggle(<id>)` on `field`, taking `param`; `entry` is the two as an object literal's property. */
  toggle: { field: string; param: string; entry: string } | null
  /** Query keys to refetch after a write: this collection and those that show it. */
  refetch: string[]
  /** What to say after a write (a junction's toggling says nothing). Null writes the hook as it was before apps said anything, to recognise one. */
  messages: { created?: string; updated?: string; removed?: string } | null
  /** create() resolves to the new record (undefined when saving failed), so a screen can attach children to it. False writes the hook as it was before, to recognise one. */
  returnsCreated: boolean
}

export type AppClient = {
  /** The module the root layout imports `queryClient` from. */
  queryClientModule: string
  /** Modules screens never import directly: they read data through hooks. */
  modules: readonly string[]
  /** Project files this client owns; removed on disconnect. */
  paths: readonly string[]
  dependencies: Record<string, string>
  /** The client module and its config. `config` holds only values that are safe to ship inside an app. */
  files(input: { appSlug: string; config: Record<string, string> }): FileMap
  /** A config that reaches nothing, for a copy of the app that must not touch its owner's backend. */
  nowhere: Record<string, string>
  collectionHook(shape: HookShape): string
  authHook(): string
  /** Prompt text telling the model how to read and write through this client when it converts a file. */
  guide: string
  /** This provider's lib/backend-calls.ts (BACKEND_CALLS_PATH), for a provider with server features: what compiled push and API code call. */
  calls?: string
  /** Columns a file's code names that the app's tables don't have, each as a sentence the model can act on. Type checks can't see them: they are strings. */
  columnProblems?(code: string, model: DataModel): string[]
}
