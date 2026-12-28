// The client of an app whose backend is reached through this server: Axios against /api/app-runtime (or the
// self-host server), in React Query hooks. Apps connected before providers shipped their own client use it; it
// goes once none are left.

import { USER_TYPE, SIGN_UP } from "./auth-layer"
import { hookMessages, rollback } from "./hook-messages"
import { API_CLIENT_DEPENDENCIES, API_CONFIG_PATH, API_PATH, apiClientFiles } from "./api-client"
import type { AppClient, HookShape } from "../app-backend/app-client"
import { REST_GUIDE } from "./rest-guide"

function collectionHook({ collection: c, hook, one, type, input, patch, expand, toggle, refetch, messages, returnsCreated }: HookShape): string {
  const { success, failure } = hookMessages(messages)
  const n = { hook, one, type, input, patch }
  // A "pages" collection's own records are `Page`.
  const page = type === "Page" ? "ResultPage" : "Page"
  const route = `/collections/${c.name}`
  const body = `limit: 30${expand.length ? `, expand: ${JSON.stringify(expand)}` : ""}`
  return `import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData } from "@tanstack/react-query"
import { api } from "@/lib/api"
import type { ${n.type}, ${n.input}, ${n.patch} } from "@/data/types"
${messages ? `import { toast } from "@/toast"\n` : ""}
type ${page} = { items: ${n.type}[]; nextCursor?: string }
type Pages = InfiniteData<${page}>

const KEY = [${JSON.stringify(c.name)}] as const
// JSON drops undefined, so a field set to undefined to clear it would reach the server as no change at all.
const sendable = (patch: ${n.patch}) => Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, v === undefined ? null : v]))
// A change here also changes what these show (counts, embedded parents), so they refetch too.
const REFETCH = ${JSON.stringify(refetch)}

export function ${n.hook}() {
  const qc = useQueryClient()
  const refetch = () => Promise.all(REFETCH.map((k) => qc.invalidateQueries({ queryKey: [k] })))
  const edit = (fn: (items: ${n.type}[]) => ${n.type}[]) =>
    qc.setQueryData<Pages>(KEY, (d) => d && { ...d, pages: d.pages.map((p) => ({ ...p, items: fn(p.items) })) })

  const list = useInfiniteQuery({
    queryKey: KEY,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => api.post<${page}>("${route}/query", { ${body}, cursor: pageParam }).then((r) => r.data),
    getNextPageParam: (last) => last.nextCursor,
  })

  const create = useMutation({
    mutationFn: (values: ${n.input}) => api.post<${n.type}>("${route}", values).then((r) => r.data),${success(messages?.created)}${failure}
    onSettled: refetch,
  })
  const update = useMutation({
    mutationFn: (v: { id: string; patch: ${n.patch} }) => api.patch<${n.type}>(\`${route}/\${v.id}\`, sendable(v.patch)).then((r) => r.data),
    onMutate: async (v) => {
      await qc.cancelQueries({ queryKey: KEY })
      const previous = qc.getQueryData<Pages>(KEY)
      edit((items) => items.map((x) => (x.id === v.id ? ({ ...x, ...v.patch } as ${n.type}) : x)))
      return { previous }
    },${success(messages?.updated)}
${rollback(messages, "_v")}
    onSettled: refetch,
  })
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(\`${route}/\${id}\`),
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
      const mine = await api.post<${page}>("${route}/query", { where: { ${toggle.entry}, ownerId: "$me" }, limit: 1 })
      if (mine.data.items[0]) await api.delete(\`${route}/\${mine.data.items[0].id}\`)
      else await api.post("${route}", { ${toggle.entry} })
    },${failure}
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
    create: (values: ${n.input}) => ${returnsCreated ? `create.mutateAsync(values).catch(() => undefined)` : "create.mutate(values)"},
    update: (id: string, patch: ${n.patch}) => update.mutate({ id, patch }),
    remove: (id: string) => remove.mutate(id),${toggle ? `\n    toggle: (${toggle.param}: string) => toggle.mutate(${toggle.param}),` : ""}
  }
}

export function ${n.one}(id: string | undefined) {
  const q = useQuery({
    queryKey: [...KEY, "one", id],
    enabled: !!id,
    queryFn: () => api.post<${page}>("${route}/query", { where: { id }, limit: 1${expand.length ? `, expand: ${JSON.stringify(expand)}` : ""} }).then((r) => r.data.items[0]),
  })
  return { item: q.data, isLoading: q.isLoading, error: q.error }
}
`
}

function authHook(): string {
  return `import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { api } from "@/lib/api"

${USER_TYPE}

type Session = { token: string; user: AuthUser }

const KEY = ["auth"] as const

export function useAuth() {
  const qc = useQueryClient()
  const me = useQuery({ queryKey: KEY, queryFn: () => api.get<AuthUser | null>("/auth/me").then((r) => r.data ?? null) })
  // Who is signed in changes what every other query returns (their own records, "liked"), so all of it refetches.
  const settle = (user: AuthUser | null) => {
    qc.setQueryData(KEY, user)
    void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== KEY[0] })
  }
  const signIn = useMutation({
    mutationFn: (v: { email: string; password: string }) => api.post<Session>("/auth/sign-in", v).then((r) => r.data.user),
    onSuccess: settle,
  })
  const signUp = useMutation({
    mutationFn: (v: ${SIGN_UP}) => api.post<Session>("/auth/sign-up", v).then((r) => r.data.user),
    onSuccess: settle,
  })
  const signOut = useMutation({ mutationFn: () => api.post("/auth/sign-out").then(() => undefined), onSuccess: () => settle(null) })
  // Removes the account and everything it owns on the server, then signs out here.
  const deleteAccount = useMutation({ mutationFn: () => api.delete("/auth/me").then(() => undefined), onSuccess: () => settle(null) })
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

export const restClient: AppClient = {
  queryClientModule: "@/lib/api",
  modules: ["@/lib/api", "axios"],
  paths: [API_PATH, API_CONFIG_PATH],
  nowhere: { API_URL: "https://backend.invalid", APP_KEY: "none" },
  dependencies: API_CLIENT_DEPENDENCIES,
  files: ({ appSlug, config }) => apiClientFiles(appSlug, config.API_URL, config.APP_KEY),
  collectionHook,
  authHook,
  guide: REST_GUIDE,
}
