import { proposePlanParams } from "../tools"
import { describe, expect, it } from "vitest"
import { MAX_SCREENS, TagStreamFilter, componentsHash, decodedPlan, describeUnparsed, normalizePlan, parseEditTag, parsePlannerReply, planSchema, rolesWithoutSignIn, serverIssues, screenBuildHash, shellHash, themeHash } from "@/lib/agent/protocol"
import type { AppPlan, PlanScreen } from "@app/shared/agent/types"

describe("parsePlannerReply", () => {
  it("extracts a valid plan and strips the tag from the visible text", () => {
    const plan = {
      appName: "Habit Tracker",
      summary: "Track daily habits",
      targetUsers: "Everyone",
      coreFeatures: ["Streaks"],
      design: { style: "Clean" },
      navigation: "Tabs",
      screens: [{ name: "Home", presentation: "tab" }],
    }
    const raw = `Here's a plan.\n<plan>${JSON.stringify(plan)}</plan>\nLet me know what you think.`
    const reply = parsePlannerReply(raw)
    expect(reply.plan?.appName).toBe("Habit Tracker")
    expect(reply.plan?.screens).toHaveLength(1)
    expect(reply.plan?.screens[0].id).toBe("home")
    expect(reply.text).toBe("Here's a plan.\n\nLet me know what you think.")
    expect(reply.planInvalid).toBe(false)
    expect(reply.approved).toBe(false)
    expect(reply.edit).toBeNull()
  })

  it("flags a <plan> block that fails validation without crashing", () => {
    const reply = parsePlannerReply("<plan>{ not json </plan>")
    expect(reply.plan).toBeNull()
    expect(reply.planInvalid).toBe(true)
  })

  it("detects approval", () => {
    expect(parsePlannerReply("Looks great! <approve/>").approved).toBe(true)
    expect(parsePlannerReply("Looks great! <approve />").approved).toBe(true)
    expect(parsePlannerReply("Looks great.").approved).toBe(false)
  })

  it("parses an edit tag only when there is no plan", () => {
    const reply = parsePlannerReply(`<edit targets="home,about">Make the header bigger.</edit>`)
    expect(reply.edit).toEqual({ targets: ["home", "about"], instruction: "Make the header bigger." })
    expect(reply.plan).toBeNull()
  })

  it("gives every screen a unique, stable id, deduping collisions", () => {
    const plan = {
      appName: "App",
      screens: [{ name: "Home" }, { name: "Home" }],
    }
    const reply = parsePlannerReply(`<plan>${JSON.stringify(plan)}</plan>`)
    expect(reply.plan?.screens.map((s) => s.id)).toEqual(["home", "home-2"])
  })

  it("caps screens at MAX_SCREENS", () => {
    const plan = {
      appName: "App",
      screens: Array.from({ length: MAX_SCREENS + 5 }, (_, i) => ({ name: `Screen ${i}` })),
    }
    const reply = parsePlannerReply(`<plan>${JSON.stringify(plan)}</plan>`)
    expect(reply.plan?.screens).toHaveLength(MAX_SCREENS)
  })
})

describe("parseEditTag", () => {
  it("returns null without an instruction", () => {
    expect(parseEditTag(`<edit targets="home"></edit>`)).toBeNull()
  })

  it("returns null with no edit tag", () => {
    expect(parseEditTag("just text")).toBeNull()
  })

  it("defaults to no targets", () => {
    expect(parseEditTag("<edit>Fix the bug.</edit>")).toEqual({ targets: [], instruction: "Fix the bug." })
  })
})

