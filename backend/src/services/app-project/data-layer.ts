// The app's data layer, written from its data model: one hook per collection (hooks/use<Name>.ts) that every
// screen reads and writes through, and, while no backend is connected, a persisted Zustand store behind it
// (stores/use<Name>Store.ts). Screens never import the store, axios or React Query, so connecting a backend
// rewrites only these files and no screen changes. They are ordinary app code once written: the AI edits
// them like any other file (a feature action such as "pin" goes in the hook).
//
// Written by a template and not by the model: every collection gets the same, consistent shape for free, and
// screens built in parallel can't clash over a store file. Each mode is regenerated whole, so conversion can
// tell an untouched file (swap it deterministically) from an edited one (ask the model).

import {
  collectionPascalName,
  collectionTypeName,
  dependents,
  derivedSource,
  type DataCollection,
  type DataModel,
} from "@app/shared/app-runtime/data-model"
import { emptyValues } from "@app/shared/app-runtime/field-values"
import type { FileMap } from "@app/shared/verify/types"
import type { AppClient, HookShape } from "../app-backend/app-client"
import { AUTH_DESCRIPTION, AUTH_HOOK, AUTH_STORE, LOCAL_OWNER, hasAccounts, localAuthHook, localAuthStore } from "./auth-layer"
import { SETTINGS_HOOK, describeSettings } from "./settings-layer"

/** Before a backend is connected the hooks wrap local stores; after, the connected client writes them. */
export type DataLayerMode = "local" | AppClient

/** The query endpoint embeds at most this many parents per record (shared/app-runtime/query.ts). */
const MAX_EXPAND = 3

const ident = (name: string) => name.replace(/[^A-Za-z0-9]+(\w)?/g, (_, c: string | undefined) => (c ? c.toUpperCase() : "")).replace(/^\d+/, "")

type Names = { hook: string; one: string; store: string; type: string; input: string; patch: string; rows: string }
function names(c: DataCollection): Names {
  const plural = `use${collectionPascalName(c.name)}`
  const type = collectionTypeName(c.name)
  const one = `use${type}`
  return { hook: plural, one: one === plural ? `${plural}Item` : one, store: `${plural}Store`, type, input: `${type}Input`, patch: `${type}Patch`, rows: `${ident(c.name)}Rows` }
}

export const hookPath = (c: DataCollection) => `hooks/${names(c).hook}.ts`
export const storePath = (c: DataCollection) => `stores/${names(c).store}.ts`

/** Relation fields whose parent a query embeds (under `<field>_`). */
const expandFields = (c: DataCollection, data: DataModel) =>
  c.fields.filter((f) => f.type === "relation" && f.to && data.collections.some((x) => x.name === f.to)).slice(0, MAX_EXPAND)

/** A junction such as likes (post + the signed-in user): a hook for it gets `toggle(<id>)`. */
function toggleField(c: DataCollection): string | null {
  const [f] = c.fields
  if (c.fields.length !== 1 || f.type !== "relation") return null
  return (c.unique ?? []).some((set) => set.length === 2 && set.includes(f.name) && set.includes("ownerId")) ? f.name : null
}

/** From version 6 the parameter is never the bare field name: a field called `class` made the whole hook invalid JavaScript. */
function toggleShape(c: DataCollection, version: HookVersion): HookShape["toggle"] {
  const field = toggleField(c)
  if (!field) return null
  const param = version >= 6 ? `${ident(field)}Id` : field
  return { field, param, entry: param === field ? field : `${field}: ${param}` }
}

/** Everything a client needs to write one collection's hook. */
function hookShape(c: DataCollection, data: DataModel, version: HookVersion): HookShape {
  const n = names(c)
  return {
    collection: c,
    model: data,
    hook: n.hook,
    one: n.one,
    type: n.type,
    input: n.input,
    patch: n.patch,
    expand: expandFields(c, data).map((f) => f.name),
    toggle: toggleShape(c, version),
    refetch: [c.name, ...dependents(c, data).map((d) => d.name)],
    messages: version >= 2 ? messages(c) : null,
    returnsCreated: version >= 3,
  }
}

