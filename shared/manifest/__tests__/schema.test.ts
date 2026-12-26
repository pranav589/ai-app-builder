import { describe, expect, it } from "vitest"
import { applyPatch, validateManifest, type AppManifest } from "@app/shared/manifest/schema"

const base: AppManifest = {
  schemaVersion: 1,
  app: { name: "Habit Tracker", slug: "habit-tracker" },
  screens: {
    home: { title: "Home", presentation: "tab", icon: "home-outline" },
    profile: { title: "Profile", presentation: "tab", icon: "person-outline" },
    "habit-detail": { title: "Habit", presentation: "stack", params: { id: "string" }, collection: "habits" },
  },
  navigation: { tabs: ["home", "profile"], initial: "home" },
  collections: {
    habits: { label: "Habits", fields: { title: { type: "string" } }, seed: [{ id: "h1", title: "Drink water" }] },
  },
  allowedPackages: ["react", "react-native"],
}

describe("validateManifest", () => {
  it("accepts a valid manifest", () => {
    const { manifest, diagnostics } = validateManifest(base)
    expect(diagnostics).toEqual([])
    expect(manifest?.app.name).toBe("Habit Tracker")
  })

  it("rejects a tab that isn't a screen", () => {
    const { manifest, diagnostics } = validateManifest({ ...base, navigation: { tabs: ["home", "missing"], initial: "home" } })
    expect(manifest).toBeUndefined()
    expect(diagnostics.some((d) => d.code === "unknown_screen")).toBe(true)
  })

  it("rejects a tab screen that declares params", () => {
    const { manifest, diagnostics } = validateManifest({
      ...base,
      screens: { ...base.screens, home: { title: "Home", presentation: "tab", icon: "home-outline", params: { id: "string" } } },
    })
    expect(manifest).toBeUndefined()
    expect(diagnostics.some((d) => d.code === "tab_params")).toBe(true)
  })

  it("rejects a tab screen with no icon", () => {
    const { manifest, diagnostics } = validateManifest({ ...base, screens: { ...base.screens, home: { title: "Home", presentation: "tab" } } })
    expect(manifest).toBeUndefined()
    expect(diagnostics.some((d) => d.code === "missing_icon")).toBe(true)
  })

  it("rejects an icon outside the icon vocabulary", () => {
    const { manifest, diagnostics } = validateManifest({ ...base, screens: { ...base.screens, home: { title: "Home", presentation: "tab", icon: "not-a-real-icon" } } })
    expect(manifest).toBeUndefined()
    expect(diagnostics.some((d) => d.code === "unknown_icon")).toBe(true)
  })

  it("rejects a screen referring to a collection that doesn't exist", () => {
    const { manifest, diagnostics } = validateManifest({
      ...base,
      screens: { ...base.screens, "habit-detail": { ...base.screens["habit-detail"], collection: "nope" } },
    })
    expect(manifest).toBeUndefined()
    expect(diagnostics.some((d) => d.code === "unknown_collection")).toBe(true)
  })

  it("rejects a reserved field name on a collection", () => {
    const { manifest, diagnostics } = validateManifest({
      ...base,
      collections: { habits: { label: "Habits", fields: { id: { type: "string" } }, seed: [] } },
    })
    expect(manifest).toBeUndefined()
    expect(diagnostics.some((d) => d.code === "reserved_field")).toBe(true)
  })

  it("rejects a seed row with a field the collection doesn't declare", () => {
    const { manifest, diagnostics } = validateManifest({
      ...base,
      collections: { habits: { label: "Habits", fields: { title: { type: "string" } }, seed: [{ id: "h1", bogus: 1 }] } },
    })
    expect(manifest).toBeUndefined()
    expect(diagnostics.some((d) => d.code === "unknown_field")).toBe(true)
  })

  it("rejects exactly one tab", () => {
    const { manifest, diagnostics } = validateManifest({
      ...base,
      screens: { ...base.screens, home: { title: "Home", presentation: "tab", icon: "home-outline" } },
      navigation: { tabs: ["home"], initial: "home" },
    })
    expect(diagnostics.some((d) => d.code === "tab_count")).toBe(true)
    expect(manifest).toBeUndefined()
  })

  it("rejects malformed input with a schema diagnostic instead of throwing", () => {
    const { manifest, diagnostics } = validateManifest({ not: "a manifest" })
    expect(manifest).toBeUndefined()
    expect(diagnostics.length).toBeGreaterThan(0)
    expect(diagnostics[0].code).toBe("schema")
  })
})

