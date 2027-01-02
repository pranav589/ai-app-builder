import { describe, expect, it } from "vitest"
import { BACKEND_CALLS_PATH, NO_BACKEND_FEATURES, providerInfo } from "@app/shared/app-backend/providers"
import { normalizeDataModel } from "@app/shared/app-runtime/data-model"
import { applyChangeSet, docFromWorkspace, workspaceFromDoc } from "@/lib/verify/workspace"
import { policyGate } from "@/lib/verify/gates/policy"
import type { ChangeSet, Workspace } from "@app/shared/verify/types"
import type { AppDoc } from "@app/shared/app-runtime/app-doc"
import type { AppManifest } from "@app/shared/manifest/schema"

const cs = (overrides: Partial<ChangeSet>): ChangeSet => ({ intent: "test", manifestPatch: [], files: [], ...overrides })

describe("workspaceFromDoc", () => {
  const doc = (activeId: string) =>
    ({ v: 2, screens: [], backend: { provider: "local" }, themes: { activeId, hash: "", themes: [] }, files: { "theme/themes.json": JSON.stringify({ activeId: "day", themes: [{ id: "day" }, { id: "night" }] }) } }) as unknown as AppDoc
  const active = (d: AppDoc) => JSON.parse(workspaceFromDoc(d).files["theme/themes.json"]).activeId

  it("gives the app the theme picked in the workspace, which is only recorded on the doc", () => {
    expect(active(doc("night"))).toBe("night")
    expect(active(doc("day"))).toBe("day")
  })

  it("leaves the file alone when it doesn't have the picked theme", () => {
    expect(active(doc("gone"))).toBe("day")
  })

  it("gives a direct app its provider's backend-calls module and features; others get neither", () => {
    const direct = workspaceFromDoc({ v: 2, screens: [], backend: { provider: "supabase", projectRef: "r", direct: true }, files: {} })
    expect(direct.files[BACKEND_CALLS_PATH]).toContain("export async function callFunction")
    expect(direct.features).toEqual(providerInfo("supabase").features)
    const proxied = workspaceFromDoc({ v: 2, screens: [], backend: { provider: "supabase", projectRef: "r" }, files: {} })
    expect(proxied.files[BACKEND_CALLS_PATH]).toBeUndefined()
    expect(proxied.features).toEqual(NO_BACKEND_FEATURES)
  })
})