/** "MealPlan" -> "Meal plan added". A like or a bookmark is its own feedback, so a junction only reports errors. */
function messages(c: DataCollection): NonNullable<HookShape["messages"]> {
  if (toggleField(c)) return {}
  const label = names(c).type.replace(/([a-z0-9])([A-Z])/g, (_, a: string, b: string) => `${a} ${b.toLowerCase()}`)
  return { created: `${label} added`, updated: `${label} updated`, removed: `${label} deleted` }
}

// ---------------------------------------------------------------- local

// With no backend there is one user: what they create carries this owner, and seed records (other people's)
// carry none, so "liked by me" and toggle mean the same as they do once connected.
const mine = (x: string) => `${x}.ownerId === ${JSON.stringify(LOCAL_OWNER)}`

function storeSource(c: DataCollection, appSlug: string, version: HookVersion): string {
  const n = names(c)
  const created = `{ ...values, id: \`\${Date.now().toString(36)}\${Math.random().toString(36).slice(2, 8)}\`, ownerId: ${JSON.stringify(LOCAL_OWNER)}, createdAt: new Date().toISOString() }`
  // A create leaves its photos out (data/types.ts: they come later, from the seed images or an upload), so until then
  // the new record is short of what its type says, as it is on a server.
  const item = version >= 5 ? `const item = ${created} as ${n.type}` : `const item: ${n.type} = ${created}`
  // A "states" collection's own records are `State`.
  const state = version >= 6 && n.type === "State" ? "StoreState" : "State"
  const upgrades = version >= 7
  const add = version >= 3
    ? `add: (values) => {
        ${item}
        set((s) => ({ items: [item, ...s.items] }))
        return item
      },`
    : `add: (values) =>
        set((s) => ({ items: [${created}, ...s.items] })),`
  return `import AsyncStorage from "@react-native-async-storage/async-storage"
import { create } from "zustand"
import { createJSONStorage, persist } from "zustand/middleware"
import seed from "@/data/seed.json"
import type { ${n.type}, ${n.input}, ${n.patch} } from "@/data/types"

type ${state} = {
  items: ${n.type}[]
  add: (values: ${n.input}) => ${version >= 3 ? n.type : "void"}
  update: (id: string, patch: ${n.patch}) => void
  remove: (id: string) => void
}
${upgrades ? `
// What a record saved before a field was added holds for it.
const EMPTY = ${JSON.stringify(emptyValues(c.fields))}
` : ""}
export const ${n.store} = create<${state}>()(
  persist(
    (set) => ({
      items: seed.collections${/^[A-Za-z_]\w*$/.test(c.name) ? `.${c.name}` : `[${JSON.stringify(c.name)}]`} as unknown as ${n.type}[],
      ${add}
      update: (id, patch) => set((s) => ({ items: s.items.map((x) => (x.id === id ? ({ ...x, ...patch, updatedAt: new Date().toISOString() } as ${n.type}) : x)) })),
      remove: (id) => set((s) => ({ items: s.items.filter((x) => x.id !== id) })),
    }),
    { name: ${JSON.stringify(`${appSlug}:${c.name}`)}, storage: createJSONStorage(() => AsyncStorage)${upgrades ? `, merge: (saved, now) => ({ ...now, items: ((saved as Partial<${state}> | undefined)?.items ?? now.items).map((x) => ({ ...EMPTY, ...x })) })` : ""} }
  )
)
`
}

/** Other collections a local hook reads to fill in counts, flags and embedded parents. */
function joins(c: DataCollection, data: DataModel): DataCollection[] {
  const wanted = new Set<string>()
  for (const d of Object.values(c.derived ?? {})) wanted.add(derivedSource(d).split(".")[0])
  for (const f of expandFields(c, data)) wanted.add(f.to!)
  wanted.delete(c.name)
  return data.collections.filter((x) => wanted.has(x.name))
}

