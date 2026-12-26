import { describe, expect, it } from "vitest"
import { MAX_SCREENS, TagStreamFilter, componentsHash, decodedPlan, describeUnparsed, normalizePlan, parseEditTag, parsePlannerReply, planSchema, screenBuildHash, shellHash, themeHash } from "@/lib/agent/protocol"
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
    steps: [{ open: "Habit List" }, { tap: "Add habit" }, { type: "Read", into: "Habit name" }, { tap: "Save habit" }, { see: "Read" }],
  }

  it("keeps playable flows and rewrites open to the normalized screen id", () => {
    const plan = normalizePlan({ ...base, flows: [addHabit, { name: "By name", steps: [{ open: "Edit habit" }] }] })
    expect(plan?.flows?.[0].steps[0]).toEqual({ open: "habit-list" })
    expect(plan?.flows?.[0].steps).toHaveLength(5)
    expect(plan?.flows?.[1].steps[0]).toEqual({ open: "habit-edit" })
  })

  it("drops a flow with an unknown screen or a malformed step, keeping the plan", () => {
    const plan = normalizePlan({
      ...base,
      flows: [
        { name: "Ghost", steps: [{ open: "settings" }, { tap: "Save" }] },
        { name: "Two actions", steps: [{ open: "habit-edit" }, { tap: "Save", see: "Saved" }] },
        { name: "Typing without a field", steps: [{ open: "habit-edit" }, { type: "Read" }] },
        addHabit,
      ],
    })
    expect(plan?.flows?.map((f) => f.name)).toEqual(["Add a habit"])
  })

  it("drops a step that only sees a label the flow tapped", () => {
    const plan = normalizePlan({ ...base, flows: [{ name: "Tabs", steps: [{ open: "Habit List" }, { tap: "History" }, { see: "History" }] }] })
    expect(plan?.flows?.[0].steps).toEqual([{ open: "habit-list" }, { tap: "History" }])
  })

  it("ignores keys the tool call sent as null", () => {
    const plan = normalizePlan({ ...base, flows: [{ name: "Nulls", steps: [{ open: "habit-edit", tap: null }, { tap: "Save habit", see: null }] }] })
    expect(plan?.flows?.[0].steps).toEqual([{ open: "habit-edit" }, { tap: "Save habit" }])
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
