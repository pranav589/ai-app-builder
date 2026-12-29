import { describe, expect, it } from "vitest"
import { generateDataTypes, normalizeDataModel } from "@app/shared/app-runtime/data-model"
import { fallbackThemes } from "@app/shared/app-runtime/theme"
import type { AppPlan } from "@app/shared/agent/types"
import type { Workspace } from "@app/shared/verify/types"
import { compileManifest } from "@app/shared/manifest/compile"
import type { AppManifest } from "@app/shared/manifest/schema"
import { supabaseClient } from "@/lib/app-backend/supabase/client"
import { restClient } from "@/lib/app-project/rest-client"
import { dataLayerFiles, type DataLayerMode, describeDataLayer, describeExistingDataLayer, hookPath, missingAuthLayer, missingDataLayer, platformVersions, storePath, swapDataLayer, upgradedHooks } from "@/lib/app-project/data-layer"
import { PLATFORM_KIT_FILES } from "@/lib/app-project/platform-kits"
import { platformFiles } from "@/lib/app-project/templates"
import { policyGate } from "@/lib/verify/gates/policy"
import { typecheckGate } from "@/lib/verify/gates/typecheck"

const plan: AppPlan = {
  appName: "Pulse",
  summary: "A social feed.",
  targetUsers: "Friends.",
  coreFeatures: ["Posts"],
  navigation: "One tab.",
  design: { style: "Clean", primaryColor: "#4f46e5", accentColor: "#f59e0b", backgroundColor: "#f6f7f9", surfaceColor: "#ffffff", textColor: "#111111", cornerRadius: "soft", typography: "System" },
  screens: [{ id: "feed", name: "Feed", purpose: "Posts", keyElements: [], navigatesTo: [], presentation: "tab" }],
}

const data = normalizeDataModel(
  {
    collections: [
      { name: "profiles", label: "Profiles", fields: [{ name: "handle", type: "string" }], seed: [{ id: "p1", handle: "ann" }] },
      {
        name: "posts",
        label: "Posts",
        fields: [
          { name: "author", type: "relation", to: "profiles" },
          { name: "text", type: "text" },
          // A create leaves a photo out (it comes later), so the local store's new record must still type-check.
          { name: "photo", type: "image" },
        ],
        derived: { likeCount: { count: "likes.post" }, liked: { exists: "likes.post", by: "owner" } },
        access: "shared",
        seed: [{ id: "s1", author: "p1", text: "hello" }],
      },
      { name: "likes", label: "Likes", fields: [{ name: "post", type: "relation", to: "posts", onDelete: "cascade" }], unique: [["post", "ownerId"]], seed: [] },
      {
        name: "habit_logs",
        label: "Logs",
        fields: [
          { name: "note", type: "string" },
          { name: "loggedAt", type: "datetime" },
          { name: "tags", type: "list" },
          { name: "place", type: "location" },
          { name: "details", type: "json" },
        ],
        seed: [],
      },
      // A thread: a reply points at the comment it answers, and each comment counts its replies.
      {
        name: "comments",
        label: "Comments",
        fields: [
          { name: "body", type: "text" },
          { name: "parent", type: "relation", to: "comments", onDelete: "cascade" },
        ],
        derived: { replyCount: { count: "comments.parent" } },
        seed: [{ id: "c1", body: "top" }, { id: "c2", body: "reply", parent: "c1" }],
      },
    ],
    settings: {},
    user: { name: "Sam", email: "s@x.y" },
  },
  "h"
)