function localHook(c: DataCollection, data: DataModel, version: HookVersion): string {
  const toasts = version >= 2
  const n = names(c)
  const said = toasts ? messages(c) : {}
  const write = (name: "create" | "update" | "remove", text: string | undefined) => (text ? `${name}: announce(${JSON.stringify(text)}, ${name}),` : `${name},`)
  const others = joins(c, data)
  const rowsOf = (name: string) => (name === c.name ? "rows" : names(data.collections.find((x) => x.name === name)!).rows)
  const props: string[] = []
  // Sorted: the stored model comes back from jsonb with its keys reordered, and connecting tells an untouched hook
  // from an edited one by regenerating it, so the output can't depend on key order.
  for (const [field, d] of Object.entries(c.derived ?? {}).sort(([a], [b]) => a.localeCompare(b))) {
    const [source, via] = derivedSource(d).split(".")
    props.push(
      `${field}: ${"count" in d ? `${rowsOf(source)}.filter((x) => x.${via} === r.id).length` : `${rowsOf(source)}.some((x) => x.${via} === r.id && ${mine("x")})`}`
    )
  }
  for (const f of expandFields(c, data)) props.push(`${f.name}_: ${rowsOf(f.to!)}.find((x) => x.id === r.${f.name}) ?? null`)

  const toggle = toggleShape(c, version)
  // Like a backend's foreign keys, from version 4: a record can't point at one that doesn't exist (a typed invite code, a deleted post).
  const links = version >= 4 ? c.fields.filter((f) => f.type === "relation" && f.to && data.collections.some((x) => x.name === f.to)) : []
  const parents = [...new Set(links.map((f) => f.to!))].map((name) => data.collections.find((x) => x.name === name)!)
  const stores = [...others, ...parents.filter((p) => p.name !== c.name && !others.includes(p))]
  const imports = [
    `import { ${n.store} } from "@/stores/${n.store}"`,
    ...stores.map((o) => `import { ${names(o).store} } from "@/stores/${names(o).store}"`),
    `import type { ${version >= 3 ? `${n.type}, ${n.input}` : n.type} } from "@/data/types"`,
    ...(said.created || links.length ? [`import { ${[...(said.removed || said.updated ? ["announce"] : []), ...(links.length ? ["toast"] : [])].join(", ")} } from "@/toast"`] : []),
  ]
  const read = props.length
    ? `function ${n.hook}Rows(): ${n.type}[] {
  const rows = ${n.store}((s) => s.items)
${others.map((o) => `  const ${names(o).rows} = ${names(o).store}((s) => s.items)`).join("\n")}
  return rows.map((r) => ({
    ...r,
${props.map((p) => `    ${p},`).join("\n")}
  }))
}
`
    : `function ${n.hook}Rows(): ${n.type}[] {
  return ${n.store}((s) => s.items)
}
`
  return `${imports.join("\n")}

${read}
export function ${n.hook}() {
  const items = ${n.hook}Rows()
${
    links.length
      ? `  const add = ${n.store}((s) => s.add)
${parents.map((p) => `  const ${names(p).rows} = ${names(p).store}((s) => s.items)`).join("\n")}
  // A promise, as with a backend, so screens await it the same way either way; undefined, as there, when it points at a record that doesn't exist.
  const create = (values: ${n.input}) => {
    if (${links.map((f) => `(typeof values.${f.name} === "string" && values.${f.name} !== "" && !${names(parents.find((p) => p.name === f.to)!).rows}.some((x) => x.id === values.${f.name}))`).join(" || ")}) {
      toast.error("That no longer exists.")
      return Promise.resolve<${n.type} | undefined>(undefined)
    }
    const item = add(values)
${said.created ? `    toast.success(${JSON.stringify(said.created)})\n` : ""}    return Promise.resolve<${n.type} | undefined>(item)
  }
`
      : version >= 3
      ? `  const add = ${n.store}((s) => s.add)
  // A promise, as with a backend, so screens await it the same way either way.
  const create = (values: ${n.input}) => Promise.resolve<${n.type} | undefined>(add(values))
`
      : `  const create = ${n.store}((s) => s.add)
`
  }  const update = ${n.store}((s) => s.update)
  const remove = ${n.store}((s) => s.remove)
  const error = null as Error | null
  return {
    items,
    isLoading: false,
    error,
    hasMore: false,
    loadMore: () => {},
    refresh: () => {},
    ${links.length ? "create," : write("create", said.created)}
    ${write("update", said.updated)}
    ${write("remove", said.removed)}${
      toggle
        ? `
    toggle: (${toggle.param}: string) => {
      const hit = items.find((x) => x.${toggle.field} === ${toggle.param} && ${mine("x")})
      if (hit) remove(hit.id)
      else create({ ${toggle.entry} })
    },`
        : ""
    }
  }
}

export function ${n.one}(id: string | undefined) {
  const item = ${n.hook}Rows().find((x) => x.id === id)
  const error = null as Error | null
  return { item, isLoading: false, error }
}
`
}