describe("plan hashes (screenBuildHash, shellHash, componentsHash, themeHash)", () => {
  // Postgres jsonb reorders object keys on storage (shorter keys first, then
  // alphabetical), unlike the in-memory object the planner just produced.
  // Rebuilding the same plan object with its keys inserted in that jsonb
  // order simulates reading a plan back from the database, which is exactly
  // what lib/agent/orchestrator.ts latestPlan() does on every build.
  const design = {
    style: "Clean",
    primaryColor: "#1a4be0",
    accentColor: "#f59e0b",
    backgroundColor: "#f6f7f9",
    surfaceColor: "#ffffff",
    textColor: "#111111",
    cornerRadius: "soft" as const,
    typography: "System sans-serif",
  }
  const screen: PlanScreen = { id: "home", name: "Home", purpose: "p", keyElements: ["a", "b"], navigatesTo: ["about"], presentation: "stack" }
  const makePlan = (keyOrder: "insertion" | "jsonb-like"): AppPlan => {
    const d = keyOrder === "insertion" ? design : Object.fromEntries(Object.entries(design).sort(([a], [b]) => a.length - b.length || a.localeCompare(b)))
    return { appName: "App", summary: "s", targetUsers: "t", coreFeatures: ["f"], design: d as typeof design, navigation: "n", screens: [screen] }
  }

  it("screenBuildHash doesn't depend on the plan object's key order", () => {
    expect(screenBuildHash(makePlan("insertion"), screen)).toBe(screenBuildHash(makePlan("jsonb-like"), screen))
  })

  it("shellHash doesn't depend on the plan object's key order", () => {
    expect(shellHash(makePlan("insertion"))).toBe(shellHash(makePlan("jsonb-like")))
  })

  it("componentsHash doesn't depend on the plan object's key order", () => {
    expect(componentsHash(makePlan("insertion"))).toBe(componentsHash(makePlan("jsonb-like")))
  })

  it("themeHash doesn't depend on the plan object's key order", () => {
    expect(themeHash(makePlan("insertion"))).toBe(themeHash(makePlan("jsonb-like")))
  })

  it("still changes when the content actually changes", () => {
    const changed: PlanScreen = { ...screen, keyElements: ["a", "b", "c"] }
    expect(screenBuildHash(makePlan("insertion"), screen)).not.toBe(screenBuildHash(makePlan("insertion"), changed))
  })
})

describe("TagStreamFilter", () => {
  it("passes through plain prose unchanged across chunks", () => {
    const f = new TagStreamFilter()
    let out = f.push("Hello ")
    out += f.push("world")
    out += f.end()
    expect(out).toBe("Hello world")
  })

  it("hides a <plan> block split across chunks and captures its content", () => {
    const f = new TagStreamFilter()
    let out = ""
    out += f.push("Here is a plan: <pla")
    out += f.push(`n>{"a":1}</pla`)
    out += f.push("n> done.")
    out += f.end()
    expect(out).toBe("Here is a plan:  done.")
    expect(f.planText).toBe('{"a":1}')
  })

  it("hides an <edit> block including its opening tag attributes", () => {
    const f = new TagStreamFilter()
    let out = f.push(`before <edit targets="home">change the title</edit> after`)
    out += f.end()
    expect(out).toBe("before  after")
    expect(f.editText).toBe(`<edit targets="home">change the title`)
  })

  it("drops a bare <approve/> tag", () => {
    const f = new TagStreamFilter()
    let out = f.push("Great! <approve/>")
    out += f.end()
    expect(out).toBe("Great! ")
  })
})

