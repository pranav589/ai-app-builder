import { describe, expect, it } from "vitest"

import { remember, updateFrom } from "../live"

const base = { "app/index.tsx": "index v1", "app/_layout.tsx": "layout", "stores/habits.ts": "store v1" }

describe("revisions", () => {
  it("are named by their content, so the same code is the same revision", () => {
    const a = remember("p0", "android", base)
    expect(remember("p0", "android", { ...base })).toBe(a)
    expect(remember("p0", "android", { ...base, "app/index.tsx": "index v2" })).not.toBe(a)
    expect(remember("p0", "android", base, '{"expo":{}}')).not.toBe(a)
    expect(updateFrom("p0", "android", a, a)).toBeNull()
  })

  it("take a phone from its revision to the latest with only the modules that differ", () => {
    const v1 = remember("p1", "android", base)
    const v2 = remember("p1", "android", { ...base, "app/index.tsx": "index v2" })
    const v3 = remember("p1", "android", { ...base, "app/index.tsx": "index v2", "stores/habits.ts": "store v2" })
    expect(updateFrom("p1", "android", v1, v3)).toEqual({ type: "modules", rev: v3, changed: { "app/index.tsx": "index v2", "stores/habits.ts": "store v2" }, removed: [] })
    expect(updateFrom("p1", "android", v2, v3)).toEqual({ type: "modules", rev: v3, changed: { "stores/habits.ts": "store v2" }, removed: [] })
  })

  it("name a removed module and keep platforms apart", () => {
    const { "stores/habits.ts": _gone, ...rest } = base
    const from = remember("p3", "android", base)
    const to = remember("p3", "android", rest)
    expect(updateFrom("p3", "android", from, to)).toEqual({ type: "modules", rev: to, changed: {}, removed: ["stores/habits.ts"] })
    expect(updateFrom("p3", "ios", from, to)).toEqual({ type: "reload" })
  })

  it("reload a phone when a screen is added, app.json changes, or its revision is unknown", () => {
    const from = remember("p4", "android", base, "{}")
    expect(updateFrom("p4", "android", from, remember("p4", "android", { ...base, "app/settings.tsx": "new screen" }, "{}"))).toEqual({ type: "reload" })
    expect(updateFrom("p4", "android", from, remember("p4", "android", base, '{"expo":{"name":"New"}}'))).toEqual({ type: "reload" })
    expect(updateFrom("p4", "android", "from-before-a-restart", from)).toEqual({ type: "reload" })
  })
})
