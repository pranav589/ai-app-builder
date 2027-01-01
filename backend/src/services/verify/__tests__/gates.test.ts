import { describe, expect, it } from "vitest"
import { parseGate } from "@/lib/verify/gates/parse"
import { policyGate } from "@/lib/verify/gates/policy"
import type { Workspace } from "@app/shared/verify/types"

const ws = (files: Record<string, string>): Workspace => ({ files })

describe("parseGate", () => {
  it("passes valid TSX", () => {
    const r = parseGate(ws({ "app/home.tsx": "export default function Home() {\n  return null\n}\n" }))
    expect(r.ok).toBe(true)
  })

  it("flags a syntax error", () => {
    const r = parseGate(ws({ "app/home.tsx": "export default function( {" }))
    expect(r.ok).toBe(false)
    expect(r.diagnostics[0].code).toBe("syntax")
  })

  it("ignores files outside the app-owned paths", () => {
    const r = parseGate(ws({ "theme/index.tsx": "export default function( {" }))
    expect(r.ok).toBe(true)
  })
})

describe("policyGate", () => {
  const files = { "app/home.tsx": "" }

  it("passes a clean file", () => {
    const code = `import { Screen } from "@/kit"\nexport default function Home() {\n  return <Screen />\n}\n`
    const r = policyGate(ws({ ...files, "kit/index.tsx": "export {}", "app/home.tsx": code }))
    expect(r.ok).toBe(true)
  })

  it("flags a disallowed package", () => {
    const code = `import { pad } from "left-pad"\nexport default function Home() { return null }`
    const r = policyGate(ws({ "app/home.tsx": code }))
    expect(r.ok).toBe(false)
    expect(r.diagnostics.some((d) => d.code === "import_not_allowed")).toBe(true)
  })

  it("flags an unresolved project import", () => {
    const code = `import { Thing } from "@/components/missing"\nexport default function Home() { return null }`
    const r = policyGate(ws({ "app/home.tsx": code }))
    expect(r.diagnostics.some((d) => d.code === "import_not_resolved")).toBe(true)
  })

  it("allows the platform module", () => {
    const code = `import { useTheme } from "@/theme"\nexport default function Home() { return null }`
    const r = policyGate(ws({ "app/home.tsx": code }))
    expect(r.ok).toBe(true)
  })

  it("allows zustand and react-query, used for state and (once connected) data", () => {
    const code = `import { create } from "zustand"\nimport { useQuery } from "@tanstack/react-query"\nexport default function Home() { return null }`
    const r = policyGate(ws({ "app/home.tsx": code }))
    expect(r.ok).toBe(true)
  })

  it("flags a missing default export on a route file", () => {
    const r = policyGate(ws({ "app/home.tsx": "export function Home() { return null }" }))
    expect(r.diagnostics.some((d) => d.code === "missing_default_export")).toBe(true)
  })

  it("flags a raw fetch call in a screen", () => {
    const code = `export default function Home() {\n  fetch("https://example.com")\n  return null\n}`
    const r = policyGate(ws({ "app/home.tsx": code }))
    expect(r.diagnostics.some((d) => d.code === "network")).toBe(true)
  })

  it("has a live feed read in a hook, with the platform's own connection", () => {
    const flagged = (files: Record<string, string>) => policyGate(ws(files)).diagnostics.some((d) => d.code === "network")
    const read = `import { useLiveFeed } from "@/live-feed"\nexport const usePrice = () => useLiveFeed("wss://x.dev/a", { initial: null, on: (d) => d })`
    expect(flagged({ "hooks/usePrice.ts": read })).toBe(false)
    expect(flagged({ "components/Price.tsx": read })).toBe(true)
    expect(flagged({ "hooks/usePrice.ts": `export const usePrice = () => new EventSource("https://x.dev/a")` })).toBe(true)
  })

  it("allows fetch in a hook but still flags XMLHttpRequest there", () => {
    const hook = `export function useWeather() {\n  fetch("https://api.open-meteo.com/v1/forecast")\n  return null\n}`
    expect(policyGate(ws({ "hooks/useWeather.ts": hook })).diagnostics.some((d) => d.code === "network")).toBe(false)
    const xhr = `export function useWeather() {\n  new XMLHttpRequest()\n  return null\n}`
    expect(policyGate(ws({ "hooks/useWeather.ts": xhr })).diagnostics.some((d) => d.code === "network")).toBe(true)
  })

  it("flags StyleSheet.absoluteFillObject, which is gone from React Native", () => {
    const bad = `import { StyleSheet } from "react-native"\nconst s = StyleSheet.create({ rules: { ...StyleSheet.absoluteFillObject } })\nexport default function Home() { return null }`
    expect(policyGate(ws({ "app/home.tsx": bad })).diagnostics.some((d) => d.code === "removed_api")).toBe(true)
    const ok = bad.replace("absoluteFillObject", "absoluteFill")
    expect(policyGate(ws({ "app/home.tsx": ok })).diagnostics.some((d) => d.code === "removed_api")).toBe(false)
  })

  it("flags a count written before pluralize, which already includes it", () => {
    const screen = (text: string) => `import { pluralize } from "@/format"\nexport default function Saved({ n }: { n: number }) { return ${text} }`
    for (const bad of ["`${items.length} ${pluralize(items.length, \"recipe\")} saved`", "<Text>{n} {pluralize(n, \"recipe\")}</Text>"])
      expect(policyGate(ws({ "app/saved.tsx": screen(bad) })).diagnostics.some((d) => d.code === "pluralize_count")).toBe(true)
    for (const ok of ["`${pluralize(items.length, \"recipe\")} saved`", "`${total} of ${pluralize(n, \"recipe\")}`"])
      expect(policyGate(ws({ "app/saved.tsx": screen(ok) })).diagnostics.some((d) => d.code === "pluralize_count")).toBe(false)
  })

  it("flags reaching Function through a constructor chain", () => {
    for (const body of [
      'fetch.constructor("return process")()',
      'globalThis.matchMedia.constructor.constructor("return 1")',
      'window["constructor"]',
      "({}).__proto__",
    ]) {
      const code = "export default function Home() {\n  " + body + "\n  return null\n}"
      const r = policyGate(ws({ "app/home.tsx": code }))
      expect(r.diagnostics.some((d) => d.code === "eval"), body).toBe(true)
    }
  })

  it("allows a class's own constructor", () => {
    const code = "class Box { constructor(public n: number) {} }\nexport default function Home() {\n  new Box(1)\n  return null\n}"
    expect(policyGate(ws({ "app/home.tsx": code })).diagnostics.some((d) => d.code === "eval")).toBe(false)
  })

  it("flags eval", () => {
    const code = `export default function Home() {\n  eval("1+1")\n  return null\n}`
    const r = policyGate(ws({ "app/home.tsx": code }))
    expect(r.diagnostics.some((d) => d.code === "eval")).toBe(true)
  })

  it("flags a file over the line limit", () => {
    const code = "export default function Home() {\n" + "  const x = 1\n".repeat(300) + "}\n"
    const r = policyGate(ws({ "app/home.tsx": code }))
    expect(r.diagnostics.some((d) => d.code === "file_too_long")).toBe(true)
  })

  describe("hard-coded colors", () => {
    const HEX = ["#ff0000", "#00ff00", "#0000ff", "#ff00ff"]
    const colors = (n: number) => `export default function Home() {\n${HEX.slice(0, n).map((c, i) => `  const c${i} = "${c}"\n`).join("")}  return null\n}`

    it("blocks a new file with more than two", () => {
      const r = policyGate(ws({ "app/home.tsx": colors(3) }))
      expect(r.diagnostics.find((d) => d.code === "literal_color")?.severity).toBe("error")
      expect(r.ok).toBe(false)
    })

    it("allows two, and white/black/rgba scrims", () => {
      expect(policyGate(ws({ "app/home.tsx": colors(2) })).diagnostics.some((d) => d.code === "literal_color")).toBe(false)
      const scrims = `export default function Home() {\n  return ["#fff", "#000", "rgba(0,0,0,0.4)", "rgba(255,255,255,0.8)"]\n}`
      expect(policyGate(ws({ "app/home.tsx": scrims })).diagnostics.some((d) => d.code === "literal_color")).toBe(false)
    })

    it("only warns for a file that already had them, unless the edit adds more", () => {
      const base = ws({ "app/home.tsx": colors(3) })
      const same = policyGate(ws({ "app/home.tsx": colors(3) + "// edited\n" }), ["app/home.tsx"], undefined, base)
      expect(same.diagnostics.find((d) => d.code === "literal_color")?.severity).toBe("warning")
      expect(same.ok).toBe(true)
      const more = policyGate(ws({ "app/home.tsx": colors(4) }), ["app/home.tsx"], undefined, base)
      expect(more.diagnostics.find((d) => d.code === "literal_color")?.severity).toBe("error")
    })
  })

  it("rejects a new import of expo-notifications, but lets a file that had one keep it", () => {
    const direct = `import * as Notifications from "expo-notifications"\nexport default function Home() {\n  return null\n}`
    const flagged = (base?: Workspace) => policyGate(ws({ "app/home.tsx": direct }), ["app/home.tsx"], undefined, base).diagnostics.some((d) => d.code === "direct_notifications")
    expect(flagged()).toBe(true)
    expect(flagged(ws({ "app/home.tsx": "export default function Home() {\n  return null\n}" }))).toBe(true)
    expect(flagged(ws({ "app/home.tsx": direct }))).toBe(false)
  })

  describe("reminder controls that schedule nothing", () => {
    const screen = (body: string) => `import { Toggle } from "@/kit"\nexport default function Home() {\n  ${body}\n  return <Toggle value={on} label="Daily reminder" onValueChange={setOn} />\n}`
    const flagged = (files: Record<string, string>, base?: Workspace) => policyGate(ws(files), ["app/home.tsx"], undefined, base).diagnostics.some((d) => d.code === "reminder_not_scheduled")

    it("rejects a new one, and accepts it when the screen or the root layout schedules", () => {
      expect(flagged({ "app/home.tsx": screen("") })).toBe(true)
      expect(flagged({ "app/home.tsx": screen("useReminders(\"daily\", [])") })).toBe(false)
      expect(flagged({ "app/home.tsx": screen(""), "app/_layout.tsx": "useReminders(\"habits\", [])" })).toBe(false)
      // The module defines the function in every app, so it doesn't count.
      expect(flagged({ "app/home.tsx": screen(""), "notifications/index.tsx": "export function useReminders(" })).toBe(true)
    })

    it("leaves a screen that already had it, and toggles about something else, alone", () => {
      expect(flagged({ "app/home.tsx": screen("") }, ws({ "app/home.tsx": screen("") }))).toBe(false)
      expect(flagged({ "app/home.tsx": screen("").replace("Daily reminder", "Metric units") })).toBe(false)
    })
  })

  describe("an alert about live data the settings promise", () => {
    const base = {
      "app/index.tsx": 'export default function Index() {\n  return <Redirect href="/home" />\n}',
      "hooks/useSettings.ts": 'const DEFAULTS = {\n  "rainAlert": false\n}\n',
      "hooks/useWeather.ts": "export const useWeather = () => fetch(URL)",
    }
    const HOME = "export default function Home() { return null }"
    const SETTINGS = `import { Toggle } from "@/kit"\nexport default function Settings() { return <Toggle label="Rain alert" value={settings.rainAlert} onValueChange={(rainAlert) => set({ rainAlert })} /> }`
    const codes = (files: Record<string, string>, changed: string, before?: Workspace) =>
      policyGate(ws({ ...base, ...files }), [changed], undefined, before).diagnostics.map((d) => d.code).filter((c) => /alert_not|reminder_not/.test(c))

    it("is owed by the screen the app opens on, and only there", () => {
      expect(codes({ "app/home.tsx": HOME }, "app/home.tsx")).toEqual(["alert_not_scheduled"])
      expect(codes({ "app/home.tsx": `${HOME}\nuseReminders("rain", [])` }, "app/home.tsx")).toEqual([])
      expect(codes({ "app/other.tsx": HOME }, "app/other.tsx")).toEqual([])
    })

    it("leaves the switch alone while that screen isn't built, and holds it to the rule once it is", () => {
      expect(codes({ "app/settings.tsx": SETTINGS }, "app/settings.tsx")).toEqual([])
      expect(codes({ "app/home.tsx": HOME, "app/settings.tsx": SETTINGS }, "app/settings.tsx")).toEqual(["reminder_not_scheduled"])
    })

    it("doesn't block an edit to an app built before it, or an app with no live data", () => {
      expect(codes({ "app/home.tsx": HOME }, "app/home.tsx", ws({ ...base, "app/home.tsx": HOME }))).toEqual([])
      expect(codes({ "app/home.tsx": HOME, "hooks/useWeather.ts": "" }, "app/home.tsx")).toEqual([])
    })
  })

  describe("reminders that are always on", () => {
    const fixed = 'useReminders("daily", [{ id: "daily", title: "Log your spends", when: { daily: "21:00" } }])'
    const flagged = (code: string, before?: string) =>
      policyGate(ws({ "app/home.tsx": code }), ["app/home.tsx"], undefined, before === undefined ? undefined : ws({ "app/home.tsx": before })).diagnostics.some((d) => d.code === "reminder_always_on")

    it("rejects a list written out in the call, which never asks for permission", () => {
      expect(flagged(`export default function Home() {\n  ${fixed}\n  return null\n}`)).toBe(true)
    })

    it("accepts one behind a switch, and leaves a screen that already had it alone", () => {
      const switched = 'useReminders("daily", on ? [{ id: "daily", title: "Log", when: { daily: time } }] : [])'
      expect(flagged(`export default function Home() {\n  ${switched}\n  return null\n}`)).toBe(false)
      const code = `export default function Home() {\n  ${fixed}\n  return null\n}`
      expect(flagged(code, code)).toBe(false)
    })
  })

  describe("Reanimated dependency arrays", () => {
    const screen = (hook: string) =>
      `import Animated, { useSharedValue, useAnimatedStyle, useDerivedValue, useAnimatedReaction } from "react-native-reanimated"\nexport default function Home() {\n  const p = useSharedValue(0)\n  ${hook}\n  return null\n}`

    it("blocks useAnimatedStyle without a dependency array, at its line", () => {
      const r = policyGate(ws({ "app/home.tsx": screen(`const s = useAnimatedStyle(() => ({ opacity: p.value, transform: [{ scale: p.value }] }))`) }))
      const d = r.diagnostics.find((d) => d.code === "reanimated_deps")
      expect(r.ok).toBe(false)
      expect(d?.line).toBe(4)
      expect(d?.message).toContain("useAnimatedStyle")
    })

    it("passes hooks that list their dependencies, including multi-line and generic calls", () => {
      const hooks = [
        `const s = useAnimatedStyle(() => ({ opacity: p.value }), [p])`,
        `const s = useAnimatedStyle(\n    () => {\n      return { opacity: p.value }\n    },\n    [p],\n  )`,
        `const d = useDerivedValue<number>(() => p.value * 2, [p])`,
        `useAnimatedReaction(() => p.value, (v) => { console.log("a, b", v) }, [p])`,
      ]
      for (const h of hooks) expect(policyGate(ws({ "app/home.tsx": screen(h) })).ok, h).toBe(true)
    })

    it("counts a trailing comma as no argument", () => {
      const r = policyGate(ws({ "app/home.tsx": screen(`const s = useAnimatedStyle(() => ({ opacity: p.value }),)`) }))
      expect(r.diagnostics.some((d) => d.code === "reanimated_deps")).toBe(true)
    })

    it("blocks useAnimatedReaction with only its two callbacks", () => {
      const r = policyGate(ws({ "app/home.tsx": screen(`useAnimatedReaction(() => p.value, (v) => {})`) }))
      expect(r.diagnostics.some((d) => d.code === "reanimated_deps")).toBe(true)
    })

    it("warns (but doesn't block) on animating layout props", () => {
      const r = policyGate(ws({ "app/home.tsx": screen(`const s = useAnimatedStyle(() => ({ width: p.value * 100 }), [p])`) }))
      expect(r.diagnostics.find((d) => d.code === "animated_layout_prop")?.severity).toBe("warning")
      expect(r.ok).toBe(true)
    })
  })

  it("ignores violations in files this change didn't touch", () => {
    const tooLong = "export default function Old() {\n" + "  const x = 1\n".repeat(300) + "}\n"
    const edited = `import { Screen } from "@/kit"\nexport default function Home() {\n  return <Screen />\n}\n`
    const r = policyGate(ws({ "kit/index.tsx": "export {}", "app/old.tsx": tooLong, "app/home.tsx": edited }), ["app/home.tsx"])
    expect(r.ok).toBe(true)
  })

  it("still checks a changed file even when other files are also in scope", () => {
    const tooLong = "export default function Old() {\n" + "  const x = 1\n".repeat(300) + "}\n"
    const r = policyGate(ws({ "app/old.tsx": tooLong }), ["app/old.tsx"])
    expect(r.ok).toBe(false)
  })

  it("doesn't block a file that was already over the limit before this edit, as long as it didn't grow", () => {
    const tooLong = "export default function Old() {\n" + "  const x = 1\n".repeat(300) + "}\n"
    const sameLength = tooLong.replace("x = 1", "x = 2")
    const r = policyGate(ws({ "app/old.tsx": sameLength }), ["app/old.tsx"], undefined, ws({ "app/old.tsx": tooLong }))
    expect(r.diagnostics.some((d) => d.code === "file_too_long")).toBe(false)
  })

  it("still blocks a file already over the limit if the edit makes it longer", () => {
    const tooLong = "export default function Old() {\n" + "  const x = 1\n".repeat(300) + "}\n"
    const longer = tooLong + "  const y = 2\n"
    const r = policyGate(ws({ "app/old.tsx": longer }), ["app/old.tsx"], undefined, ws({ "app/old.tsx": tooLong }))
    expect(r.diagnostics.some((d) => d.code === "file_too_long")).toBe(true)
  })

  it("blocks a brand-new file over the limit even with no base to compare against", () => {
    const tooLong = "export default function New() {\n" + "  const x = 1\n".repeat(300) + "}\n"
    const r = policyGate(ws({ "app/new.tsx": tooLong }), ["app/new.tsx"], undefined, ws({}))
    expect(r.diagnostics.some((d) => d.code === "file_too_long")).toBe(true)
  })
})

