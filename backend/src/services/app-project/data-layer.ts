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
  derivedSource,
  type DataCollection,
  type DataModel,
} from "@app/shared/app-runtime/data-model"
import type { FileMap } from "@app/shared/verify/types"
import { AUTH_DESCRIPTION, AUTH_HOOK, AUTH_STORE, LOCAL_OWNER, connectedAuthHook, hasAccounts, localAuthHook, localAuthStore } from "./auth-layer"

export type DataLayerMode = "local" | "connected"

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

/** Collections whose records embed or count this one, so a change here has to refetch them too. */
const dependents = (c: DataCollection, data: DataModel) =>
  data.collections.filter(
    (d) => d.name !== c.name && (d.fields.some((f) => f.type === "relation" && f.to === c.name) || Object.values(d.derived ?? {}).some((x) => derivedSource(x).split(".")[0] === c.name))
  )

// ---------------------------------------------------------------- local

// With no backend there is one user: what they create carries this owner, and seed records (other people's)
// carry none, so "liked by me" and toggle mean the same as they do once connected.
const mine = (x: string) => `${x}.ownerId === ${JSON.stringify(LOCAL_OWNER)}`

function storeSource(c: DataCollection, appSlug: string): string {
  const n = names(c)
  return `import AsyncStorage from "@react-native-async-storage/async-storage"
import { create } from "zustand"
import { createJSONStorage, persist } from "zustand/middleware"
import seed from "@/data/seed.json"
import type { ${n.type}, ${n.input}, ${n.patch} } from "@/data/types"

type State = {
  items: ${n.type}[]
  add: (values: ${n.input}) => void
  update: (id: string, patch: ${n.patch}) => void
  remove: (id: string) => void
}

export const ${n.store} = create<State>()(
  persist(
    (set) => ({
      items: seed.collections${/^[A-Za-z_]\w*$/.test(c.name) ? `.${c.name}` : `[${JSON.stringify(c.name)}]`} as unknown as ${n.type}[],
      add: (values) =>
        set((s) => ({ items: [{ ...values, id: \`\${Date.now().toString(36)}\${Math.random().toString(36).slice(2, 8)}\`, ownerId: ${JSON.stringify(LOCAL_OWNER)}, createdAt: new Date().toISOString() }, ...s.items] })),
      update: (id, patch) => set((s) => ({ items: s.items.map((x) => (x.id === id ? ({ ...x, ...patch, updatedAt: new Date().toISOString() } as ${n.type}) : x)) })),
      remove: (id) => set((s) => ({ items: s.items.filter((x) => x.id !== id) })),
    }),
    { name: ${JSON.stringify(`${appSlug}:${c.name}`)}, storage: createJSONStorage(() => AsyncStorage) }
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

function localHook(c: DataCollection, data: DataModel): string {
  const n = names(c)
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

  const toggle = toggleField(c)
  const imports = [
    `import { ${n.store} } from "@/stores/${n.store}"`,
    ...others.map((o) => `import { ${names(o).store} } from "@/stores/${names(o).store}"`),
    `import type { ${n.type} } from "@/data/types"`,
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
  const create = ${n.store}((s) => s.add)
  const update = ${n.store}((s) => s.update)
  const remove = ${n.store}((s) => s.remove)
  const error = null as Error | null
  return {
    items,
    isLoading: false,
    error,
    hasMore: false,
    loadMore: () => {},
    refresh: () => {},
    create,
    update,
    remove,${
      toggle
        ? `
    toggle: (${toggle}: string) => {
      const hit = items.find((x) => x.${toggle} === ${toggle} && ${mine("x")})
      if (hit) remove(hit.id)
      else create({ ${toggle} })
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

// ---------------------------------------------------------------- connected

function connectedHook(c: DataCollection, data: DataModel): string {
  const n = names(c)
  const route = `/collections/${c.name}`
  const expand = expandFields(c, data).map((f) => f.name)
  const body = `limit: 30${expand.length ? `, expand: ${JSON.stringify(expand)}` : ""}`
  const keys = [c.name, ...dependents(c, data).map((d) => d.name)]
  const toggle = toggleField(c)
  return `import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData } from "@tanstack/react-query"
import { api } from "@/lib/api"
import type { ${n.type}, ${n.input}, ${n.patch} } from "@/data/types"

type Page = { items: ${n.type}[]; nextCursor?: string }
type Pages = InfiniteData<Page>

const KEY = [${JSON.stringify(c.name)}] as const
// JSON drops undefined, so a field set to undefined to clear it would reach the server as no change at all.
const sendable = (patch: ${n.patch}) => Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, v === undefined ? null : v]))
// A change here also changes what these show (counts, embedded parents), so they refetch too.
const REFETCH = ${JSON.stringify(keys)}

export function ${n.hook}() {
  const qc = useQueryClient()
  const refetch = () => Promise.all(REFETCH.map((k) => qc.invalidateQueries({ queryKey: [k] })))
  const edit = (fn: (items: ${n.type}[]) => ${n.type}[]) =>
    qc.setQueryData<Pages>(KEY, (d) => d && { ...d, pages: d.pages.map((p) => ({ ...p, items: fn(p.items) })) })

  const list = useInfiniteQuery({
    queryKey: KEY,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => api.post<Page>("${route}/query", { ${body}, cursor: pageParam }).then((r) => r.data),
    getNextPageParam: (last) => last.nextCursor,
  })

  const create = useMutation({
    mutationFn: (values: ${n.input}) => api.post<${n.type}>("${route}", values).then((r) => r.data),
    onSettled: refetch,
  })
  const update = useMutation({
    mutationFn: (v: { id: string; patch: ${n.patch} }) => api.patch<${n.type}>(\`${route}/\${v.id}\`, sendable(v.patch)).then((r) => r.data),
    onMutate: async (v) => {
      await qc.cancelQueries({ queryKey: KEY })
      const previous = qc.getQueryData<Pages>(KEY)
      edit((items) => items.map((x) => (x.id === v.id ? ({ ...x, ...v.patch } as ${n.type}) : x)))
      return { previous }
    },
    onError: (_e, _v, ctx) => ctx?.previous && qc.setQueryData(KEY, ctx.previous),
    onSettled: refetch,
  })
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(\`${route}/\${id}\`),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: KEY })
      const previous = qc.getQueryData<Pages>(KEY)
      edit((items) => items.filter((x) => x.id !== id))
      return { previous }
    },
    onError: (_e, _id, ctx) => ctx?.previous && qc.setQueryData(KEY, ctx.previous),
    onSettled: refetch,
  })${
    toggle
      ? `
  const toggle = useMutation({
    mutationFn: async (${toggle}: string) => {
      const mine = await api.post<Page>("${route}/query", { where: { ${toggle}, ownerId: "$me" }, limit: 1 })
      if (mine.data.items[0]) await api.delete(\`${route}/\${mine.data.items[0].id}\`)
      else await api.post("${route}", { ${toggle} })
    },
    onSettled: refetch,
  })`
      : ""
  }

  return {
    items: list.data?.pages.flatMap((p) => p.items) ?? [],
    isLoading: list.isLoading,
    error: list.error ?? create.error ?? update.error ?? remove.error,
    hasMore: list.hasNextPage,
    loadMore: () => {
      if (list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage()
    },
    refresh: () => void list.refetch(),
    create: (values: ${n.input}) => create.mutate(values),
    update: (id: string, patch: ${n.patch}) => update.mutate({ id, patch }),
    remove: (id: string) => remove.mutate(id),${toggle ? `\n    toggle: (${toggle}: string) => toggle.mutate(${toggle}),` : ""}
  }
}

export function ${n.one}(id: string | undefined) {
  const q = useQuery({
    queryKey: [...KEY, "one", id],
    enabled: !!id,
    queryFn: () => api.post<Page>("${route}/query", { where: { id }, limit: 1${expand.length ? `, expand: ${JSON.stringify(expand)}` : ""} }).then((r) => r.data.items[0]),
  })
  return { item: q.data, isLoading: q.isLoading, error: q.error }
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

/** The hook files (and, locally, the stores behind them) for every collection. `appSlug` namespaces the stored data per app, like the stored session. */
export function dataLayerFiles(data: DataModel, mode: DataLayerMode, appSlug: string): FileMap {
  const out: FileMap = {}
  for (const c of data.collections) {
    out[hookPath(c)] = mode === "local" ? localHook(c, data) : connectedHook(c, data)
    if (mode === "local") out[storePath(c)] = storeSource(c, appSlug)
  }
  if (withAuth(data)) {
    out[AUTH_HOOK] = mode === "local" ? localAuthHook() : connectedAuthHook()
    if (mode === "local") out[AUTH_STORE] = localAuthStore(appSlug)
  }
  return out
}

/** A build adds hooks for collections that have none, but only to an app that already has a hook layer or is being built from nothing: an older app that reads its stores directly keeps doing so. */
export function missingDataLayer(existing: FileMap, data: DataModel, mode: DataLayerMode, appSlug: string, freshApp: boolean): FileMap {
  if (!freshApp && !Object.keys(existing).some((p) => p.startsWith("hooks/"))) return {}
  return Object.fromEntries(Object.entries(dataLayerFiles(data, mode, appSlug)).filter(([p]) => !(p in existing)))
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
 * Connecting or disconnecting: a hook still exactly as this module wrote it is swapped for the other mode's
 * version with no model call. An edited hook (a feature action, say) is left alone for the model to convert,
 * and so is any store something still imports.
 */
export function swapDataLayer(files: FileMap, data: DataModel, direction: "connect" | "disconnect", appSlug: string): FileMap {
  const was = dataLayerFiles(data, direction === "connect" ? "local" : "connected", appSlug)
  const now = dataLayerFiles(data, direction === "connect" ? "connected" : "local", appSlug)
  const out: FileMap = { ...files }
  const dropped: string[] = []
  for (const { hook, store } of units(data)) {
    if (files[hook] === undefined || files[hook] !== was[hook]) continue
    out[hook] = now[hook]
    if (direction === "disconnect") out[store] = now[store]
    else if (files[store] === was[store]) dropped.push(store)
  }
  for (const path of dropped) {
    const store = path.replace(/^stores\//, "").replace(/\.ts$/, "")
    if (!importsStore(out, path, store)) delete out[path]
  }
  return out
}

/** The hooks a request is told about: only collections that really have one in the app (an older app may have none). */
export function describeExistingDataLayer(files: FileMap, data: DataModel): string {
  return describeHooks(data, data.collections.filter((c) => files[hookPath(c)] !== undefined), files[AUTH_HOOK] !== undefined)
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
    return `- import { ${n.hook}, ${n.one} } from "@/hooks/${n.hook}": ${n.hook}() -> { items: ${n.type}[], isLoading, error, hasMore, loadMore(), refresh(), create(values: ${n.input}), update(id, patch: ${n.patch}; null clears a field), remove(id)${toggleField(c) ? ", toggle(id)" : ""} }; ${n.one}(id) -> { item: ${n.type} | undefined, isLoading, error }${extras.length ? ` (${extras.join("; ")})` : ""}`
  })
  return [...lines, ...(auth ? [AUTH_DESCRIPTION] : [])].join("\n")
}