describe("applyChangeSet", () => {
  const base = { files: { "app/home.tsx": "export default function Home() {\n  return null\n}\n" } }

  it("keeps a connected app connected, so a second change set (a repair round) compiles the same layout", () => {
    const r = applyChangeSet({ ...base, queryClientModule: "@/lib/api" }, cs({ files: [{ path: "components/Card.tsx", op: "write", content: "export const Card = () => null\n" }] }))
    expect(r.ws?.queryClientModule).toBe("@/lib/api")
    expect(applyChangeSet({ files: base.files }, cs({})).ws?.queryClientModule).toBeUndefined()
  })

  it("keeps the app's added packages, so the import check still allows them after an edit", () => {
    const write = cs({ files: [{ path: "app/home.tsx", op: "write", content: 'import { format } from "date-fns"\nexport default function Home() {\n  return format(new Date(), "PP")\n}\n' }] })
    const r = applyChangeSet({ ...base, packages: { "date-fns": "4.4.0" } }, write)
    expect(r.ws?.packages).toEqual({ "date-fns": "4.4.0" })
    expect(policyGate(r.ws!, r.changed).diagnostics.filter((d) => d.severity === "error")).toEqual([])
    const without = applyChangeSet(base, write)
    expect(policyGate(without.ws!, without.changed).ok).toBe(false)
  })

  it("writes a new file", () => {
    const r = applyChangeSet(base, cs({ files: [{ path: "components/Card.tsx", op: "write", content: "export const Card = () => null\n" }] }))
    expect(r.diagnostics).toEqual([])
    expect(r.ws?.files["components/Card.tsx"]).toBe("export const Card = () => null\n")
    expect(r.changed).toEqual(["components/Card.tsx"])
  })

  it("applies a matching edit hunk", () => {
    const r = applyChangeSet(base, cs({ files: [{ path: "app/home.tsx", op: "edit", hunks: [{ search: "return null", replace: "return <View />" }] }] }))
    expect(r.diagnostics).toEqual([])
    expect(r.ws?.files["app/home.tsx"]).toContain("return <View />")
  })

  it("deletes a file", () => {
    const withExtra = { files: { ...base.files, "components/Old.tsx": "export const Old = () => null\n" } }
    const r = applyChangeSet(withExtra, cs({ files: [{ path: "components/Old.tsx", op: "delete" }] }))
    expect(r.diagnostics).toEqual([])
    expect(r.ws?.files["components/Old.tsx"]).toBeUndefined()
  })

  it("reports a non-matching hunk without applying it", () => {
    const r = applyChangeSet(base, cs({ files: [{ path: "app/home.tsx", op: "edit", hunks: [{ search: "this text is not in the file", replace: "x" }] }] }))
    expect(r.ws).toBeUndefined()
    expect(r.diagnostics[0]).toMatchObject({ gate: "parse", code: "edit_no_match" })
  })

  it("refuses to edit a platform-owned path", () => {
    const r = applyChangeSet(base, cs({ files: [{ path: "theme/index.tsx", op: "write", content: "x" }] }))
    expect(r.ws).toBeUndefined()
    expect(r.diagnostics[0]).toMatchObject({ gate: "policy", code: "platform_owned" })
  })

  it("refuses to edit a compiler-owned path", () => {
    const r = applyChangeSet(base, cs({ files: [{ path: "app/_layout.tsx", op: "write", content: "x" }] }))
    expect(r.diagnostics[0]).toMatchObject({ gate: "policy", code: "compiler_owned" })
  })

  it("refuses a path outside the writable areas", () => {
    const r = applyChangeSet(base, cs({ files: [{ path: "scripts/evil.mjs", op: "write", content: "x" }] }))
    expect(r.diagnostics[0]).toMatchObject({ gate: "policy", code: "path_not_allowed" })
  })

  it("rejects a path with a directory traversal", () => {
    const r = applyChangeSet(base, cs({ files: [{ path: "app/../../../etc/passwd", op: "write", content: "x" }] }))
    expect(r.diagnostics[0].code).toBe("path_not_allowed")
  })

  it("reports editing a file that doesn't exist yet", () => {
    const r = applyChangeSet(base, cs({ files: [{ path: "app/missing.tsx", op: "edit", hunks: [{ search: "x", replace: "y" }] }] }))
    expect(r.diagnostics[0]).toMatchObject({ gate: "parse", code: "edit_missing_file" })
  })
})

describe("workspaceFromDoc / docFromWorkspace", () => {
  const doc: AppDoc = {
    v: 2,
    backend: { provider: "local" },
    screens: [{ id: "home", name: "Home", state: "ready", path: "app/home.tsx", code: "old code\n" }],
    files: { "components/Card.tsx": "export const Card = () => null\n" },
  }

  it("puts screen code and other files into one FileMap", () => {
    const ws = workspaceFromDoc(doc)
    expect(ws.files["app/home.tsx"]).toBe("old code\n")
    expect(ws.files["components/Card.tsx"]).toBe("export const Card = () => null\n")
  })

  it("writes changed screen code back by path and marks it ready", () => {
    const ws = workspaceFromDoc(doc)
    const next = docFromWorkspace(doc, { files: { ...ws.files, "app/home.tsx": "new code\n" } })
    expect(next.screens[0].code).toBe("new code\n")
    expect(next.screens[0].state).toBe("ready")
  })

  it("writes non-screen files back into doc.files", () => {
    const ws = workspaceFromDoc(doc)
    const next = docFromWorkspace(doc, { files: { ...ws.files, "components/Card.tsx": "export const Card = () => <View />\n" } })
    expect(next.files?.["components/Card.tsx"]).toBe("export const Card = () => <View />\n")
  })
})

const manifest: AppManifest = {
  schemaVersion: 1,
  app: { name: "Habit Tracker", slug: "habit-tracker" },
  screens: {
    home: { title: "Home", presentation: "tab", icon: "home-outline" },
    profile: { title: "Profile", presentation: "tab", icon: "person-outline" },
  },
  navigation: { tabs: ["home", "profile"], initial: "home" },
  collections: {},
  allowedPackages: ["react", "react-native"],
}