/** A collection named "auth" would own hooks/useAuth.ts itself, so such an app gets no account hook. */
const withAuth = (data: DataModel) => hasAccounts(data) && !data.collections.some((c) => hookPath(c) === AUTH_HOOK)

/** Each hook and the local store behind it: one per collection, plus the account hook in an app with sign-in. */
const units = (data: DataModel) => [
  ...data.collections.map((c) => ({ hook: hookPath(c), store: storePath(c) })),
  ...(withAuth(data) ? [{ hook: AUTH_HOOK, store: AUTH_STORE }] : []),
]

/**
 * Each change to what the hooks offer screens is a new version, and the earlier ones are kept so an app's untouched
 * hooks are still recognised (upgradedHooks, swapDataLayer). 1: before apps showed messages. 2: messages after every
 * write. 3: create() resolves to the new record. 4: locally, create() fails (undefined) when it points at a record that doesn't exist. 5: the local store's create
 * type-checks for a collection with photos (the hook is as in 4). 6: toggle's parameter is named `<field>Id`, and a "states" collection's store type-checks. 7: the local
 * store fills in the fields its saved records are older than.
 */
export type HookVersion = 1 | 2 | 3 | 4 | 5 | 6 | 7
const HOOK_VERSION: HookVersion = 7
const EARLIER_VERSIONS: HookVersion[] = [1, 2, 3, 4, 5, 6]

/** The hook files (and, locally, the stores behind them) for every collection. `appSlug` namespaces the stored data per app, like the stored session. */
export function dataLayerFiles(data: DataModel, mode: DataLayerMode, appSlug: string, version: HookVersion = HOOK_VERSION): FileMap {
  const out: FileMap = {}
  for (const c of data.collections) {
    out[hookPath(c)] = mode === "local" ? localHook(c, data, version) : mode.collectionHook(hookShape(c, data, version))
    if (mode === "local") out[storePath(c)] = storeSource(c, appSlug, version)
  }
  if (withAuth(data)) {
    out[AUTH_HOOK] = mode === "local" ? localAuthHook() : mode.authHook()
    if (mode === "local") out[AUTH_STORE] = localAuthStore(appSlug)
  }
  return out
}

/** A build adds hooks for collections that have none, but only to an app that already has a hook layer or is being built from nothing: an older app that reads its stores directly keeps doing so. */
export function missingDataLayer(existing: FileMap, data: DataModel, mode: DataLayerMode, appSlug: string, freshApp: boolean): FileMap {
  if (!freshApp && !Object.keys(existing).some((p) => p.startsWith("hooks/"))) return {}
  return Object.fromEntries(Object.entries(dataLayerFiles(data, mode, appSlug)).filter(([p]) => !(p in existing)))
}

/** The connected client's hook for each named collection: what an edit that adds a collection to a connected app gets. */
export function connectedHooks(data: DataModel, names: string[], client: AppClient): FileMap {
  return Object.fromEntries(data.collections.filter((c) => names.includes(c.name)).map((c) => [hookPath(c), client.collectionHook(hookShape(c, data, HOOK_VERSION))]))
}

/** The platform's own version, in `mode`, of each given hook and (locally) the store behind it: what converting a hook the AI edited starts from, so it keeps the app's real stores and ownership rules. */
export function platformVersions(hooks: string[], data: DataModel, mode: DataLayerMode, appSlug: string): FileMap {
  const all = dataLayerFiles(data, mode, appSlug)
  const out: FileMap = {}
  for (const { hook, store } of units(data)) {
    if (!hooks.includes(hook)) continue
    out[hook] = all[hook]
    if (all[store] !== undefined) out[store] = all[store]
  }
  return out
}

