import { describe, expect, it } from "vitest"
import { addedScreensToPatch, ensureManifest, fromLegacy, syncManifest, upgradeManifest } from "@app/shared/manifest/migrate"
import { compileManifest, homeScreenId } from "@app/shared/manifest/compile"
import { screenFile } from "@app/shared/manifest/routes"
import { applyPatch, validateManifest } from "@app/shared/manifest/schema"
import type { AppPlan } from "@app/shared/agent/types"
import type { AppDoc } from "@app/shared/app-runtime/app-doc"

const plan: AppPlan = {
  appName: "Habit Tracker!",
  summary: "",
  targetUsers: "",
  coreFeatures: [],
  navigation: "",
  design: { style: "", primaryColor: "#000", accentColor: "#000", backgroundColor: "#000", surfaceColor: "#000", textColor: "#000", cornerRadius: "soft", typography: "" },
  screens: [
    { id: "home", name: "Home", purpose: "", keyElements: [], navigatesTo: ["habit-detail"], presentation: "tab" },
    { id: "profile", name: "Profile", purpose: "", keyElements: [], navigatesTo: [], presentation: "tab" },
    { id: "habit-detail", name: "Habit Detail", purpose: "Shows one habit", keyElements: [], navigatesTo: [], presentation: "stack" },
    { id: "add-habit", name: "Add Habit", purpose: "Create a habit", keyElements: [], navigatesTo: [], presentation: "modal" },
  ],
}

const doc: AppDoc = {
  v: 2,
  backend: { provider: "local" },
  screens: [
    { id: "home", name: "Home", state: "ready", code: "export default function Home() { return null }" },
    { id: "profile", name: "Profile", state: "ready", code: "export default function Profile() { return null }" },
    { id: "habit-detail", name: "Habit Detail", state: "ready", code: "export default function HabitDetail() { return null }" },
    { id: "add-habit", name: "Add Habit", state: "ready", code: "export default function AddHabit() { return null }" },
  ],
  data: {
    hash: "h",
    settings: {},
    user: { name: "Alex", email: "alex@example.com" },
    collections: [{ name: "habits", label: "Habits", fields: [{ name: "title", type: "string" }], seed: [{ id: "h1", title: "Drink water" }] }],
  },
}

describe("fromLegacy", () => {
  it("produces a manifest that passes validation", () => {
    const manifest = fromLegacy(plan, doc)
    const { diagnostics } = validateManifest(manifest)
    expect(diagnostics).toEqual([])
  })

  it("slugifies the app name", () => {
    expect(fromLegacy(plan, doc).app.slug).toBe("habit-tracker")
  })

  it("puts tab screens in navigation.tabs and sets the initial screen", () => {
    const m = fromLegacy(plan, doc)
    expect(m.navigation.tabs).toEqual(["home", "profile"])
    expect(m.navigation.initial).toBe("home")
  })

  it("gives a modal screen an id param", () => {
    const m = fromLegacy(plan, doc)
    expect(m.screens["add-habit"].params).toEqual({ id: "string" })
  })

  it("gives a screen that's a navigation target an id param", () => {
    const m = fromLegacy(plan, doc)
    expect(m.screens["habit-detail"].params).toEqual({ id: "string" })
  })

  it("doesn't give a tab screen params", () => {
    const m = fromLegacy(plan, doc)
    expect(m.screens.home.params).toBeUndefined()
  })

  it("guesses the collection a detail screen is about, by name", () => {
    const m = fromLegacy(plan, doc)
    expect(m.screens["habit-detail"].collection).toBe("habits")
  })

  it("carries the data model's collections across", () => {
    const m = fromLegacy(plan, doc)
    expect(m.collections.habits.fields.title.type).toBe("string")
    expect(m.collections.habits.seed).toEqual([{ id: "h1", title: "Drink water" }])
  })

  it("gives every tab screen a valid icon", () => {
    const m = fromLegacy(plan, doc)
    expect(m.screens.home.icon).toBeTruthy()
  })

  it("uses the icon the planner chose for a tab, and falls back to a name guess for one outside the vocabulary", () => {
    const planned: AppPlan = {
      ...plan,
      screens: plan.screens.map((s) =>
        s.id === "home" ? { ...s, id: "overview", name: "Overview", icon: "wallet-outline" } : s.id === "profile" ? { ...s, icon: "not-an-icon" } : s
      ),
    }
    const m = fromLegacy(planned, { ...doc, screens: doc.screens.map((s) => (s.id === "home" ? { ...s, id: "overview", name: "Overview" } : s)) })
    expect(m.screens.overview.icon).toBe("wallet-outline")
    expect(m.screens.profile.icon).toBe("home-outline")
  })

  it("excludes a plan screen that was never actually built (real bug: a planned-but-unbuilt screen became a manifest entry with no file behind it)", () => {
    const planWithUnbuilt: AppPlan = { ...plan, screens: [...plan.screens, { id: "settings", name: "Settings", purpose: "", keyElements: [], navigatesTo: [], presentation: "stack" }] }
    const m = fromLegacy(planWithUnbuilt, doc)
    expect(m.screens.settings).toBeUndefined()
    expect(Object.keys(m.screens).sort()).toEqual(["add-habit", "habit-detail", "home", "profile"])
  })
})