// What a screen written against the contract does with it, in both modes.
const SCREEN = `import { Text } from "react-native"
import { ListScreen, Screen } from "@/kit"
import { useLikes } from "@/hooks/useLikes"
import { usePosts, usePost } from "@/hooks/usePosts"
import { useHabitLogs } from "@/hooks/useHabitLogs"
import { useComments } from "@/hooks/useComments"
import { useAuth } from "@/hooks/useAuth"

export default function Feed() {
  const { items, isLoading, error, hasMore, loadMore, refresh, create, update, remove } = usePosts()
  const { item, isLoading: postLoading } = usePost("s1")
  const { toggle } = useLikes()
  const logs = useHabitLogs()
  const thread = useComments()
  const replyTo = thread.items.find((c) => c.parent_?.body === "top" && (c.replyCount ?? 0) >= 0)
  if (replyTo) thread.create({ body: "answer", parent: replyTo.id })
  else thread.create({ body: "a new top-level comment" })
  const auth = useAuth()
  void auth.signIn("a@b.c", "secret-pw").then((u) => u.id)
  void auth.signUp({ name: "A", email: "a@b.c", password: "secret-pw" })
  void auth.signOut()
  if (error) return <Screen><Text>{error.message}</Text></Screen>
  if (isLoading) return <Screen><Text>Loading</Text></Screen>
  create({ author: "p1", text: "new" })
  update("s1", { text: "edited" })
  update("s1", { text: null })
  remove("s1")
  toggle("s1")
  logs.create({ note: "x", loggedAt: new Date().toISOString(), tags: ["calm"], place: { lat: 41.9, lng: -87.7 }, details: { mood: 3 } })
  const calm = logs.items.filter((l) => l.tags.includes("calm") && (l.place?.lat ?? 0) > 0 && typeof l.details === "object")
  void calm
  // A parent made first, then a child attached to it by the id the save returned.
  const attach = async () => {
    const post = await create({ author: "p1", text: "parent" })
    if (post) update(post.id, { text: post.text })
  }
  void attach
  if (hasMore) loadMore()
  refresh()
  return (
    <ListScreen
      header={<Text>{postLoading ? "…" : item?.author_?.handle}</Text>}
      data={items}
      keyExtractor={(p) => p.id}
      renderItem={(p) => (
        <Text>{p.author_?.handle} {p.text} {p.likeCount ?? 0} {p.liked ? "liked" : ""} {p.ownerId === auth.user?.id ? "mine" : ""}</Text>
      )}
    />
  )
}
`

const base = () => platformFiles(plan, { themes: fallbackThemes(plan), activeId: "original", hash: "t" }, data)
const workspace = (mode: DataLayerMode): Workspace => ({
  files: { ...base(), ...PLATFORM_KIT_FILES, ...(mode !== "local" ? mode.files({ appSlug: "p1", config: { API_URL: "https://x.test/api", APP_KEY: "key", SUPABASE_URL: "https://x.supabase.co", SUPABASE_PUBLISHABLE_KEY: "sb_publishable_x" } }) : {}), ...dataLayerFiles(data, mode, "p1"), "app/feed.tsx": SCREEN },
})