describe("normalizePlan flows", () => {
  const base = {
    appName: "Habits",
    screens: [
      { id: "Habit List", name: "Habits", presentation: "tab" },
      { id: "habit-edit", name: "Edit habit", presentation: "modal" },
    ],
  }
  const addHabit = {
    name: "Add a habit",
    steps: [{ open: "Habit List" }, { press: "Add habit", on: "Habits" }, { enter: "Read", field: "habit-name", on: "habit-edit" }, { press: "save-habit", on: "Edit habit" }, { expect: "saved", field: "Habit name" }],
  }

  it("keeps playable flows, with every screen and control as its normalized id", () => {
    expect(normalizePlan({ ...base, flows: [addHabit] })?.flows?.[0].steps).toEqual([
      { open: "habit-list" },
      { press: "add-habit", on: "habit-list" },
      { enter: "Read", field: "habit-name", on: "habit-edit" },
      { press: "save-habit", on: "habit-edit" },
      { expect: "saved", field: "habit-name" },
    ])
  })

  it("drops a flow with an unknown screen or a malformed step, keeping the plan", () => {
    const plan = normalizePlan({
      ...base,
      flows: [
        { name: "Ghost", steps: [{ open: "settings" }, { press: "save", on: "habit-edit" }, { expect: "saved" }] },
        { name: "Control on no screen", steps: [{ open: "habit-edit" }, { press: "save", on: "settings" }, { expect: "saved" }] },
        { name: "Two actions", steps: [{ open: "habit-edit" }, { press: "save", on: "habit-edit", expect: "saved" }] },
        { name: "Entering without a field", steps: [{ open: "habit-edit" }, { enter: "Read", on: "habit-edit" }, { expect: "saved" }] },
        { name: "By wording", steps: [{ open: "habit-edit" }, { tap: "Save" }, { see: "Saved" }] },
        addHabit,
      ],
    })
    expect(plan?.flows?.map((f) => f.name)).toEqual(["Add a habit"])
  })

  it("drops a flow that proves nothing: no result, a result before any action, or a field nothing was entered into", () => {
    const press = { press: "save", on: "habit-edit" }
    for (const steps of [[{ open: "habit-edit" }, press], [{ open: "habit-edit" }, { expect: "saved" }, press], [{ open: "habit-edit" }, press, { expect: "saved", field: "habit-name" }]])
      expect(normalizePlan({ ...base, flows: [{ name: "f", steps }] })?.flows).toBeUndefined()
  })

  it("ignores keys the tool call sent as null", () => {
    const plan = normalizePlan({ ...base, flows: [{ name: "Nulls", steps: [{ open: "habit-edit", press: null }, { press: "save", on: "habit-edit" }, { expect: "saved", field: null }] }] })
    expect(plan?.flows?.[0].steps).toEqual([{ open: "habit-edit" }, { press: "save", on: "habit-edit" }, { expect: "saved" }])
  })

  // The schema the planner is given and the check its plan must pass were once changed apart, and every flow was dropped.
  it("accepts every kind of step the planner's tool offers, and the tool passes them all on", () => {
    const steps = [{ open: "habit-list" }, { press: "add", on: "habit-list" }, { enter: "Read", field: "name", on: "habit-edit" }, { expect: "saved" }, { expect: "saved", field: "name" }, { expect: "screen" }]
    const sent = proposePlanParams.parse({ plan: { ...base, screens: base.screens.map((s) => ({ ...s, purpose: "", keyElements: [], navigatesTo: [] })), flows: [{ name: "All", steps }] } }) as { plan: unknown }
    expect(normalizePlan(sent.plan)?.flows?.[0].steps).toEqual(steps)
  })

  it("leaves flows out when none survive or they are not a list", () => {
    expect(normalizePlan({ ...base, flows: [{ name: "Empty", steps: [] }] })?.flows).toBeUndefined()
    expect(normalizePlan({ ...base, flows: "nope" })).not.toBeNull()
    expect(normalizePlan({ ...base, flows: "nope" })?.flows).toBeUndefined()
  })
})

describe("normalizePlan input", () => {
  it("accepts a plan sent as a JSON string", () => {
    const plan = { appName: "Habits", screens: [{ name: "Home", presentation: "tab" }] }
    expect(normalizePlan(JSON.stringify(plan))?.screens[0].id).toBe("home")
    expect(normalizePlan("not json")).toBeNull()
  })

  it("accepts a plan encoded twice or wrapped in a code fence", () => {
    const plan = { appName: "Habits", screens: [{ name: "Home", presentation: "tab" }] }
    expect(normalizePlan(JSON.stringify(JSON.stringify(plan)))?.screens[0].id).toBe("home")
    expect(normalizePlan("```json\n" + JSON.stringify(plan) + "\n```")?.screens[0].id).toBe("home")
  })

  it("decodes a string plan so a failed check reports the real field, not the string", () => {
    const bad = JSON.stringify({ appName: "Habits", screens: "Home" })
    const issue = planSchema.safeParse(decodedPlan(bad)).error?.issues[0]
    expect(issue?.path).toEqual(["screens"])
  })

  it("describes a plan string that won't parse by its length, the parse error and both ends", () => {
    const cut = JSON.stringify({ appName: "Habits", screens: [{ name: "Home" }], flows: [] }).slice(0, -12)
    const text = describeUnparsed(cut)
    expect(text).toContain(`${cut.length} chars`)
    expect(text).toMatch(/JSON/)
    expect(text).toContain('starts "{\\"appName\\"')
    expect(describeUnparsed(JSON.stringify({ appName: 1 }))).toContain("parses, but not as a plan")
  })
})