describe("policy gate: columns the backend doesn't have", () => {
  const manifest = {
    schemaVersion: 1,
    collections: { books: { label: "Books", fields: { title: { type: "string" }, ownerName: { type: "string" } }, seed: [] } },
    screens: {},
    navigation: { tabs: [] },
  }
  const hook = (select: string) => `const TABLE = "books"\nconst SELECT = "${select}"\nexport const x = 1\n`
  const connected = (files: Record<string, string>): Workspace => ({ files, manifest, backend: { provider: "supabase", projectRef: "r", direct: true } })

  it("flags a wrong column in any file, even one this change didn't touch, once the app talks to its backend directly", () => {
    const res = policyGate(connected({ "hooks/useBooks.ts": hook("id,ownerName:owner_name"), "app/index.tsx": "export default function S() { return null }" }), ["app/index.tsx"])
    expect(res.diagnostics.filter((d) => d.code === "unknown_column").map((d) => d.file)).toEqual(["hooks/useBooks.ts"])
  })

  it("says nothing for correct columns, or for an app whose data stays on the device", () => {
    expect(policyGate(connected({ "hooks/useBooks.ts": hook("id,ownerName,title") })).diagnostics.filter((d) => d.code === "unknown_column")).toEqual([])
    expect(policyGate({ files: { "hooks/useBooks.ts": hook("id,owner_name") }, manifest }).diagnostics.filter((d) => d.code === "unknown_column")).toEqual([])
  })
})