describe("dataLayerFiles", () => {
  it("writes a hook per collection, and a store behind each only before a backend is connected", () => {
    const local = dataLayerFiles(data, "local", "p1")
    expect(Object.keys(local).sort()).toEqual(
      [...data.collections.flatMap((c) => [hookPath(c), storePath(c)]), "hooks/useAuth.ts", "stores/useAuthStore.ts"].sort()
    )
    expect(Object.keys(dataLayerFiles(data, restClient, "p1")).every((p) => p.startsWith("hooks/"))).toBe(true)
  })

  it("names hooks after the collection, falling back when the singular is the same word", () => {
    expect(hookPath(data.collections[3])).toBe("hooks/useHabitLogs.ts")
    expect(Object.keys(dataLayerFiles(normalizeDataModel({ collections: [{ name: "data", label: "Data", fields: [{ name: "v", type: "string" }], seed: [] }], settings: {}, user: { name: "", email: "" } }, "h"), "local", "p1"))).toContain("hooks/useData.ts")
  })

  it("local hooks compute counts, flags and embedded parents from the other stores; connected hooks ask the query route", () => {
    const local = dataLayerFiles(data, "local", "p1")["hooks/usePosts.ts"]
    expect(local).toContain("likeCount: likesRows.filter((x) => x.post === r.id).length")
    expect(local).toContain("author_: profilesRows.find((x) => x.id === r.author) ?? null")
    const connected = dataLayerFiles(data, restClient, "p1")["hooks/usePosts.ts"]
    expect(connected).toContain('"/collections/posts/query"')
    expect(connected).toContain('expand: ["author"]')
    // A like changes a post's count, so liking refetches posts.
    expect(dataLayerFiles(data, restClient, "p1")["hooks/useLikes.ts"]).toContain('const REFETCH = ["likes","posts"]')
  })

  it("local create fails, as a backend's would, when it points at a record that doesn't exist", () => {
    const local = dataLayerFiles(data, "local", "p1")["hooks/usePosts.ts"]
    expect(local).toContain('(typeof values.author === "string" && values.author !== "" && !profilesRows.some((x) => x.id === values.author))')
    expect(local).toContain('toast.error("That no longer exists.")')
    // A collection with no relations keeps the version-3 hook.
    const plain = data.collections.find((c) => !c.fields.some((f) => f.type === "relation"))
    if (plain) expect(dataLayerFiles(data, "local", "p1", 4)[hookPath(plain)]).toBe(dataLayerFiles(data, "local", "p1", 3)[hookPath(plain)])
  })

  it("gives a toggle only to a junction collection (one relation, unique per signed-in user)", () => {
    const files = dataLayerFiles(data, "local", "p1")
    expect(files["hooks/useLikes.ts"]).toContain("toggle:")
    expect(files["hooks/usePosts.ts"]).not.toContain("toggle")
  })

  it("clears a field with null: a Patch type allows it, and the connected hook never sends undefined", () => {
    expect(generateDataTypes(data)).toContain("export type PostPatch = { [K in keyof PostInput]?: PostInput[K] | null }")
    const connected = dataLayerFiles(data, restClient, "p1")["hooks/usePosts.ts"]
    expect(connected).toContain("sendable(v.patch)")
    expect(connected).toContain("v === undefined ? null : v")
    expect(dataLayerFiles(data, "local", "p1")["stores/usePostsStore.ts"]).toContain("update: (id: string, patch: PostPatch) => void")
  })

  it("local: liked and toggle count only the local user's own records, not other people's seed likes", () => {
    const files = dataLayerFiles(data, "local", "p1")
    expect(files["stores/useLikesStore.ts"]).toContain('ownerId: "local-user"')
    expect(files["hooks/usePosts.ts"]).toContain('liked: likesRows.some((x) => x.post === r.id && x.ownerId === "local-user")')
    expect(files["hooks/useLikes.ts"]).toContain('items.find((x) => x.post === postId && x.ownerId === "local-user")')
  })

  it("writes the same hooks whatever order the stored model's derived keys come back in (jsonb reorders them)", () => {
    const reordered = { ...data, collections: data.collections.map((c) => (c.derived ? { ...c, derived: Object.fromEntries(Object.entries(c.derived).reverse()) } : c)) }
    for (const mode of ["local", restClient] as const) expect(dataLayerFiles(reordered, mode, "p1")).toEqual(dataLayerFiles(data, mode, "p1"))
    const built = dataLayerFiles(data, "local", "p1")
    expect(swapDataLayer(built, reordered, "local", restClient, "p1")["hooks/usePosts.ts"]).toBe(dataLayerFiles(data, restClient, "p1")["hooks/usePosts.ts"])
  })

  it("keeps each app's stored data apart", () => {
    expect(dataLayerFiles(data, "local", "p1")["stores/usePostsStore.ts"]).toContain('name: "p1:posts"')
  })

  it("describes the hooks so a screen is told exactly what to import", () => {
    const text = describeDataLayer(data)
    expect(text).toContain('import { usePosts, usePost } from "@/hooks/usePosts"')
    expect(text).toContain("computed likeCount, liked")
    expect(text).toContain("toggle(id)")
    expect(text).toContain("compare the id field (e.author === parent.id)")
  })
})