describe("normalizePlan navigation", () => {
  const screens = [
    { name: "Browse", presentation: "tab" },
    { name: "Saved", presentation: "tab" },
    { name: "Recipe", presentation: "stack", within: "Browse" },
    { name: "Sign in", presentation: "stack", group: "Auth" },
    { name: "Add recipe", presentation: "modal", within: "browse" },
    { name: "Cart", presentation: "stack", within: "recipe" },
    { name: "Welcome", presentation: "stack", group: "tabs" },
  ]

  it("keeps a placement the manifest accepts, resolved to screen ids, and drops the rest", () => {
    const plan = normalizePlan({ appName: "Recipes", screens })!
    const byId = Object.fromEntries(plan.screens.map((s) => [s.id, s]))
    expect(byId.recipe.within).toEqual(["browse"])
    expect(byId["sign-in"].group).toBe("auth")
    expect(byId["add-recipe"].within).toBeUndefined()
    expect(byId.cart.within).toBeUndefined()
    expect(byId.welcome.group).toBeUndefined()
  })

  it("keeps what a later step is handed when it can name a param, and never on a tab", () => {
    const plan = normalizePlan({ appName: "Salon", screens: [{ name: "Services", presentation: "tab", carries: ["service"] }, { name: "Confirm", presentation: "modal", carries: ["service", "startsAt", "the stylist", "service"] }] })!
    expect(plan.screens.map((s) => s.carries)).toEqual([undefined, ["service", "startsAt"]])
  })

  it("puts a screen in the stack of every tab that opens it, in tab order, even one the planner left out", () => {
    const plan = normalizePlan({
      appName: "Recipes",
      screens: [
        { name: "Browse", presentation: "tab", navigatesTo: ["Recipe"] },
        { name: "Saved", presentation: "tab", navigatesTo: ["recipe"] },
        { name: "Recipe", presentation: "stack", within: ["saved"] },
        { name: "Cook", presentation: "stack" },
      ],
    })!
    expect(plan.screens.find((s) => s.id === "recipe")?.within).toEqual(["browse", "saved"])
    expect(plan.screens.find((s) => s.id === "cook")?.within).toBeUndefined()
  })

  it("makes stack screens top tabs of the tab named, at most 4, labelling the tab's own view only when it has some", () => {
    const plan = normalizePlan({
      appName: "Bookings",
      screens: [
        { name: "Bookings", presentation: "tab", topLabel: "Upcoming" },
        { name: "Profile", presentation: "tab", topLabel: "Me" },
        ...["Past", "Cancelled", "Drafts", "Shared", "Archived"].map((name) => ({ name, presentation: "stack", top: "Bookings" })),
        { name: "Detail", presentation: "stack", top: "detail", within: ["bookings"] },
        { name: "Sheet", presentation: "modal", top: "bookings" },
      ],
    })!
    const byId = new Map(plan.screens.map((s) => [s.id, s]))
    expect(plan.screens.filter((s) => s.top === "bookings").map((s) => s.id)).toEqual(["past", "cancelled", "drafts", "shared"])
    expect(byId.get("archived")?.top).toBeUndefined()
    expect(byId.get("bookings")?.topLabel).toBe("Upcoming")
    expect(byId.get("profile")?.topLabel).toBeUndefined()
    expect(byId.get("detail")).toMatchObject({ within: ["bookings"] })
    expect(byId.get("detail")?.top).toBeUndefined()
    expect(byId.get("sheet")?.top).toBeUndefined()
  })

  it("uses a drawer only with 2-8 tabs", () => {
    expect(normalizePlan({ appName: "Recipes", drawer: true, screens })?.drawer).toBe(true)
    expect(normalizePlan({ appName: "Recipes", drawer: true, screens: [{ name: "Browse", presentation: "tab" }] })?.drawer).toBeUndefined()
    expect(normalizePlan({ appName: "Recipes", drawer: false, screens })).not.toHaveProperty("drawer")
  })
})