describe("ensureManifest", () => {
  it("returns the doc's manifest when it already has one", () => {
    const existing = fromLegacy(plan, doc)
    expect(ensureManifest({ ...doc, manifest: existing }, plan)).toBe(existing)
  })

  it("migrates from the plan when there's no manifest yet", () => {
    const m = ensureManifest(doc, plan)
    expect(m?.app.name).toBe("Habit Tracker!")
  })

  it("takes back collections a rebuild left out of the manifest, before an edit would drop them from the data", () => {
    const stale = fromLegacy(plan, doc)
    const data = { ...doc.data!, collections: [...doc.data!.collections, { name: "notes", label: "Notes", fields: [{ name: "text", type: "text" as const }], seed: [] }] }
    expect(Object.keys(ensureManifest({ ...doc, data, manifest: stale }, plan)!.collections).sort()).toEqual(["habits", "notes"])
  })

  it("returns undefined when there's neither a manifest nor a plan", () => {
    expect(ensureManifest(doc, null)).toBeUndefined()
  })
})

describe("addedScreensToPatch", () => {
  it("adds a stack screen that doesn't navigate anywhere special with no params", () => {
    const manifest = fromLegacy(plan, doc)
    const next: AppPlan = { ...plan, screens: [...plan.screens, { id: "about", name: "About", purpose: "", keyElements: [], navigatesTo: [], presentation: "stack" }] }
    const ops = addedScreensToPatch(manifest, plan, next)
    expect(ops).toEqual([{ op: "add", path: "/screens/about", value: { title: "About", presentation: "stack" } }])
  })

  it("adds a new tab screen to both /screens and navigation.tabs", () => {
    const manifest = fromLegacy(plan, doc)
    const next: AppPlan = { ...plan, screens: [...plan.screens, { id: "stats", name: "Stats", purpose: "", keyElements: [], navigatesTo: [], presentation: "tab" }] }
    const ops = addedScreensToPatch(manifest, plan, next)
    expect(ops).toHaveLength(2)
    expect(ops[0]).toMatchObject({ op: "add", path: "/screens/stats" })
    expect(ops[1]).toEqual({ op: "add", path: "/navigation/tabs/-", value: "stats" })
    const applied = applyPatch(manifest, ops)
    expect(applied.error).toBeUndefined()
    const { diagnostics } = validateManifest(applied.doc)
    expect(diagnostics).toEqual([])
  })

  it("gives a modal screen an id param", () => {
    const manifest = fromLegacy(plan, doc)
    const next: AppPlan = { ...plan, screens: [...plan.screens, { id: "edit-habit", name: "Edit Habit", purpose: "", keyElements: [], navigatesTo: [], presentation: "modal" }] }
    const ops = addedScreensToPatch(manifest, plan, next)
    expect(ops[0]).toMatchObject({ value: { params: { id: "string" } } })
  })

  it("gives a modal that is about no record no params, as the screens are told", () => {
    const manifest = fromLegacy(plan, doc)
    const next: AppPlan = { ...plan, screens: [...plan.screens, { id: "sign-in", name: "Sign In", purpose: "", keyElements: [], navigatesTo: [], presentation: "modal" }] }
    const ops = addedScreensToPatch(manifest, plan, next)
    expect(ops).toEqual([{ op: "add", path: "/screens/sign-in", value: { title: "Sign In", presentation: "modal" } }])
  })

  it("produces no ops when nothing was added", () => {
    const manifest = fromLegacy(plan, doc)
    expect(addedScreensToPatch(manifest, plan, plan)).toEqual([])
  })
})

