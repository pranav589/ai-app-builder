// The data hooks of a Supabase app: the same names and shapes as the local ones (app-project/data-layer.ts), so no
// screen changes when an app connects, with supabase-js behind them.

import type { DataCollection } from "@app/shared/app-runtime/data-model-types"
import { SIGN_UP, USER_TYPE } from "../../../app-project/auth-layer"
import { hookMessages, rollback } from "../../../app-project/hook-messages"
import { effectiveFields } from "../../postgres-data/data"
import type { HookShape } from "../../app-client"
import { directTableName } from "../table-names"

const PAGE = 30

/** The record's own columns, under the names screens use. */
const SYSTEM = ["id", "createdAt:created_at", "updatedAt:updated_at", "ownerId:owner_id"]
const select = (name: string, column: string) => (name === column ? name : `${name}:${column}`)
const columnsOf = (c: DataCollection) => [...SYSTEM, ...effectiveFields(c.fields).map((f) => select(f.name, f.column)), ...Object.keys(c.derived ?? {}).sort()]

function selectList({ collection, model, expand }: HookShape, prefix: string): string {
  const parents = expand.flatMap((field) => {
    const relation = effectiveFields(collection.fields).find((f) => f.name === field)
    const parent = model.collections.find((c) => c.name === relation?.to)
    return relation && parent ? [`${field}_:${directTableName(parent.name, prefix)}!${relation.column}(${columnsOf(parent).join(",")})`] : []
  })
  return [...columnsOf(collection), ...parents].join(",")
}

export function collectionHook(shape: HookShape, prefix: string): string {
  const { collection: c, hook, one, type, input, patch, toggle, refetch, messages, returnsCreated } = shape
  const { success, failure } = hookMessages(messages)
  const fields = effectiveFields(c.fields)
  const columns = Object.fromEntries(fields.map((f) => [f.name, f.column]))
  const relations = fields.filter((f) => f.type === "relation").map((f) => f.name)
  const column = (name: string) => columns[name] ?? name
  return `import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData } from "@tanstack/react-query"
import { check, ${toggle ? "currentUserId, " : ""}supabase, withUploads } from "@/lib/supabase"
import type { ${type}, ${input}, ${patch} } from "@/data/types"
${messages ? `import { toast } from "@/toast"\n` : ""}
type Pages = InfiniteData<${type}[], number>

const TABLE = ${JSON.stringify(directTableName(c.name, prefix))}
const SELECT = ${JSON.stringify(selectList(shape, prefix))}
const KEY = [${JSON.stringify(c.name)}] as const
// A change here also changes what these show (counts, embedded parents), so they refetch too.
const REFETCH = ${JSON.stringify(refetch)}
const COLUMNS: Record<string, string> = ${JSON.stringify(columns)}
const RELATIONS: string[] = ${JSON.stringify(relations)}

// Only declared fields are saved; clearing one sends null, as does an empty relation.
function toRow(values: object) {
  const row: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(values)) {
    if (name in COLUMNS) row[COLUMNS[name]] = value === undefined || (value === "" && RELATIONS.includes(name)) ? null : value
  }
  return withUploads(row)
}

// An update or delete that row level security refuses changes nothing and reports no error, so ask what it touched.
function touched(rows: unknown[]) {
  if (!rows.length) throw new Error("That item no longer exists, or you can't change it.")
}

export function ${hook}() {
  const qc = useQueryClient()
  const refetch = () => Promise.all(REFETCH.map((k) => qc.invalidateQueries({ queryKey: [k] })))
  const edit = (fn: (items: ${type}[]) => ${type}[]) => qc.setQueryData<Pages>(KEY, (d) => d && { ...d, pages: d.pages.map(fn) })

  const list = useInfiniteQuery({
    queryKey: KEY,
    initialPageParam: 0,
    queryFn: async ({ pageParam }) =>
      check(await supabase.from(TABLE).select(SELECT).order("created_at", { ascending: false }).order("id").range(pageParam, pageParam + ${PAGE - 1})) as unknown as ${type}[],
    getNextPageParam: (last, pages) => (last.length === ${PAGE} ? pages.length * ${PAGE} : undefined),
  })

  const create = useMutation({
    mutationFn: async (values: ${input})${returnsCreated ? `: Promise<${type}>` : ""} => {
      ${returnsCreated ? `return check(await supabase.from(TABLE).insert(await toRow(values)).select(SELECT).single()) as unknown as ${type}` : "check(await supabase.from(TABLE).insert(await toRow(values)))"}
    },${success(messages?.created)}${failure}
    onSettled: refetch,
  })
  const update = useMutation({
    mutationFn: async (v: { id: string; patch: ${patch} }) => {
      touched(check(await supabase.from(TABLE).update(await toRow(v.patch)).eq("id", v.id).select("id")) ?? [])
    },
    onMutate: async (v) => {
      await qc.cancelQueries({ queryKey: KEY })
      const previous = qc.getQueryData<Pages>(KEY)
      edit((items) => items.map((x) => (x.id === v.id ? ({ ...x, ...v.patch } as ${type}) : x)))
      return { previous }
    },${success(messages?.updated)}
${rollback(messages, "_v")}
    onSettled: refetch,
  })
  const remove = useMutation({
    mutationFn: async (id: string) => {
      touched(check(await supabase.from(TABLE).delete().eq("id", id).select("id")) ?? [])
    },
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: KEY })
      const previous = qc.getQueryData<Pages>(KEY)
      edit((items) => items.filter((x) => x.id !== id))
      return { previous }
    },${success(messages?.removed)}
${rollback(messages, "_id")}
    onSettled: refetch,
  })${
    toggle
      ? `
  const toggle = useMutation({
    mutationFn: async (${toggle.param}: string) => {
      const me = await currentUserId()
      if (!me) throw new Error("Sign in to continue.")
      const mine = check(await supabase.from(TABLE).select("id").eq(${JSON.stringify(column(toggle.field))}, ${toggle.param}).eq("owner_id", me).limit(1)) as unknown as { id: string }[]
      if (mine[0]) check(await supabase.from(TABLE).delete().eq("id", mine[0].id))
      else check(await supabase.from(TABLE).insert({ ${JSON.stringify(column(toggle.field))}: ${toggle.param} }))
    },${failure}
    onSettled: refetch,
  })`
      : ""
  }

  return {
    items: list.data?.pages.flat() ?? [],
    isLoading: list.isLoading,
    error: list.error ?? create.error ?? update.error ?? remove.error${toggle ? " ?? toggle.error" : ""},
    hasMore: list.hasNextPage,
    loadMore: () => {
      if (list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage()
    },
    refresh: () => void list.refetch(),
    create: (values: ${input}) => ${returnsCreated ? `create.mutateAsync(values).catch(() => undefined)` : "create.mutate(values)"},
    update: (id: string, patch: ${patch}) => update.mutate({ id, patch }),
    remove: (id: string) => remove.mutate(id),${toggle ? `\n    toggle: (${toggle.param}: string) => toggle.mutate(${toggle.param}),` : ""}
  }
}

export function ${one}(id: string | undefined) {
  const q = useQuery({
    queryKey: [...KEY, "one", id],
    enabled: !!id,
    // React Query refuses undefined as a result, so a record that isn't there is null until it reaches the screen.
    queryFn: async () => (check(await supabase.from(TABLE).select(SELECT).eq("id", id!).maybeSingle()) ?? null) as unknown as ${type} | null,
  })
  return { item: q.data ?? undefined, isLoading: q.isLoading, error: q.error }
}
`
}