describe("applyChangeSet with a manifest patch", () => {
  const base: Workspace = { manifest, files: { "app/(tabs)/home.tsx": "x", "app/(tabs)/profile.tsx": "x" } }

  it("adds a screen whose file is written in the same change", () => {
    const r = applyChangeSet(
      base,
      cs({
        manifestPatch: [{ op: "add", path: "/screens/settings", value: { title: "Settings", presentation: "stack" } }],
        files: [{ path: "app/settings.tsx", op: "write", content: `export default function Settings() { return null }\n` }],
      })
    )
    expect(r.diagnostics).toEqual([])
    expect((r.ws?.manifest as AppManifest).screens.settings).toBeTruthy()
    expect(r.ws?.files["app/settings.tsx"]).toContain("Settings")
    expect(r.changed).toContain("app/settings.tsx")
    expect(r.changed).toContain("lib/nav.ts")
  })

  it("gives a collection added to a connected app its client's hook, over one the model wrote; a local app keeps the model's", () => {
    const add = cs({
      manifestPatch: [{ op: "add", path: "/collections/picks", value: { label: "Picks", fields: { title: { type: "string" } }, seed: [] } }],
      files: [{ path: "hooks/usePicks.ts", op: "write", content: "export function usePicks() { return { items: [] } }\n" }],
    })
    const connected = applyChangeSet({ ...base, backend: { provider: "supabase", projectRef: "r", direct: true } }, add)
    expect(connected.diagnostics).toEqual([])
    expect(connected.ws?.files["hooks/usePicks.ts"]).toContain("supabase")
    expect(connected.changed).toContain("hooks/usePicks.ts")
    const local = applyChangeSet({ ...base, backend: { provider: "local" } }, add)
    expect(local.ws?.files["hooks/usePicks.ts"]).toBe("export function usePicks() { return { items: [] } }\n")
  })

  it("rejects a manifest patch that adds a screen without its file", () => {
    const r = applyChangeSet(base, cs({ manifestPatch: [{ op: "add", path: "/screens/settings", value: { title: "Settings", presentation: "stack" } }] }))
    expect(r.ws).toBeUndefined()
    expect(r.diagnostics.some((d) => d.gate === "manifest" && d.code === "screen_missing_file")).toBe(true)
  })

  it("rejects a manifest patch when there is no manifest yet", () => {
    const r = applyChangeSet({ files: {} }, cs({ manifestPatch: [{ op: "add", path: "/screens/settings", value: { title: "Settings", presentation: "stack" } }] }))
    expect(r.ws).toBeUndefined()
    expect(r.diagnostics[0]).toMatchObject({ gate: "manifest", code: "no_manifest" })
  })

  it("rejects a manifest patch that fails validation", () => {
    const r = applyChangeSet(base, cs({ manifestPatch: [{ op: "remove", path: "/navigation/tabs/1" }] }))
    expect(r.ws).toBeUndefined()
    expect(r.diagnostics.some((d) => d.gate === "manifest")).toBe(true)
  })

  it("rejects a malformed patch path", () => {
    const r = applyChangeSet(base, cs({ manifestPatch: [{ op: "replace", path: "/screens/nope/title", value: "x" }] }))
    expect(r.ws).toBeUndefined()
    expect(r.diagnostics[0]).toMatchObject({ gate: "manifest", code: "patch_failed" })
  })

  it("recompiles app/_layout.tsx, app/(tabs)/_layout.tsx, app/index.tsx, lib/nav.ts and data/types.ts when the manifest changes", () => {
    const r = applyChangeSet(
      base,
      cs({
        manifestPatch: [{ op: "add", path: "/screens/settings", value: { title: "Settings", presentation: "stack" } }],
        files: [{ path: "app/settings.tsx", op: "write", content: `export default function Settings() { return null }\n` }],
      })
    )
    for (const p of ["app/_layout.tsx", "app/(tabs)/_layout.tsx", "app/index.tsx", "lib/nav.ts", "data/types.ts"]) expect(r.ws?.files[p]).toBeTruthy()
  })

  it("writes lib/server.ts while the app declares APIs, and removes it once it drops them", () => {
    const server = {
      secrets: { WEATHER_KEY: { label: "Weather key" } },
      apis: { weather: { label: "Weather", baseUrl: "https://api.weather.test", key: "WEATHER_KEY", auth: { in: "query", name: "appid" }, endpoints: { current: { path: "/now", sample: { temp: 30 } } } } },
    }
    const added = applyChangeSet(base, cs({ manifestPatch: [{ op: "add", path: "/server", value: server }] }))
    expect(added.diagnostics).toEqual([])
    expect(added.ws?.files["lib/server.ts"]).toContain("export type WeatherCurrent")
    const dropped = applyChangeSet(added.ws!, cs({ manifestPatch: [{ op: "remove", path: "/server/apis/weather" }] }))
    expect(dropped.diagnostics).toEqual([])
    expect(dropped.ws?.files).not.toHaveProperty(["lib/server.ts"])
    expect(dropped.changed).toContain("lib/server.ts")
  })

  describe("AI", () => {
    const tip = { label: "Spending tip", instructions: "Point out where the spending could drop.", input: { spends: "text" }, sample: { tip: "Eat out less." } }
    const addAi = cs({ manifestPatch: [{ op: "add", path: "/server", value: { secrets: {}, apis: {}, ai: { tasks: { tip } } } }] })
    const connected: Workspace = { ...base, backend: { provider: "supabase", projectRef: "r" } }

    it("refuses a new AI task in an app without a backend, where it can't run", () => {
      const r = applyChangeSet(base, addAi)
      expect(r.ws).toBeUndefined()
      expect(r.diagnostics.map((d) => d.code)).toEqual(["ai_needs_backend"])
    })

    it("adds it once the app is connected, and lets a disconnected app still change the AI it has", () => {
      const added = applyChangeSet(connected, addAi)
      expect(added.diagnostics).toEqual([])
      const reworded = applyChangeSet({ ...added.ws!, backend: { provider: "local" } }, cs({ manifestPatch: [{ op: "replace", path: "/server/ai/tasks/tip/label", value: "Tip" }] }))
      expect(reworded.diagnostics).toEqual([])
    })
  })
})