describe("generated files against the real type checker", () => {
  for (const [name, mode] of [["local", "local"], ["rest", restClient], ["supabase", supabaseClient("")]] as const) {
    it(`${name}: a screen misusing the contract is rejected, so the check above is not vacuous`, async () => {
      const ws = workspace(mode)
      ws.files["app/feed.tsx"] = SCREEN.replace('create({ author: "p1", text: "new" })', 'create({ author: 1, text: "new" })').replace("item?.author_?.handle", "item?.author_?.nothing")
      const tc = await typecheckGate(ws, ["app/feed.tsx"])
      expect(tc.diagnostics.filter((d) => d.severity === "error").length).toBeGreaterThanOrEqual(2)
    })

    it(`${name}: the hooks and a screen using their whole contract type-check and pass the policy gate`, async () => {
      const ws = workspace(mode)
      const tc = await typecheckGate(ws, Object.keys(ws.files).filter((p) => p.startsWith("hooks/") || p.startsWith("stores/") || p.startsWith("toast/") || p === "app/feed.tsx" || p === "app/_layout.tsx"))
      expect(tc.diagnostics.filter((d) => d.severity === "error").map((d) => `${d.file}: ${d.message}`)).toEqual([])
      expect(policyGate(ws, undefined).diagnostics.filter((d) => d.severity === "error")).toEqual([])
    })

    it(`${name}: the launch redirect that reads the account hook type-checks`, async () => {
      const ws = workspace(mode)
      const manifest: AppManifest = {
        schemaVersion: 1,
        app: { name: "Pulse", slug: "pulse" },
        screens: { feed: { title: "Feed", presentation: "stack" }, "sign-in": { title: "Sign in", presentation: "stack" } },
        navigation: { tabs: [], initial: "feed" },
        collections: {},
        allowedPackages: [],
      }
      ws.files["app/sign-in.tsx"] = "export default function SignIn() {\n  return null\n}\n"
      ws.files["app/index.tsx"] = compileManifest(manifest, { files: ws.files, queryClientModule: mode === "local" ? undefined : mode.queryClientModule })["app/index.tsx"]
      expect(ws.files["app/index.tsx"]).toContain("useAuth()")
      const tc = await typecheckGate(ws, ["app/index.tsx"])
      expect(tc.diagnostics.filter((d) => d.severity === "error").map((d) => `${d.file}: ${d.message}`)).toEqual([])
    })
  }
})

describe("supabase hooks", () => {
  const files = dataLayerFiles(data, supabaseClient(""), "p1")

  it("read the table directly, with the app's field names, embedded parents and computed fields", () => {
    const posts = files["hooks/usePosts.ts"]
    expect(posts).toContain('const TABLE = "posts"')
    expect(posts).toContain("ownerId:owner_id")
    expect(posts).toContain("author_:profiles!author(")
    expect(posts).toContain("likeCount")
    expect(files["hooks/useAuth.ts"]).toContain('supabase.functions.invoke("delete-account")')
  })

  it("keep the old table names for an app moved from the server layout", () => {
    expect(dataLayerFiles(data, supabaseClient("app_c_"), "p1")["hooks/usePosts.ts"]).toContain('const TABLE = "app_c_posts"')
  })

  it("replace untouched server-backed hooks on a move", () => {
    const moved = swapDataLayer(dataLayerFiles(data, restClient, "p1"), data, restClient, supabaseClient("app_c_"), "p1")
    expect(moved).toEqual(dataLayerFiles(data, supabaseClient("app_c_"), "p1"))
  })
})