export function authHook(): string {
  return `import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { User } from "@supabase/supabase-js"
import { check, supabase } from "@/lib/supabase"

${USER_TYPE}

const KEY = ["auth"] as const

const toUser = (u: User): AuthUser => ({ id: u.id, name: (u.user_metadata?.name as string) || (u.email ?? "").split("@")[0], email: u.email ?? "" })

export function useAuth() {
  const qc = useQueryClient()
  const me = useQuery({
    queryKey: KEY,
    queryFn: async () => {
      // An expired session that can't be refreshed (no connection) counts as signed out, without retrying for minutes.
      const { session } = (await supabase.auth.getSession()).data
      return session ? toUser(session.user) : null
    },
  })
  // Who is signed in decides what every other query returns, so all of it is dropped and loaded again: one person's records never show for the next.
  const settle = (user: AuthUser | null) => {
    qc.setQueryData(KEY, user)
    void qc.resetQueries({ predicate: (q) => q.queryKey[0] !== KEY[0] })
  }
  const signIn = useMutation({
    mutationFn: async (v: { email: string; password: string }) => toUser(check(await supabase.auth.signInWithPassword({ email: v.email.trim(), password: v.password })).user!),
    onSuccess: settle,
  })
  const signUp = useMutation({
    mutationFn: async (v: ${SIGN_UP}) => {
      if (v.password.length < 8) throw new Error("Use at least 8 characters for the password.")
      const name = v.name?.trim() || v.email.split("@")[0]
      const { session, user } = check(await supabase.auth.signUp({ email: v.email.trim(), password: v.password, options: { data: { name } } }))
      if (!session || !user) throw new Error("Check your email to confirm your account, then sign in.")
      return toUser(user)
    },
    onSuccess: settle,
  })
  const signOut = useMutation({
    mutationFn: async () => {
      // "local" ends the session on this device even with no connection; the default would keep it and say nothing.
      await supabase.auth.signOut({ scope: "local" })
    },
    onSuccess: () => settle(null),
  })
  // Deleting a sign-in needs the project's secret key, so an Edge Function in the project does it; the user's records go with them.
  const deleteAccount = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.functions.invoke("delete-account")
      if (error) throw new Error("Your account couldn't be deleted. Try again.")
      await supabase.auth.signOut({ scope: "local" })
    },
    onSuccess: () => settle(null),
  })
  return {
    user: me.data ?? null,
    isLoading: me.isLoading,
    error: signIn.error ?? signUp.error ?? deleteAccount.error ?? null,
    signIn: (email: string, password: string) => signIn.mutateAsync({ email, password }),
    signUp: (values: ${SIGN_UP}) => signUp.mutateAsync(values),
    signOut: () => signOut.mutateAsync(),
    deleteAccount: () => deleteAccount.mutateAsync(),
  }
}
`
}
