import { CONNECT_BACKEND_STEPS } from "@/lib/agent/ai-needs-backend"
import { describe, expect, it } from "vitest"
import { parseRouterReply, pendingEditOf, plainAnswer, resumedInstruction, ROUTER_INSTRUCTIONS, routerPrompt } from "@/lib/verify/router"
import type { AppManifest } from "@app/shared/manifest/schema"

const manifest: AppManifest = {
  schemaVersion: 1,
  app: { name: "Habit Tracker", slug: "habit-tracker" },
  screens: {
    home: { title: "Home", presentation: "tab", icon: "home-outline" },
    profile: { title: "Profile", presentation: "tab", icon: "person-outline" },
    "habit-detail": { title: "Habit Detail", presentation: "stack", params: { id: "string" }, collection: "habits" },
  },
  navigation: { tabs: ["home", "profile"], initial: "home" },
  collections: { habits: { label: "Habits", fields: { title: { type: "string" } }, seed: [] } },
  allowedPackages: [],
}

describe("parseRouterReply", () => {
  it("parses an edit route with targets", () => {
    const r = parseRouterReply("<route>edit</route>\n<targets>home, habit-detail</targets>")
    expect(r).toEqual({ route: "edit", targets: ["home", "habit-detail"], answer: undefined })
  })

  it("parses a question route with an answer and no targets", () => {
    const r = parseRouterReply("<route>question</route>\n<answer>You have Home, Profile and Habit Detail.</answer>")
    expect(r).toEqual({ route: "question", targets: [], answer: "You have Home, Profile and Habit Detail." })
  })

  it("parses add_screen and structure with no targets or answer needed", () => {
    expect(parseRouterReply("<route>add_screen</route>")).toEqual({ route: "add_screen", targets: [], answer: undefined })
    expect(parseRouterReply("<route>structure</route>")).toEqual({ route: "structure", targets: [], answer: undefined })
  })

  it("returns null for an unknown route", () => {
    expect(parseRouterReply("<route>delete_everything</route>")).toBeNull()
  })

  it("returns null when there is no <route> tag at all", () => {
    expect(parseRouterReply("I think this is an edit.")).toBeNull()
  })

  it("is case-insensitive on the route name", () => {
    expect(parseRouterReply("<route>EDIT</route>")).toEqual({ route: "edit", targets: [], answer: undefined })
  })
})

describe("routerPrompt", () => {
  it("lists every screen and the tab order", () => {
    const p = routerPrompt(manifest, "make the home tab title bigger")
    expect(p).toContain("home (tab): Home")
    expect(p).toContain(`habit-detail (stack, about "habits"): Habit Detail`)
    expect(p).toContain("Tabs: home, profile")
    expect(p).toContain("make the home tab title bigger")
  })

  it("says whether a backend is connected, so asking for real accounts isn't routed as an integration", () => {
    expect(routerPrompt(manifest, "x")).toContain("Backend: none connected yet")
    expect(routerPrompt(manifest, "x")).toContain(CONNECT_BACKEND_STEPS)
    expect(routerPrompt(manifest, "x", null, "connected")).toContain("Backend: connected")
  })
})

const ROUTERS_DESIGN = () => ROUTER_INSTRUCTIONS.split("\n").find((l) => l.startsWith("- design_system")) ?? ""

describe("ROUTER_INSTRUCTIONS", () => {
  it("maps a user's 'accent color' to primary, since that's the button color they see", () => {
    expect(ROUTER_INSTRUCTIONS).toMatch(/"accent color".*which is "primary"/s)
  })

  it("sends an app-wide change of a control's shape or the type scale to design_system, and one screen's to edit", () => {
    expect(ROUTERS_DESIGN()).toMatch(/pill-shaped or square buttons.*type scale/s)
    expect(ROUTERS_DESIGN()).toMatch(/one screen or one element is "edit"/)
    expect(parseRouterReply("<route>design_system</route>")).toEqual({ route: "design_system", targets: [], answer: undefined })
  })
})

describe("the tab_bar route", () => {
  it("is for how the bar looks, and leaves which tabs there are to structure", () => {
    const line = ROUTER_INSTRUCTIONS.split("\n").find((l) => l.startsWith("- tab_bar")) ?? ""
    expect(line).toMatch(/floating pill.*active tab.*order and icons is "structure"/s)
    expect(parseRouterReply("<route>tab_bar</route>")).toEqual({ route: "tab_bar", targets: [], answer: undefined })
  })

  it("tells the router when the app has a side menu and no bottom tabs", () => {
    expect(routerPrompt({ ...manifest, navigation: { ...manifest.navigation, drawer: true } }, "x")).toContain("Side menu (no bottom tabs)")
  })
})

describe("resuming an edit that asked a question", () => {
  const pending = { instruction: "Make the feed read posts from the store", targets: ["app/feed.tsx"] }

  it("reads the pending edit saved on the question's message, and nothing else", () => {
    expect(pendingEditOf({ pendingEdit: pending, version: 3 })).toEqual(pending)
    expect(pendingEditOf({ version: 3 })).toBeNull()
    expect(pendingEditOf(null)).toBeNull()
    expect(pendingEditOf({ pendingEdit: { instruction: "x", targets: [1] } })).toBeNull()
  })

  it("keeps a change that waits for a yes, and drops one it can't read", () => {
    const approve = { intent: "x", manifestPatch: [], files: [] }
    expect(pendingEditOf({ pendingEdit: { ...pending, approve } })).toEqual({ ...pending, approve })
    expect(pendingEditOf({ pendingEdit: { ...pending, approve: { files: "x" } } })).toEqual(pending)
  })

  it("takes only a plain yes as a yes: a condition or a question goes back to the edit", () => {
    for (const t of ["yes", "Yes please, just fix the problem I described.", "ok go ahead", "haan kar do"]) expect(plainAnswer(t)).toBe("yes")
    for (const t of ["no", "No thanks", "don't do that"]) expect(plainAnswer(t)).toBe("no")
    for (const t of ["yes but only for members", "ok?", "no, let only the owner accept", "yes, not for books though", "make the title bigger", "yesterday it worked", "okra recipes"]) expect(plainAnswer(t)).toBeNull()
  })

  it("gives the edit the original request, the question and the answer, since the answer alone means nothing", () => {
    const text = resumedInstruction(pending, "Do you want (a) the hook or (b) the store?", "(b)")
    expect(text.indexOf("Make the feed read posts from the store")).toBeLessThan(text.indexOf("(a) the hook or (b) the store"))
    expect(text.indexOf("(a) the hook or (b) the store")).toBeLessThan(text.lastIndexOf("(b)"))
    expect(text).toContain("They answered:\n(b)")
  })
})