/** An app built before the account hook existed gets it on its next edit, so its sign-in screens can be wired up then. */
export function missingAuthLayer(existing: FileMap, data: DataModel, mode: DataLayerMode, appSlug: string): FileMap {
  if (!withAuth(data) || existing[AUTH_HOOK] !== undefined || !Object.keys(existing).some((p) => p.startsWith("hooks/"))) return {}
  return Object.fromEntries(Object.entries(dataLayerFiles(data, mode, appSlug)).filter(([p]) => p === AUTH_HOOK || p === AUTH_STORE))
}

const importsStore = (files: FileMap, skip: string, store: string) =>
  Object.entries(files).some(([p, code]) => p !== skip && code.includes(`@/stores/${store}"`))

/**
 * Connecting, disconnecting or changing client: a hook still exactly as this module wrote it for `from` is swapped
 * for `to`'s version with no model call. An edited hook (a feature action, say) is left alone for the model to
 * convert, and so is any store something still imports.
 */
export function swapDataLayer(files: FileMap, data: DataModel, from: DataLayerMode, to: DataLayerMode, appSlug: string): FileMap {
  const was = [HOOK_VERSION, ...EARLIER_VERSIONS].map((v) => dataLayerFiles(data, from, appSlug, v))
  const now = dataLayerFiles(data, to, appSlug)
  // `to`'s earlier hooks are just as untouched: they are there when a connection is repaired.
  const earlier = EARLIER_VERSIONS.map((v) => dataLayerFiles(data, to, appSlug, v))
  const out: FileMap = { ...files }
  const dropped: string[] = []
  for (const { hook, store } of units(data)) {
    if (files[hook] === undefined || ![...was, ...earlier].some((v) => files[hook] === v[hook])) continue
    out[hook] = now[hook]
    if (to === "local") out[store] = now[store]
    else if (from === "local" && was.some((v) => files[store] === v[store])) dropped.push(store)
  }
  for (const path of dropped) {
    const store = path.replace(/^stores\//, "").replace(/\.ts$/, "")
    if (!importsStore(out, path, store)) delete out[path]
  }
  return out
}

/**
 * An app's hooks still exactly as an earlier version wrote them, as written today: its next edit or build takes them.
 * Locally the store goes with its hook (the hook relies on what the store's add returns), so both must be untouched.
 */
export function upgradedHooks(existing: FileMap, data: DataModel, mode: DataLayerMode, appSlug: string): FileMap {
  const now = dataLayerFiles(data, mode, appSlug)
  const earlier = EARLIER_VERSIONS.map((v) => dataLayerFiles(data, mode, appSlug, v))
  const out: FileMap = {}
  for (const c of data.collections) {
    const hook = hookPath(c)
    const store = storePath(c)
    // Two versions can share a hook and differ in its store, so each is compared whole.
    const untouched = earlier.some((v) => existing[hook] !== undefined && existing[hook] === v[hook] && (mode !== "local" || existing[store] === v[store]))
    if (!untouched) continue
    out[hook] = now[hook]
    if (mode === "local") out[store] = now[store]
  }
  return out
}

// Field lists are compared whatever their order: a stored model comes back with its fields reordered.
const sameWords = (line: string) => (line.match(/\w+/g) ?? []).sort().join(" ")

/**
 * The hooks and local stores that change with the data model (a field added, a collection that now points at another).
 * One still as this module wrote it is written anew. In one the AI edited only the lines that list fields are, where
 * they are still the platform's: a hook that doesn't name a new field's column neither reads nor saves it.
 */
export function hooksForModel(files: FileMap, before: DataModel, after: DataModel, mode: DataLayerMode): FileMap {
  const out: FileMap = {}
  for (const c of after.collections) {
    const [hook, store] = [hookPath(c), storePath(c)]
    if (files[hook] === undefined || !before.collections.some((x) => x.name === c.name)) continue
    const slug = /name: "([^"]*):[^":]*", storage/.exec(files[store] ?? "")?.[1]
    if (mode === "local" && slug === undefined) continue
    const was = dataLayerFiles(before, mode, slug ?? "")
    const now = dataLayerFiles(after, mode, slug ?? "")
    for (const path of mode === "local" ? [hook, store] : [hook]) {
      if (was[path] === now[path]) continue
      const next = files[path] === was[path] ? now[path] : withChangedLines(files[path], was[path].split("\n"), now[path].split("\n"))
      if (next !== files[path]) out[path] = next
    }
  }
  return out
}