describe("screenBuildHash and navigation", () => {
  const plan = normalizePlan({ appName: "Recipes", screens: [{ name: "Browse", presentation: "tab" }, { name: "Saved", presentation: "tab" }, { name: "Recipe", presentation: "stack" }] })!
  const recipe = plan.screens[2]

  it("doesn't rebuild a screen that only moved into a tab's stack", () => {
    expect(screenBuildHash(plan, { ...recipe, within: ["browse"] })).toBe(screenBuildHash(plan, recipe))
  })

  it("rebuilds the main screens, and only those, when the tabs become a drawer", () => {
    const drawer = { ...plan, drawer: true }
    expect(screenBuildHash(drawer, plan.screens[0])).not.toBe(screenBuildHash(plan, plan.screens[0]))
    expect(screenBuildHash(drawer, recipe)).toBe(screenBuildHash(plan, recipe))
  })

  it("rebuilds a screen that becomes a top tab, and its tab, but not for a new top label", () => {
    const topped = { ...plan, screens: [plan.screens[0], plan.screens[1], { ...recipe, top: "browse" }] }
    expect(screenBuildHash(topped, topped.screens[2])).not.toBe(screenBuildHash(plan, recipe))
    expect(screenBuildHash(topped, topped.screens[0])).not.toBe(screenBuildHash(plan, plan.screens[0]))
    expect(screenBuildHash(topped, { ...topped.screens[0], topLabel: "All" })).toBe(screenBuildHash(topped, topped.screens[0]))
    expect(screenBuildHash(topped, plan.screens[1])).toBe(screenBuildHash(plan, plan.screens[1]))
  })
})

describe("normalizePlan apis", () => {
  const apis = (urls: string[]) => normalizePlan({ appName: "Prices", screens: [{ name: "Home", presentation: "tab" }], apis: urls })?.apis
  it("takes an API and a live feed, and neither when it isn't secure", () => {
    expect(apis(["https://api.example.com/a", "wss://feed.example.com/b"])).toEqual(["https://api.example.com/a", "wss://feed.example.com/b"])
    expect(apis(["ws://feed.example.com/b"])).toBeUndefined()
  })
})

describe("normalizePlan server", () => {
  const base = { appName: "Movies", screens: [{ name: "Browse", presentation: "tab" }] }
  const server = {
    secrets: { TMDB_KEY: { label: "TMDB key" } },
    apis: { movieDb: { label: "TMDB", baseUrl: "https://api.themoviedb.org/3", key: "TMDB_KEY", auth: { in: "header", name: "Authorization", prefix: "Bearer " }, endpoints: { search: { path: "/search/movie", params: ["query"], sample: { results: [] } } } } },
  }

  it("keeps a server section whose text lacks its last brackets", () => {
    const text = JSON.stringify(server)
    expect(normalizePlan({ ...base, server: text.slice(0, -1) })?.server?.secrets.TMDB_KEY.label).toBe("TMDB key")
    expect(serverIssues({ ...base, server: text.slice(0, -1) })).toEqual([])
  })

  it("says what is wrong with a server section it leaves out", () => {
    expect(serverIssues(base)).toEqual([])
    expect(serverIssues({ ...base, server: { ...server, secrets: {} } })[0]).toContain("TMDB_KEY")
    expect(serverIssues({ ...base, server: "not json" })).toHaveLength(1)
  })

  it("keeps a valid server section, also when it comes as a JSON string", () => {
    expect(normalizePlan({ ...base, server })?.server?.apis.movieDb.endpoints.search.method).toBe("GET")
    expect(normalizePlan({ ...base, server: JSON.stringify(server) })?.server?.secrets.TMDB_KEY.label).toBe("TMDB key")
  })

  it("leaves out one the manifest would reject, or one with no APIs, and keeps the rest of the plan", () => {
    const broken = normalizePlan({ ...base, server: { ...server, secrets: {} } })
    expect(broken?.server).toBeUndefined()
    expect(broken?.screens).toHaveLength(1)
    expect(normalizePlan({ ...base, server: { secrets: { TMDB_KEY: { label: "TMDB key" } } } })?.server).toBeUndefined()
  })
})