describe("the signed-in home of an app without tabs", () => {
  const stack = (id: string, name: string) => ({ id, name, purpose: "", keyElements: [], navigatesTo: [], presentation: "stack" as const })
  const game: AppPlan = { ...plan, screens: [stack("sign-in", "Sign in"), stack("my-games", "My games"), stack("game", "Game")] }
  const built: AppDoc = { ...doc, screens: game.screens.map((s) => ({ id: s.id, name: s.name, state: "ready", code: "x" })) }
  // Postgres keeps an object's keys by length, not in the order they were written.
  const stored = <T extends { screens: object }>(m: T): T => ({ ...m, screens: Object.fromEntries(Object.entries(m.screens).sort(([a], [b]) => a.length - b.length)) })
  const opensOn = (m: Parameters<typeof compileManifest>[0]) => homeScreenId(compileManifest(m, { files: { "hooks/useAuth.ts": "" } })["app/index.tsx"])

  it("stays the plan's first screen after the manifest was stored", () => {
    const m = stored(syncManifest({ ...built, screens: [] }, game))
    expect(Object.keys(m.screens)[0]).toBe("game")
    expect(opensOn(m)).toBe("my-games")
    expect(validateManifest(m).diagnostics).toEqual([])
  })

  it("is found again for an app stored before it was written down, and when its screen is gone", () => {
    const { home: _, ...navigation } = syncManifest({ ...built, screens: [] }, game).navigation
    const old = stored({ ...syncManifest({ ...built, screens: [] }, game), navigation })
    expect(opensOn(ensureManifest({ ...built, manifest: old }, game)!)).toBe("my-games")
    const fewer: AppPlan = { ...game, screens: game.screens.filter((s) => s.id !== "my-games") }
    expect(syncManifest({ ...built, manifest: stored(syncManifest(built, game)) }, fewer).navigation.home).toBe("game")
  })

  it("isn't written for an app with tabs or without sign-in", () => {
    expect(syncManifest(doc, plan).navigation).not.toHaveProperty("home")
    expect(syncManifest(built, { ...game, screens: game.screens.slice(1) }).navigation).not.toHaveProperty("home")
  })
})