function withChangedLines(code: string, was: string[], now: string[]): string {
  if (was.length !== now.length) return code
  const lines = code.split("\n")
  for (const [i, line] of was.entries()) {
    if (line === now[i]) continue
    const at = lines.findIndex((l) => sameWords(l) === sameWords(line))
    if (at >= 0) lines[at] = now[i]
  }
  return lines.join("\n")
}

/**
 * One line per hook the AI wrote itself (a public API, a calculation), with its own comment. An edit is shown only the
 * hooks its screens import already, so without this it looked for a forecast in the past readings it could see.
 */
function describeOwnHooks(files: FileMap, data: DataModel): string {
  const known = new Set([...data.collections.map(hookPath), AUTH_HOOK, SETTINGS_HOOK])
  return Object.entries(files)
    .filter(([p]) => /^hooks\/\w+\.tsx?$/.test(p) && !known.has(p))
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([path, code]) => {
      const name = /export (?:function|const) (use\w+)/.exec(code)?.[1]
      if (!name) return []
      const about = /\/\*\*((?:(?!\*\/)[\s\S])*)\*\/\s*export (?:function|const) use/.exec(code)?.[1].replace(/\s*\n\s*\*?\s*/g, " ").trim()
      const returns = /\n {2}return (\{[^\n]*\})/.exec(code)?.[1]
      return [`- import { ${name} } from "@/${path.replace(/\.tsx?$/, "")}"${returns ? ` -> ${returns}` : ""}${about ? `: ${about}` : ""}`]
    })
    .join("\n")
}

/** The hooks a request is told about: only collections that really have one in the app (an older app may have none). */
export function describeExistingDataLayer(files: FileMap, data: DataModel): string {
  return [describeHooks(data, data.collections.filter((c) => files[hookPath(c)] !== undefined), files[AUTH_HOOK] !== undefined), describeSettings(files), describeOwnHooks(files, data)].filter(Boolean).join("\n")
}

/** What a screen is told about the layer: the hook names, and what each returns, for the prompt. */
export function describeDataLayer(data: DataModel): string {
  return describeHooks(data, data.collections, withAuth(data))
}

/** `trip_` is the whole parent record, for display; the AI kept filtering children with `e.trip_ === trip.id`, which is never true. */
const expandedNote = (fields: string[]) =>
  `each record has its parent record under ${fields.map((f) => `${f}_`).join(", ")} (for showing it); to filter or match by parent, compare the id field (${fields.map((f) => `e.${f} === parent.id`).join(", ")}), never the _ field`

function describeHooks(data: DataModel, collections: DataCollection[], auth: boolean): string {
  const lines = collections.map((c) => {
    const n = names(c)
    const extras = [
      Object.keys(c.derived ?? {}).length ? `computed ${Object.keys(c.derived!).join(", ")}` : "",
      expandFields(c, data).length ? expandedNote(expandFields(c, data).map((f) => f.name)) : "",
      toggleField(c) ? `toggle(${toggleField(c)}) adds or removes the signed-in user's row` : "",
    ].filter(Boolean)
    return `- import { ${n.hook}, ${n.one} } from "@/hooks/${n.hook}": ${n.hook}() -> { items: ${n.type}[], isLoading, error, hasMore, loadMore(), refresh(), create(values: ${n.input}) -> Promise<${n.type} | undefined> (the new record, with its id; undefined when saving failed, which the hook already reports), update(id, patch: ${n.patch}; null clears a field), remove(id)${toggleField(c) ? ", toggle(id)" : ""} }; ${n.one}(id) -> { item: ${n.type} | undefined, isLoading, error }${extras.length ? ` (${extras.join("; ")})` : ""}`
  })
  const said = collections.length
    ? [
        "Whenever you read items or item (to show, count or look one up), destructure isLoading from the same call too.",
        "Creating, updating and removing already show their own success or error message; don't add an alert for either.",
      ]
    : []
  return [...lines, ...said, ...(auth ? [AUTH_DESCRIPTION] : [])].join("\n")
}