describe("the account hook", () => {
  const noAccounts = { ...data, collections: data.collections.map(({ access: _a, ...c }) => c) }

  it("is written only for an app with sign-in (collections with access rules)", () => {
    expect(dataLayerFiles(data, "local", "p1")).toHaveProperty(["hooks/useAuth.ts"])
    expect(dataLayerFiles(data, "local", "p1")).toHaveProperty(["stores/useAuthStore.ts"])
    expect(dataLayerFiles(data, restClient, "p1")).toHaveProperty(["hooks/useAuth.ts"])
    expect(dataLayerFiles(data, restClient, "p1")).not.toHaveProperty(["stores/useAuthStore.ts"])
    expect(Object.keys(dataLayerFiles(noAccounts, "local", "p1")).filter((k) => k.includes("Auth"))).toEqual([])
  })

  it("signs in locally as the owner the stores stamp, and calls the auth routes once connected", () => {
    expect(dataLayerFiles(data, "local", "p1")["hooks/useAuth.ts"]).toContain('id: "local-user"')
    const connected = dataLayerFiles(data, restClient, "p1")["hooks/useAuth.ts"]
    for (const route of ['"/auth/me"', '"/auth/sign-in"', '"/auth/sign-up"', '"/auth/sign-out"']) expect(connected).toContain(route)
    expect(connected).toContain('api.delete("/auth/me")')
  })

  it("gives both account hooks the same deleteAccount, so screens are written once", () => {
    for (const mode of ["local", restClient] as const) expect(dataLayerFiles(data, mode, "p1")["hooks/useAuth.ts"]).toContain("deleteAccount")
  })

  it("swaps on connect like any untouched hook, drops its store, and swaps back exactly", () => {
    const local = dataLayerFiles(data, "local", "p1")
    const connected = swapDataLayer(local, data, "local", restClient, "p1")
    expect(connected["hooks/useAuth.ts"]).toBe(dataLayerFiles(data, restClient, "p1")["hooks/useAuth.ts"])
    expect(connected).not.toHaveProperty(["stores/useAuthStore.ts"])
    expect(swapDataLayer(connected, data, restClient, "local", "p1")).toEqual(local)
  })

  it("is described to the model only when the app has it", () => {
    expect(describeDataLayer(data)).toContain('import { useAuth } from "@/hooks/useAuth"')
    expect(describeExistingDataLayer({ "hooks/usePosts.ts": "x" }, data)).not.toContain("useAuth")
    expect(describeExistingDataLayer({ "hooks/usePosts.ts": "x", "hooks/useAuth.ts": "x" }, data)).toContain("useAuth")
  })

  it("is added on the next edit to an app built before it existed, in the app's current mode", () => {
    const old = { "hooks/usePosts.ts": "x" }
    expect(Object.keys(missingAuthLayer(old, data, restClient, "p1"))).toEqual(["hooks/useAuth.ts"])
    expect(Object.keys(missingAuthLayer(old, data, "local", "p1")).sort()).toEqual(["hooks/useAuth.ts", "stores/useAuthStore.ts"])
    expect(missingAuthLayer({ ...old, "hooks/useAuth.ts": "// edited" }, data, "local", "p1")).toEqual({})
    expect(missingAuthLayer({ "stores/useTasksStore.ts": "// old" }, data, "local", "p1")).toEqual({})
    expect(missingAuthLayer(old, noAccounts, "local", "p1")).toEqual({})
  })
})

describe("platformVersions", () => {
  it("gives each named hook's own version in the target mode, with its store when local, and nothing else", () => {
    const local = platformVersions(["hooks/usePosts.ts", "hooks/useAuth.ts"], data, "local", "p1")
    expect(Object.keys(local).sort()).toEqual(["hooks/useAuth.ts", "hooks/usePosts.ts", "stores/useAuthStore.ts", "stores/usePostsStore.ts"])
    expect(local["hooks/usePosts.ts"]).toBe(dataLayerFiles(data, "local", "p1")["hooks/usePosts.ts"])
    expect(Object.keys(platformVersions(["hooks/usePosts.ts", "app/feed.tsx"], data, restClient, "p1"))).toEqual(["hooks/usePosts.ts"])
  })
})

describe("missingDataLayer", () => {
  const all = dataLayerFiles(data, "local", "p1")

  it("gives a brand-new app every hook and store", () => {
    expect(missingDataLayer({}, data, "local", "p1", true)).toEqual(all)
  })

  it("gives an app that has a hook layer only the collections it lacks, and never overwrites an edited one", () => {
    const existing = { "hooks/usePosts.ts": "// edited", "stores/usePostsStore.ts": "// store" }
    const added = missingDataLayer(existing, data, "local", "p1", false)
    expect(Object.keys(added)).not.toContain("hooks/usePosts.ts")
    expect(Object.keys(added)).toContain("hooks/useLikes.ts")
  })

  it("leaves an older app, whose screens read stores directly, alone", () => {
    expect(missingDataLayer({ "stores/useTasksStore.ts": "// old" }, data, "local", "p1", false)).toEqual({})
  })
})