describe("syncManifest", () => {
  it("builds fresh from the plan when the doc has no manifest yet", () => {
    const m = syncManifest(doc, plan)
    expect(m.app.name).toBe("Habit Tracker!")
    expect(Object.keys(m.screens).sort()).toEqual(["add-habit", "habit-detail", "home", "profile"])
  })

  it("keeps a manifest-only customization across a rebuild that adds a screen", () => {
    const existing = fromLegacy(plan, doc)
    const renamed = { ...existing, screens: { ...existing.screens, profile: { ...existing.screens.profile, title: "You" } } }
    const next: AppPlan = { ...plan, screens: [...plan.screens, { id: "stats", name: "Stats", purpose: "", keyElements: [], navigatesTo: [], presentation: "tab" }] }
    const m = syncManifest({ ...doc, manifest: renamed }, next)
    expect(m.screens.profile.title).toBe("You")
    expect(m.screens.stats).toBeTruthy()
    expect(m.navigation.tabs).toContain("stats")
    const { diagnostics } = validateManifest(m)
    expect(diagnostics).toEqual([])
  })

  it("drops a manifest screen the plan no longer has", () => {
    const existing = fromLegacy(plan, doc)
    const next: AppPlan = { ...plan, screens: plan.screens.filter((s) => s.id !== "add-habit") }
    const m = syncManifest({ ...doc, manifest: existing }, next)
    expect(m.screens["add-habit"]).toBeUndefined()
    expect(m.navigation.tabs).toEqual(["home", "profile"])
    const { diagnostics } = validateManifest(m)
    expect(diagnostics).toEqual([])
  })

  it("follows a data model the rebuild made anew, with each push tap fitted to the screens", () => {
    const existing = fromLegacy(plan, doc)
    const data = {
      ...doc.data!,
      collections: [
        ...doc.data!.collections,
        { name: "cheers", label: "Cheers", access: "shared" as const, fields: [{ name: "habit", type: "relation" as const, to: "habits" }], seed: [], notify: [{ on: "create" as const, to: ["habit.ownerId"], title: "{actor} cheered you on" }] },
      ],
    }
    const m = syncManifest({ ...doc, data, manifest: existing }, plan)
    expect(m.collections.cheers.notify).toEqual([{ on: "create", to: ["habit.ownerId"], title: "{actor} cheered you on", opens: "habit-detail", openId: "habit" }])
  })

  it("records which collection a new screen's id belongs to, the same record the screens are written for", () => {
    const m = syncManifest({ ...doc, screens: [] }, plan)
    expect(m.screens["habit-detail"].collection).toBe("habits")
    expect(m.screens["add-habit"].collection).toBe("habits")
    expect(m.screens.home.collection).toBeUndefined()
  })

  it("returns the manifest unchanged when the plan didn't add or remove screens", () => {
    const existing = fromLegacy(plan, doc)
    expect(syncManifest({ ...doc, manifest: existing }, plan)).toBe(existing)
  })

  it("covers every plan screen on a brand-new project's first build, before any screen is actually built yet", () => {
    // Real bug: a new project's doc has no manifest and no built screens
    // yet (this call runs before the build loop). fromLegacy alone would
    // keep manifest.screens empty, which later made a repair drop every
    // screen from the doc once it existed.
    const unbuiltDoc: AppDoc = { ...doc, screens: [] }
    const m = syncManifest(unbuiltDoc, plan)
    expect(Object.keys(m.screens).sort()).toEqual(["add-habit", "habit-detail", "home", "profile"])
    expect(m.navigation.tabs).toEqual(["home", "profile"])
    const { diagnostics } = validateManifest(m)
    expect(diagnostics).toEqual([])
  })

  it("recovers a dangling initial screen when nothing was ever a tab and no screen is literally named 'home' (real bug: an all-stack app's first sync, before anything is built, falls back to fromLegacy's placeholder initial id, which never matches a real screen once building finishes, redirecting to a route that doesn't exist on every device)", () => {
    const shopPlan: AppPlan = {
      ...plan,
      screens: [
        { id: "product-list", name: "Shop", purpose: "", keyElements: [], navigatesTo: ["product-detail"], presentation: "stack" },
        { id: "product-detail", name: "Product Detail", purpose: "", keyElements: [], navigatesTo: [], presentation: "stack" },
        { id: "settings", name: "Settings", purpose: "", keyElements: [], navigatesTo: [], presentation: "stack" },
      ],
    }
    const unbuiltDoc: AppDoc = { ...doc, screens: [] }
    const m = syncManifest(unbuiltDoc, shopPlan)
    expect(m.navigation.tabs).toEqual([])
    expect(m.screens.home).toBeUndefined()
    expect(m.navigation.initial).toBe("product-list")
    const { diagnostics } = validateManifest(m)
    expect(diagnostics).toEqual([])
  })

  it("prefers a screen that doesn't need a param when recovering a dangling initial, even if it comes first in the plan", () => {
    const detailFirstPlan: AppPlan = {
      ...plan,
      screens: [
        { id: "habit-detail", name: "Habit Detail", purpose: "", keyElements: [], navigatesTo: [], presentation: "modal" },
        { id: "shop", name: "Shop", purpose: "", keyElements: [], navigatesTo: ["habit-detail"], presentation: "stack" },
      ],
    }
    const unbuiltDoc: AppDoc = { ...doc, screens: [] }
    const m = syncManifest(unbuiltDoc, detailFirstPlan)
    expect(m.screens["habit-detail"].params).toEqual({ id: "string" })
    expect(m.navigation.initial).toBe("shop")
  })
})

