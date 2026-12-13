import { beforeEach, describe, expect, it, vi } from "vitest"
import type { AppPlan } from "@app/shared/agent/types"
import { normalizeDataModel } from "@app/shared/app-runtime/data-model"
import { fallbackThemes } from "@app/shared/app-runtime/theme"
import { platformFiles } from "@/lib/app-project/templates"
import { PLATFORM_KIT_FILES } from "@/lib/app-project/platform-kits"
import type { LiveRun } from "../registry"

const runWithTools = vi.fn()
vi.mock("../agents", () => ({
  getAgents: () => ({ fixer: {} }),
  heartbeat: () => ({ stop() {} }),
  runWithTools: (...args: unknown[]) => runWithTools(...args),
}))

const { typecheckComponents } = await import("../generation")

const plan: AppPlan = {
  appName: "Trips",
  summary: "A travel journal.",
  targetUsers: "Travellers.",
  coreFeatures: ["Trips"],
  navigation: "One stack.",
  design: { style: "Warm", primaryColor: "#b5542d", accentColor: "#2f5d50", backgroundColor: "#faf6f0", surfaceColor: "#ffffff", textColor: "#1f1a17", cornerRadius: "soft", typography: "System" },
  screens: [{ id: "trips", name: "Trips", purpose: "List trips", keyElements: [], navigatesTo: [], presentation: "stack" }],
}
const data = normalizeDataModel({ collections: [{ name: "trips", label: "Trips", fields: [{ name: "name", type: "string" }], seed: [] }], settings: {}, user: { name: "A", email: "a@example.com" } }, "h")
const platform = { ...platformFiles(plan, { themes: fallbackThemes(plan), activeId: "original", hash: "t" }, data), ...PLATFORM_KIT_FILES }

const stamp = (shadow: string) => `import { View } from "react-native"
import { createStyles } from "@/theme"

export function Stamp() {
  const s = useStyles()
  return <View style={s.stamp} />
}

const useStyles = createStyles((t) => ({ stamp: { width: 64, boxShadow: ${shadow} } }))
`
// Theme has no shadow: shadows live in useTokens(). The real Postmark crash.
const BROKEN = stamp("t.shadow.sm")
const FIXED = stamp('"0 1px 2px rgba(0,0,0,0.1)"')

const run = { emit() {} } as unknown as LiveRun
const check = (code: string) => {
  const shell = { "components/Stamp.tsx": code }
  return typecheckComponents(run, "typecheck-components-test", shell, { ...platform, ...shell })
}

describe("typecheckComponents", () => {
  beforeEach(() => runWithTools.mockReset())

  it("leaves a component that type-checks alone, without asking the model", async () => {
    const out = await check(FIXED)
    expect(out["components/Stamp.tsx"]).toBe(FIXED)
    expect(runWithTools).not.toHaveBeenCalled()
  })

  it("has a component with a type error fixed, and keeps the fix", async () => {
    runWithTools.mockResolvedValue({ toolCalls: [{ name: "write_file", args: { path: "components/Stamp.tsx", content: FIXED } }] })
    const out = await check(BROKEN)
    expect(out["components/Stamp.tsx"]).toContain('"0 1px 2px rgba(0,0,0,0.1)"')
    expect(String(runWithTools.mock.calls[0][1])).toContain("TS2339")
  })

  it("drops a component the model can't fix, so no screen is built on it", async () => {
    runWithTools.mockResolvedValue({ toolCalls: [] })
    const out = await check(BROKEN)
    expect(out["components/Stamp.tsx"]).toBeUndefined()
  })
})