describe("swapDataLayer", () => {
  const local = dataLayerFiles(data, "local", "p1")

  it("swaps every untouched hook to the connected version and drops the stores, and swaps back to exactly what it was", () => {
    const connected = swapDataLayer(local, data, "local", restClient, "p1")
    expect(connected).toEqual(dataLayerFiles(data, restClient, "p1"))
    expect(swapDataLayer(connected, data, restClient, "local", "p1")).toEqual(local)
  })

  it("leaves an edited hook for the model, and keeps a store that hook still imports", () => {
    const files = { ...local, "hooks/usePosts.ts": `${local["hooks/usePosts.ts"]}
export const pinned = 1
` }
    const out = swapDataLayer(files, data, "local", restClient, "p1")
    expect(out["hooks/usePosts.ts"]).toBe(files["hooks/usePosts.ts"])
    expect(out["hooks/useLikes.ts"]).toBe(dataLayerFiles(data, restClient, "p1")["hooks/useLikes.ts"])
    // usePosts reads the likes and profiles stores to count and embed, so those stay until it is converted.
    expect(out["stores/useLikesStore.ts"]).toBeDefined()
    expect(out["stores/useProfilesStore.ts"]).toBeDefined()
  })

  it("ignores a collection with no hook file", () => {
    expect(swapDataLayer({}, data, "local", restClient, "p1")).toEqual({})
  })
})

describe("messages after a write", () => {
  const modes = [["local", "local"], ["rest", restClient], ["supabase", supabaseClient("")]] as const

  it("says what was added, updated or deleted in every mode, and only errors for a junction", () => {
    for (const [, mode] of modes) {
      const files = dataLayerFiles(data, mode, "p1")
      for (const text of ["Habit log added", "Habit log updated", "Habit log deleted"]) expect(files["hooks/useHabitLogs.ts"]).toContain(text)
      expect(files["hooks/useLikes.ts"]).not.toContain("Like added")
      if (mode !== "local") expect(files["hooks/useLikes.ts"]).toContain("toast.error(e.message)")
    }
  })

  it("brings an untouched older hook up to date, leaves an edited one, and still swaps an older one", () => {
    for (const [, mode] of modes) {
      const older = dataLayerFiles(data, mode, "p1", 1)
      expect(older["hooks/usePosts.ts"]).not.toContain("@/toast")
      const edited = `${older["hooks/useLikes.ts"]}\n// mine\n`
      const out = upgradedHooks({ ...older, "hooks/useLikes.ts": edited }, data, mode, "p1")
      expect(out["hooks/usePosts.ts"]).toBe(dataLayerFiles(data, mode, "p1")["hooks/usePosts.ts"])
      expect(out["hooks/useLikes.ts"]).toBeUndefined()
    }
    // Version 5 changed only the local store: an untouched version 4 app takes it with its next edit.
    const v4 = dataLayerFiles(data, "local", "p1", 4)
    expect(upgradedHooks(v4, data, "local", "p1")["stores/usePostsStore.ts"]).toBe(dataLayerFiles(data, "local", "p1")["stores/usePostsStore.ts"])
    const older = dataLayerFiles(data, "local", "p1", 1)
    expect(swapDataLayer(older, data, "local", restClient, "p1")["hooks/usePosts.ts"]).toBe(dataLayerFiles(data, restClient, "p1")["hooks/usePosts.ts"])
    // Repairing a connection starts from the client the hooks already use.
    const connected = dataLayerFiles(data, restClient, "p1", 1)
    expect(swapDataLayer(connected, data, "local", restClient, "p1")["hooks/usePosts.ts"]).toBe(dataLayerFiles(data, restClient, "p1")["hooks/usePosts.ts"])
  })
})