describe("version 2", () => {
  const v1 = { ...fromLegacy(plan, doc), schemaVersion: 1 as const }

  it("upgrades a version 1 manifest by its number alone: same files, same compiled output", () => {
    const v2 = upgradeManifest(v1)
    expect(v2.schemaVersion).toBe(2)
    expect({ ...v2, schemaVersion: 1 }).toEqual(v1)
    expect(compileManifest(v2)).toEqual(compileManifest(v1))
    expect(Object.keys(v2.screens).map((id) => screenFile(v2, id))).toEqual(["app/(tabs)/home.tsx", "app/(tabs)/profile.tsx", "app/habit-detail.tsx", "app/add-habit.tsx"])
    expect(ensureManifest({ ...doc, manifest: v1 }, null)?.schemaVersion).toBe(2)
  })

  it("takes where screens sit and the drawer from the plan on every rebuild", () => {
    const nestedPlan: AppPlan = { ...plan, drawer: true, screens: plan.screens.map((s) => (s.id === "habit-detail" ? { ...s, within: ["home"] } : s)) }
    const nested = syncManifest(doc, nestedPlan)
    expect(nested.navigation.drawer).toBe(true)
    expect(nested.screens["habit-detail"].within).toEqual(["home"])
    expect(validateManifest(nested).diagnostics).toEqual([])
    expect(screenFile(nested, "habit-detail")).toBe("app/(drawer)/(home)/habit-detail.tsx")
    // A later plan without them puts everything back.
    const flat = syncManifest({ ...doc, manifest: nested }, plan)
    expect(flat.navigation.drawer).toBeUndefined()
    expect(flat.screens["habit-detail"].within).toBeUndefined()
    expect(screenFile(flat, "habit-detail")).toBe("app/habit-detail.tsx")
  })

  it("gives a later step the params the plan says it is handed, typed for go() and useParams", () => {
    const carrying: AppPlan = { ...plan, screens: [...plan.screens, { ...plan.screens[0], id: "confirm-habit", name: "Confirm habit", presentation: "modal", navigatesTo: [], carries: ["habit", "startsAt"] }] }
    const manifest = syncManifest(doc, carrying)
    expect(manifest.screens["confirm-habit"].params).toEqual({ habit: "string", startsAt: "string" })
    expect(validateManifest(manifest).diagnostics).toEqual([])
    expect(compileManifest(manifest)["lib/nav.ts"]).toContain('"confirm-habit": { "habit": string; "startsAt": string }')
  })

  it("takes top tabs and the main destination's top label from the plan", () => {
    const toppedPlan: AppPlan = { ...plan, screens: plan.screens.map((s) => (s.id === "habit-detail" ? { ...s, top: "home" } : s.id === "home" ? { ...s, topLabel: "Today" } : s)) }
    const topped = syncManifest(doc, toppedPlan)
    expect(topped.screens.home.topLabel).toBe("Today")
    expect(validateManifest(topped).diagnostics).toEqual([])
    expect(screenFile(topped, "habit-detail")).toBe("app/(tabs)/(home)/(top)/habit-detail.tsx")
    const flat = syncManifest({ ...doc, manifest: topped }, plan)
    expect(flat.screens.home.topLabel).toBeUndefined()
    expect(screenFile(flat, "habit-detail")).toBe("app/habit-detail.tsx")
  })
})

describe("syncManifest server", () => {
  const api = (label: string) => ({ label, baseUrl: "https://api.weather.test", key: "WEATHER_KEY", auth: { in: "query" as const, name: "appid" }, endpoints: { now: { path: "/now", method: "GET" as const, params: [], sample: {} } } })
  const server = { secrets: { WEATHER_KEY: { label: "Weather key" } }, apis: { weather: api("Weather") } }

  it("brings the plan's APIs into the manifest, valid", () => {
    const m = syncManifest(doc, { ...plan, server })
    expect(m.server).toEqual(server)
    expect(validateManifest(m).diagnostics).toEqual([])
  })

  it("keeps an API an edit changed, and adds the plan's new ones", () => {
    const edited = { ...syncManifest(doc, plan), server: { ...server, apis: { weather: api("Edited") } } }
    const m = syncManifest({ ...doc, manifest: edited }, { ...plan, server: { ...server, apis: { weather: api("Weather"), forecast: api("Forecast") } } })
    expect(m.server?.apis.weather.label).toBe("Edited")
    expect(m.server?.apis.forecast.label).toBe("Forecast")
  })

  it("brings the plan's AI only into an app connected to a backend, where it runs", () => {
    const ai = { tasks: { tip: { label: "Tip", instructions: "Give one tip.", input: { spends: "text" as const }, sample: { tip: "Eat out less." } } }, chats: {} }
    const planned = { ...plan, server: { ...server, ai } }
    expect(syncManifest(doc, planned).server?.ai).toBeUndefined()
    expect(syncManifest({ ...doc, backend: { provider: "supabase", projectRef: "r" } }, planned).server?.ai).toEqual(ai)
  })
})

describe("syncManifest currency", () => {
  it("takes the plan's, and keeps one an edit changed", () => {
    const m = syncManifest(doc, { ...plan, currency: "INR" })
    expect(m.app.currency).toBe("INR")
    expect(validateManifest(m).diagnostics).toEqual([])
    expect(syncManifest({ ...doc, manifest: { ...m, app: { ...m.app, currency: "EUR" } } }, { ...plan, currency: "INR" }).app.currency).toBe("EUR")
    expect(syncManifest(doc, plan).app.currency).toBeUndefined()
  })

  it("is the payment provider's in an app that takes payments", () => {
    const m = syncManifest(doc, plan)
    const field = { type: "datetime" as const }
    const paid = { ...m, collections: { orders: { label: "Orders", fields: { paidAt: field }, seed: [], payment: { label: "Order", paid: "paidAt" } } } }
    expect(syncManifest({ ...doc, data: undefined, manifest: paid as unknown as typeof m }, { ...plan, currency: "USD" }).app.currency).toBe("INR")
  })
})