describe("applyPatch", () => {
  it("adds a new screen", () => {
    const { doc, error } = applyPatch(base, [{ op: "add", path: "/screens/settings", value: { title: "Settings", presentation: "stack" } }])
    expect(error).toBeUndefined()
    expect(doc?.screens.settings).toEqual({ title: "Settings", presentation: "stack" })
  })

  it("replaces a screen's title", () => {
    const { doc } = applyPatch(base, [{ op: "replace", path: "/screens/home/title", value: "Dashboard" }])
    expect(doc?.screens.home.title).toBe("Dashboard")
  })

  it("removes a screen", () => {
    const { doc } = applyPatch(base, [{ op: "remove", path: "/screens/habit-detail" }])
    expect(doc?.screens["habit-detail"]).toBeUndefined()
  })

  it("appends to an array with the '-' index", () => {
    const { doc } = applyPatch(base, [{ op: "add", path: "/navigation/tabs/-", value: "settings" }])
    expect(doc?.navigation.tabs).toEqual(["home", "profile", "settings"])
  })

  it("errors on a path that doesn't exist", () => {
    const { doc, error } = applyPatch(base, [{ op: "replace", path: "/screens/nope/title", value: "x" }])
    expect(doc).toBeUndefined()
    expect(error).toMatch(/does not exist/)
  })

  it("never mutates the original doc", () => {
    const before = JSON.stringify(base)
    applyPatch(base, [{ op: "remove", path: "/screens/home" }])
    expect(JSON.stringify(base)).toBe(before)
  })
})

describe("validateManifest nested navigation", () => {
  const withScreens = (screens: Record<string, unknown>, navigation?: Record<string, unknown>) => ({
    ...base,
    screens: { ...base.screens, ...screens },
    navigation: { ...base.navigation, ...navigation },
  })

  it("accepts a stack screen within a tab and one in a group", () => {
    const m = withScreens({ "habit-detail": { title: "Habit", presentation: "stack", within: ["home"] }, "sign-in": { title: "Sign in", presentation: "stack", group: "auth" } })
    expect(validateManifest(m).diagnostics).toEqual([])
  })

  it("rejects within naming something that isn't a main destination", () => {
    const { diagnostics } = validateManifest(withScreens({ "habit-detail": { title: "Habit", presentation: "stack", within: ["home", "habit-detail"] } }))
    expect(diagnostics.map((d) => d.code)).toContain("within_target")
  })

  it("rejects nesting a tab or modal screen, both fields at once, and the main navigation's folder as a group", () => {
    const codes = validateManifest(
      withScreens({
        "add-habit": { title: "Add", presentation: "modal", group: "flows" },
        "habit-detail": { title: "Habit", presentation: "stack", within: ["home"], group: "auth" },
        "sign-in": { title: "Sign in", presentation: "stack", group: "tabs" },
      })
    ).diagnostics.map((d) => d.code)
    expect(codes).toEqual(expect.arrayContaining(["nesting_presentation", "nesting_both", "group_name"]))
  })

  it("accepts top tabs beside a main destination, at most 4, and never with another placement", () => {
    const tops = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`view-${i}`, { title: `View ${i}`, presentation: "stack", top: "home" }]))
    expect(validateManifest(withScreens({ home: { ...base.screens.home, topLabel: "Today" }, ...tops(4) })).diagnostics).toEqual([])
    expect(validateManifest(withScreens(tops(5))).diagnostics.map((d) => d.code)).toEqual(["top_count"])
    const codes = validateManifest(
      withScreens({ "view-0": { title: "V", presentation: "stack", top: "view-0" }, "habit-detail": { title: "Habit", presentation: "stack", top: "home", within: ["home"] } })
    ).diagnostics.map((d) => d.code)
    expect(codes).toEqual(expect.arrayContaining(["top_target", "nesting_both"]))
  })

  it("allows up to 8 drawer items but no drawer with fewer than 2", () => {
    const screens = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`s${i}`, { title: `S${i}`, presentation: "tab", icon: "home-outline" }]))
    const ids = Object.keys(screens)
    expect(validateManifest({ ...base, screens, navigation: { tabs: ids, initial: "s0", drawer: true } }).diagnostics).toEqual([])
    expect(validateManifest({ ...base, screens, navigation: { tabs: ids, initial: "s0" } }).diagnostics.map((d) => d.code)).toContain("tab_count")
    expect(validateManifest({ ...base, screens, navigation: { tabs: [], initial: "s0", drawer: true } }).diagnostics.map((d) => d.code)).toContain("tab_count")
  })
})