describe("applyChangeSet moving screens", () => {
  const withDetail: AppManifest = { ...manifest, screens: { ...manifest.screens, detail: { title: "Detail", presentation: "stack" } } }
  const base: Workspace = { manifest: withDetail, files: { "app/(tabs)/home.tsx": "home", "app/(tabs)/profile.tsx": "profile", "app/detail.tsx": "detail" } }
  const within = cs({ manifestPatch: [{ op: "add", path: "/screens/detail/within", value: ["home"] }] })

  it("moves the files of a screen pushed within a tab, and of the tab, into the tab's own stack", () => {
    const r = applyChangeSet(base, within)
    expect(r.diagnostics).toEqual([])
    expect(r.ws?.files).toMatchObject({ "app/(tabs)/(home)/detail.tsx": "detail", "app/(tabs)/(home)/home.tsx": "home", "app/(tabs)/profile.tsx": "profile" })
    expect(r.ws?.files["app/(tabs)/(home)/_layout.tsx"]).toContain('anchor: "home"')
    expect(r.ws?.files).not.toHaveProperty(["app/detail.tsx"])
    expect(r.ws?.files).not.toHaveProperty(["app/(tabs)/home.tsx"])
  })

  it("removes the tab's stack layout once nothing is pushed within it, and moves the files back", () => {
    const nested = applyChangeSet(base, within).ws!
    const r = applyChangeSet(nested, cs({ manifestPatch: [{ op: "remove", path: "/screens/detail/within" }] }))
    expect(r.diagnostics).toEqual([])
    expect(Object.keys(r.ws!.files).filter((p) => p.includes("(home)"))).toEqual([])
    expect(r.ws?.files).toMatchObject({ "app/detail.tsx": "detail", "app/(tabs)/home.tsx": "home" })
  })

  it("adds the launch-link redirect while a screen is in several tabs' stacks, and drops it after", () => {
    const shared = applyChangeSet(base, cs({ manifestPatch: [{ op: "add", path: "/screens/detail/within", value: ["home", "profile"] }] })).ws!
    expect(shared.files["app/+native-intent.tsx"]).toContain('"detail":"(tabs)/(home)"')
    const one = applyChangeSet(shared, cs({ manifestPatch: [{ op: "replace", path: "/screens/detail/within", value: ["home"] }] }))
    expect(one.diagnostics).toEqual([])
    expect(one.ws?.files).not.toHaveProperty(["app/+native-intent.tsx"])
    expect(one.changed).toContain("app/+native-intent.tsx")
  })

  it("lets the screens follow their files into the doc", () => {
    const doc: AppDoc = {
      v: 2,
      backend: { provider: "local" },
      manifest: withDetail,
      screens: [
        { id: "home", name: "Home", state: "ready", path: "app/(tabs)/home.tsx", code: "home" },
        { id: "profile", name: "Profile", state: "ready", path: "app/(tabs)/profile.tsx", code: "profile" },
        { id: "detail", name: "Detail", state: "ready", path: "app/detail.tsx", code: "detail" },
      ],
    }
    const next = docFromWorkspace(doc, applyChangeSet(workspaceFromDoc(doc), within).ws!)
    expect(next.screens.map((s) => s.path)).toEqual(["app/(tabs)/(home)/home.tsx", "app/(tabs)/profile.tsx", "app/(tabs)/(home)/detail.tsx"])
    expect(Object.keys(next.files ?? {})).not.toContain("app/(tabs)/(home)/home.tsx")
  })
})

