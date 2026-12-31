import { describe, expect, it } from "vitest"
import { compileManifest } from "@app/shared/manifest/compile"
import type { AppManifest } from "@app/shared/manifest/schema"
import { TAB_BAR_PATH, TAB_BAR_TYPES_PATH } from "@app/shared/manifest/tab-bar"
import type { ChangeSet, Workspace } from "@app/shared/verify/types"
import { baseWorkspace } from "@/lib/app-project/__tests__/test-workspace"
import { mentionsTabBar, selectFiles } from "@/lib/verify/context"
import { policyGate } from "@/lib/verify/gates/policy"
import { renderGate } from "@/lib/verify/gates/render"
import { screensToCheck } from "@/lib/verify/gates/render-host"
import { typecheckGate } from "@/lib/verify/gates/typecheck"
import { applyChangeSet } from "@/lib/verify/workspace"
import { EXPANDING_LABEL, FLOATING_PILL, RAISED_CIRCLE } from "./tab-bar-samples"

const LAYOUT = "app/(tabs)/_layout.tsx"
const manifest: AppManifest = {
  schemaVersion: 2,
  app: { name: "Bar", slug: "bar" },
  screens: {
    home: { title: "Home", presentation: "tab", icon: "home-outline" },
    search: { title: "Search", presentation: "tab", icon: "search-outline" },
    profile: { title: "Profile", presentation: "tab", icon: "person-outline" },
    about: { title: "About", presentation: "stack" },
  },
  navigation: { tabs: ["home", "search", "profile"], initial: "home" },
  collections: {},
  allowedPackages: [],
}
const screen = (name: string) => `import { Screen, Text } from "@/kit"\nexport default function ${name}() {\n  return <Screen><Text>${name} content</Text></Screen>\n}\n`

function base(m = manifest): Workspace {
  const files = { ...baseWorkspace("").files }
  delete files["app/home.tsx"]
  Object.assign(files, compileManifest(m), { "app/(tabs)/home.tsx": screen("Home"), "app/(tabs)/search.tsx": screen("Search"), "app/(tabs)/profile.tsx": screen("Profile"), "app/about.tsx": screen("About") })
  return { files, manifest: m }
}
const change = (over: Partial<ChangeSet>): ChangeSet => ({ intent: "", manifestPatch: [], files: [], ...over })
const write = (content: string) => change({ files: [{ path: TAB_BAR_PATH, op: "write", content }] })

describe("an app's own tab bar", () => {
  it("switches the layout when the file is written, and back when it is deleted", () => {
    const start = base()
    const own = applyChangeSet(start, write(FLOATING_PILL))
    expect(own.changed).toEqual(expect.arrayContaining([LAYOUT, TAB_BAR_PATH, TAB_BAR_TYPES_PATH]))
    expect(own.ws!.files[LAYOUT]).toContain('import AppTabBar from "@/components/AppTabBar"')
    const back = applyChangeSet(own.ws!, change({ files: [{ path: TAB_BAR_PATH, op: "delete" }] }))
    expect(back.ws!.files[LAYOUT]).toBe(start.files[LAYOUT])
    expect(back.ws!.files[TAB_BAR_TYPES_PATH]).toBeUndefined()
  })

  it("animates a tab change with either bar: the native one by its own wrapper on Android, the app's by the tabs' transition", async () => {
    const native = base()
    expect(native.files[LAYOUT]).toContain("<NativeTabs {...TAB_LAYOUT}")
    expect((await typecheckGate(native, [LAYOUT])).diagnostics.filter((d) => d.severity === "error")).toEqual([])
    expect(applyChangeSet(native, write(FLOATING_PILL)).ws!.files[LAYOUT]).toContain('animation: reduced ? "none" : "shift"')
  }, 60_000)

  it("does not let a change write the generated types", () => {
    expect(applyChangeSet(base(), change({ files: [{ path: TAB_BAR_TYPES_PATH, op: "write", content: "" }] })).diagnostics[0].code).toBe("compiler_owned")
  })

  it("checks every tab, and only the tabs, when the bar changes", () => {
    const own = applyChangeSet(base(), write(FLOATING_PILL))
    expect(screensToCheck(own.ws!, [TAB_BAR_PATH]).sort()).toEqual(["app/(tabs)/home.tsx", "app/(tabs)/profile.tsx", "app/(tabs)/search.tsx"])
  })

  it("shows a screen for style when the bar isn't written yet, not the whole app", () => {
    expect(selectFiles(base(), [TAB_BAR_PATH]).map((f) => f.path)).toEqual(["app/(tabs)/home.tsx"])
  })

  it.each([
    ["a floating pill", FLOATING_PILL],
    ["a raised circle", RAISED_CIRCLE],
    ["an expanding label", EXPANDING_LABEL],
  ])("passes the gates with %s", async (_name, code) => {
    const { ws, changed } = applyChangeSet(base(), write(code))
    const results = [policyGate(ws!, changed), await typecheckGate(ws!, changed), await renderGate(ws!, changed)]
    expect(results.flatMap((r) => r.diagnostics.filter((d) => d.severity === "error"))).toEqual([])
  }, 60_000)

  it("type-checks a bar used on one platform only", async () => {
    const { ws, changed } = applyChangeSet(base(), { ...write(FLOATING_PILL), manifestPatch: [{ op: "add", path: "/navigation/tabBarOn", value: "android" }] })
    expect(ws!.files[LAYOUT]).toContain('Platform.OS === "android" ? <OwnTabs /> : <PlatformTabs />')
    expect((await typecheckGate(ws!, changed)).diagnostics.filter((d) => d.severity === "error")).toEqual([])
  }, 60_000)

  it("rejects a bar that leaves a tab out", async () => {
    const { ws, changed } = applyChangeSet(base(), write(FLOATING_PILL.replace("{tabs.map(", "{tabs.slice(1).map(")))
    expect((await renderGate(ws!, changed)).diagnostics.map((d) => d.code)).toEqual(["tab_bar_tabs"])
  }, 60_000)
})

describe("mentionsTabBar", () => {
  it.each(["I want pill shaped bottom tabs", "make the active tab a raised circle", "hide labels in the tab bar", "animate the bottom nav"])("yes: %s", (s) => expect(mentionsTabBar(s)).toBe(true))
  it.each(["make the title bigger", "add tabs to the orders screen", "move the button to the bottom"])("no: %s", (s) => expect(mentionsTabBar(s)).toBe(false))
})