describe("create() returning the new record", () => {
  const modes = [["local", "local"], ["rest", restClient], ["supabase", supabaseClient("")]] as const

  it("resolves to the created record in every mode, and to undefined instead of throwing when saving fails", () => {
    const [local, rest, supabase] = modes.map(([, mode]) => dataLayerFiles(data, mode, "p1")["hooks/usePosts.ts"])
    expect(local).toContain("const item = add(values)")
    expect(local).toContain("return Promise.resolve<Post | undefined>(item)")
    expect(dataLayerFiles(data, "local", "p1")["stores/usePostsStore.ts"]).toContain("return item")
    expect(rest).toContain("create.mutateAsync(values).catch(() => undefined)")
    expect(supabase).toContain(".select(SELECT).single()")
    expect(supabase).toContain("create.mutateAsync(values).catch(() => undefined)")
  })

  it("brings today's message-showing hooks up to date with their store, but not a hook whose store was edited", () => {
    const before = dataLayerFiles(data, "local", "p1", 2)
    const now = dataLayerFiles(data, "local", "p1")
    const out = upgradedHooks({ ...before, "stores/useLikesStore.ts": `${before["stores/useLikesStore.ts"]}\n// mine\n` }, data, "local", "p1")
    expect(out["hooks/usePosts.ts"]).toBe(now["hooks/usePosts.ts"])
    expect(out["stores/usePostsStore.ts"]).toBe(now["stores/usePostsStore.ts"])
    expect(out["hooks/useLikes.ts"]).toBeUndefined()
    expect(out["stores/useLikesStore.ts"]).toBeUndefined()
    // Connecting an app whose hooks are still the earlier version swaps them with no model call.
    expect(swapDataLayer(before, data, "local", restClient, "p1")["hooks/usePosts.ts"]).toBe(dataLayerFiles(data, restClient, "p1")["hooks/usePosts.ts"])
  })
})

describe("describeExistingDataLayer", () => {
  it("lists only the collections that have a hook, and nothing for an app without any", () => {
    expect(describeExistingDataLayer({}, data)).toBe("")
    const text = describeExistingDataLayer({ "hooks/usePosts.ts": "x" }, data)
    expect(text).toContain("usePosts")
    expect(text).not.toContain("useLikes")
  })
})

describe("names an app's data can have", () => {
  const PLAIN = (name: string) => ({ name, label: name, fields: [{ name: "title", type: "string" }], seed: [] })
  // A booking app's `class` relation wrote `toggle: (class: string)`, which no engine parses.
  const JUNCTIONS = ["class", "new", "default", "hit", "items", "mine"]
  // Words the hooks and stores use themselves as types.
  const COLLECTIONS = ["classes", "states", "pages", "records", "errors", "promises", "effects"]
  const tricky = normalizeDataModel(
    {
      collections: [
        ...COLLECTIONS.map(PLAIN),
        ...JUNCTIONS.map((field) => ({ name: `${field}_marks`, label: field, fields: [{ name: field, type: "relation", to: "classes" }], unique: [[field, "ownerId"]], seed: [] })),
      ],
      settings: {},
      user: { name: "Sam", email: "s@x.y" },
    },
    "h"
  )
  for (const [name, mode] of [["local", "local"], ["rest", restClient], ["supabase", supabaseClient("")]] as const) {
    it(`${name}: reserved and clashing names still give hooks that type-check`, async () => {
      const ws: Workspace = { files: { ...workspace(mode).files, ...platformFiles(plan, { themes: fallbackThemes(plan), activeId: "original", hash: "t" }, tricky), ...dataLayerFiles(tricky, mode, "p1") } }
      const written = Object.keys(dataLayerFiles(tricky, mode, "p1"))
      expect(ws.files["hooks/useClassMarks.ts"]).toContain("toggle: (classId: string)")
      const tc = await typecheckGate(ws, written)
      expect(tc.diagnostics.filter((d) => d.severity === "error").map((d) => `${d.file}: ${d.message}`)).toEqual([])
    })
  }

  it("repairs an app's untouched hook that was written with the broken parameter", () => {
    const broken = dataLayerFiles(tricky, "local", "p1", 5)
    expect(broken["hooks/useClassMarks.ts"]).toContain("toggle: (class: string)")
    expect(upgradedHooks(broken, tricky, "local", "p1")["hooks/useClassMarks.ts"]).toContain("toggle: (classId: string)")
  })
})