describe("docFromWorkspace with a manifest", () => {
  const doc: AppDoc = { v: 2, backend: { provider: "local" }, screens: [{ id: "home", name: "Home", state: "ready", path: "app/home.tsx", code: "old" }], manifest }

  it("adds a new GeneratedScreen for a manifest screen that gained a file", () => {
    const withNewScreen: AppManifest = { ...manifest, screens: { ...manifest.screens, settings: { title: "Settings", presentation: "stack" } } }
    const next = docFromWorkspace(doc, { manifest: withNewScreen, files: { "app/home.tsx": "old", "app/profile.tsx": "x", "app/settings.tsx": "new screen code" } })
    const settings = next.screens.find((s) => s.id === "settings")
    expect(settings).toMatchObject({ name: "Settings", path: "app/settings.tsx", code: "new screen code", state: "ready" })
  })

  it("drops a GeneratedScreen the manifest patch removed", () => {
    const withoutHome: AppManifest = { ...manifest, screens: { profile: manifest.screens.profile }, navigation: { tabs: ["profile"], initial: "profile" } }
    const next = docFromWorkspace(doc, { manifest: withoutHome, files: { "app/profile.tsx": "x" } })
    expect(next.screens.find((s) => s.id === "home")).toBeUndefined()
  })
})

describe("docFromWorkspace and the data model", () => {
  const data = normalizeDataModel({ collections: [{ name: "tasks", label: "Tasks", fields: [{ name: "title", type: "string" }], seed: [{ id: "t1", title: "kept" }] }], settings: { dark: true }, user: { name: "A", email: "a@b.c" } }, "plan-hash")
  const withManifest = (collections: AppManifest["collections"]): AppManifest => ({ ...manifest, collections })
  const doc: AppDoc = {
    v: 2,
    backend: { provider: "local" },
    screens: [],
    data,
    manifest: withManifest({ tasks: { label: "Tasks", fields: { title: { type: "string" } }, seed: [] } }),
    files: { "data/seed.json": "stale" },
  }

  it("carries a field or access rule added by a manifest edit into the data model, and rewrites seed.json and schema.json", () => {
    const edited = withManifest({ tasks: { label: "Tasks", fields: { title: { type: "string" }, pinned: { type: "boolean" } }, seed: [], access: "private" } })
    const next = docFromWorkspace(doc, { manifest: edited, files: {} })
    expect(next.data?.collections[0].fields.map((f) => f.name)).toEqual(["title", "pinned"])
    expect(next.data?.collections[0].access).toBe("private")
    const kept = [{ id: "t1", title: "kept", pinned: false, createdAt: expect.any(String) }]
    expect(next.data?.collections[0].seed).toEqual(kept)
    expect(next.data?.hash).toBe("plan-hash")
    expect(next.data?.settings).toEqual({ dark: true })
    expect(JSON.parse(next.files!["data/seed.json"]).collections.tasks).toEqual(kept)
    expect(JSON.parse(next.files!["data/schema.json"])[0].fields.map((f: { name: string }) => f.name)).toEqual(["title", "pinned"])
  })

  it("leaves the data model, and the same object, alone when the manifest's collections didn't change", () => {
    const touched = { ...doc.manifest!, screens: { ...doc.manifest!.screens } }
    const next = docFromWorkspace(doc, { manifest: touched, files: {} })
    expect(next.data).toBe(doc.data)
    expect(next.files?.["data/seed.json"]).toBeUndefined()
  })

  it("doesn't invent a data model for a project that has none", () => {
    const bare: AppDoc = { ...doc, data: undefined }
    expect(docFromWorkspace(bare, { manifest: withManifest({}), files: {} }).data).toBeUndefined()
  })
})
