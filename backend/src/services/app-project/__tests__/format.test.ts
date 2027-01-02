import ts from "typescript"
import { describe, expect, it } from "vitest"
import { isPlatformOwned } from "@app/shared/verify/ownership"
import { FORMAT_PATH, FORMAT_SOURCE } from "@/lib/app-project/format"
import { FORMAT_REFERENCE, PLATFORM_KIT_FILES, platformKitUpdates } from "@/lib/app-project/platform-kits"
import { renderGate } from "@/lib/verify/gates/render"
import { typecheckGate } from "@/lib/verify/gates/typecheck"
import { baseWorkspace } from "./test-workspace"

type Format = {
  dayKey: (d?: unknown) => string
  startOfWeek: (d?: unknown, weekStartsOn?: 0 | 1) => Date
  sameDay: (a: unknown, b: unknown) => boolean
  daysBetween: (a: unknown, b: unknown) => number
  timeAgo: (d: unknown, now?: unknown) => string
  formatDate: (d: unknown) => string
  formatTime: (d: unknown) => string
  formatMoney: (amount: number, currency: string) => string
  formatNumber: (value: number, compact?: boolean) => string
  pluralize: (n: number, singular: string, plural: string) => string
  initialsOf: (name: string) => string
}

/** The module as a generated app runs it. */
function load(): Format {
  const js = ts.transpileModule(FORMAT_SOURCE, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const module = { exports: {} as Format }
  new Function("module", "exports", js)(module, module.exports)
  return module.exports
}

const SCREEN = `import { Screen, Text } from "@/kit"
import { dayKey, formatMoney, timeAgo } from "@/format"

export default function Home() {
  return (
    <Screen>
      <Text>{dayKey()} {formatMoney(1240.5, "INR")} {timeAgo(Date.now() - 90_000)}</Text>
    </Screen>
  )
}
`

describe("the formatting module (@/format)", () => {
  const f = load()

  it("keys and compares days in the phone's time zone, reading a day key back as that same day", () => {
    expect(f.dayKey(new Date(2026, 11, 26, 23, 59))).toBe("2026-12-26")
    expect(f.dayKey("2026-12-26")).toBe("2026-12-26")
    expect(f.sameDay(new Date(2026, 11, 26, 0, 1), new Date(2026, 11, 26, 23, 0))).toBe(true)
    expect(f.daysBetween("2026-12-24", "2026-12-26")).toBe(2)
    expect(f.daysBetween(new Date(2026, 11, 26, 23, 0), new Date(2026, 11, 27, 1, 0))).toBe(1)
    expect(f.dayKey(f.startOfWeek(new Date(2026, 11, 26)))).toBe("2026-12-21")
    expect(f.dayKey(f.startOfWeek(new Date(2026, 11, 26), 0))).toBe("2026-12-20")
  })

  it("says how long ago something happened", () => {
    const now = new Date(2026, 11, 26, 12, 0)
    expect(f.timeAgo(new Date(2026, 11, 26, 11, 59, 30), now)).toBe("just now")
    expect(f.timeAgo(new Date(2026, 11, 26, 11, 55), now)).toBe("5m ago")
    expect(f.timeAgo(new Date(2026, 11, 26, 9, 0), now)).toBe("3h ago")
    expect(f.timeAgo(new Date(2026, 11, 25, 20, 0), now)).toBe("yesterday")
    expect(f.timeAgo(new Date(2026, 11, 22, 12, 0), now)).toBe("4d ago")
  })

  it("formats money, counts and initials", () => {
    expect(f.formatMoney(1240, "USD")).toMatch(/^\$1,240$/)
    expect(f.formatMoney(1240.5, "USD")).toMatch(/^\$1,240\.50$/)
    expect(f.formatNumber(1240)).toBe("1,240")
    expect(f.formatNumber(1240, true)).toBe("1.2k")
    expect(f.formatNumber(2_000_000, true)).toBe("2M")
    expect(f.pluralize(1, "habit", "habits")).toBe("1 habit")
    expect(f.pluralize(3, "glass", "glasses")).toBe("3 glasses")
    expect(f.pluralize(2, "person", "people")).toBe("2 people")
    expect(f.initialsOf("Ada  Byron")).toBe("AB")
    expect(f.initialsOf("ada")).toBe("A")
  })

  it("is in every app as a platform file, and the coder gets its signatures, not its code", () => {
    expect(PLATFORM_KIT_FILES[FORMAT_PATH]).toBe(FORMAT_SOURCE)
    expect(isPlatformOwned(FORMAT_PATH)).toBe(true)
    const { [FORMAT_PATH]: _format, ...older } = baseWorkspace(SCREEN).files
    expect(platformKitUpdates(older)[FORMAT_PATH]).toBe(FORMAT_SOURCE)
    expect(FORMAT_REFERENCE).toContain("export function formatMoney(amount: number, currency: string): string")
    expect(FORMAT_REFERENCE).not.toContain("Intl.NumberFormat")
  })

  it("type-checks and mounts in a screen", async () => {
    const ws = baseWorkspace(SCREEN)
    expect((await typecheckGate(ws, undefined, "format-screen")).diagnostics.filter((d) => d.severity === "error")).toEqual([])
    expect((await renderGate(ws, ["app/home.tsx"])).ok).toBe(true)
  }, 60000)
})

describe("a date a record doesn't have", () => {
  it("shows as nothing, not as 1 January 1970", () => {
    const f = load()
    for (const missing of [null, undefined, ""]) expect([f.formatDate(missing), f.formatTime(missing), f.timeAgo(missing)]).toEqual(["", "", ""])
  })
})