describe("normalizePlan roles", () => {
  const screen = (id: string, over: object = {}) => ({ id, name: id, purpose: "p", keyElements: [], navigatesTo: [], presentation: "tab", ...over })
  const planWith = (screens: object[]) => ({
    appName: "Canteen",
    summary: "s",
    targetUsers: "t",
    coreFeatures: ["f"],
    navigation: "n",
    design: { style: "s", primaryColor: "#111111", accentColor: "#222222", backgroundColor: "#ffffff", surfaceColor: "#ffffff", textColor: "#000000", cornerRadius: "soft", typography: "System" },
    screens,
    roles: [{ id: "cook", label: "Cook", does: "Changes the menu", join: "given" }, { id: "driver", label: "Driver", does: "Delivers", join: "self" }],
  })
  const signIn = screen("sign-in", { presentation: "stack" })

  it("keeps the roles and the screens that are for them", () => {
    const plan = normalizePlan(planWith([signIn, screen("menu"), screen("kitchen", { roles: ["cook", "chef"] })]))
    expect(plan?.roles?.map((r) => [r.id, r.join, r.does])).toEqual([["cook", "given", "Changes the menu"], ["driver", "self", "Delivers"]])
    expect(plan?.screens.map((s) => s.roles)).toEqual([undefined, undefined, ["cook"]])
  })

  it("leaves one main screen for people without a role", () => {
    const plan = normalizePlan(planWith([signIn, screen("menu", { roles: ["driver"] }), screen("kitchen", { roles: ["cook"] })]))
    expect(plan?.screens.map((s) => s.roles)).toEqual([undefined, undefined, ["cook"]])
  })

  it("drops them, and says so, when nobody can sign in", () => {
    const raw = planWith([screen("menu"), screen("kitchen", { roles: ["cook"] })])
    expect(normalizePlan(raw)?.roles).toBeUndefined()
    expect(rolesWithoutSignIn(raw)).toBe(true)
    expect(rolesWithoutSignIn(planWith([signIn, screen("menu")]))).toBe(false)
    expect(rolesWithoutSignIn({ ...raw, roles: [] })).toBe(false)
  })
})

describe("normalizePlan account screen", () => {
  const screen = (id: string, over: object = {}) => ({ id, name: id, purpose: "p", keyElements: [], navigatesTo: [], presentation: "tab", ...over })
  const signIn = screen("sign-in", { presentation: "stack", group: "auth" })
  const plan = (screens: object[]) =>
    normalizePlan({
      appName: "Canteen",
      summary: "s",
      targetUsers: "t",
      coreFeatures: ["f"],
      navigation: "n",
      design: { style: "s", primaryColor: "#111111", accentColor: "#222222", backgroundColor: "#ffffff", surfaceColor: "#ffffff", textColor: "#000000", cornerRadius: "soft", typography: "System" },
      screens,
      roles: [{ id: "cook", label: "Cook", does: "Cooks", join: "given" }],
    })!
  const chosen = (screens: object[]) => plan(screens).screens.filter((s) => s.account).map((s) => s.id)

  it("keeps the planner's choice, and only one", () => {
    expect(chosen([signIn, screen("profile", { account: true }), screen("menu", { account: true }), screen("orders")])).toEqual(["profile"])
  })

  it("picks the last main screen everyone sees when the choice is missing or can't be reached by all", () => {
    expect(chosen([signIn, screen("menu"), screen("orders"), screen("kitchen", { roles: ["cook"] })])).toEqual(["orders"])
    expect(chosen([{ ...signIn, account: true }, screen("menu"), screen("kitchen", { roles: ["cook"], account: true })])).toEqual(["menu"])
  })

  it("names one in an app without tabs, and none in an app without sign-in", () => {
    expect(chosen([signIn, screen("list", { presentation: "stack" })])).toEqual(["list"])
    expect(chosen([screen("menu", { account: true })])).toEqual([])
  })

  it("doesn't make an app planned before it rebuild the screen", () => {
    const p = plan([signIn, screen("menu")])
    const { account, ...before } = p.screens[1]
    expect(account).toBe(true)
    expect(screenBuildHash(p, p.screens[1])).toBe(screenBuildHash(p, before))
  })
})
