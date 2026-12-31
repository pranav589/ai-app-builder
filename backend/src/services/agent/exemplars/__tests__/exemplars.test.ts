import { describe, expect, it } from "vitest"
import { baseWorkspace, data } from "@/lib/app-project/__tests__/test-workspace"
import { settingsLayer } from "@/lib/app-project/settings-layer"
import { policyGate } from "@/lib/verify/gates/policy"
import { renderGate } from "@/lib/verify/gates/render"
import { typecheckGate } from "@/lib/verify/gates/typecheck"
import { EXEMPLARS, blankCopy, exemplarFor } from ".."

describe("exemplar screens", () => {
  for (const [name, code] of Object.entries(EXEMPLARS)) {
    it(`${name} type-checks, passes policy and mounts against the real kit`, async () => {
      const ws = baseWorkspace(code)
      Object.assign(ws.files, settingsLayer({ ...data, settings: { showDone: true, distanceUnit: "km" } }, "example"))
      expect((await typecheckGate(ws, undefined, `exemplar-${name}`)).diagnostics.filter((d) => d.severity === "error")).toEqual([])
      expect(policyGate(ws, ["app/home.tsx"]).diagnostics.filter((d) => d.severity === "error")).toEqual([])
      expect((await renderGate(ws, ["app/home.tsx"])).ok).toBe(true)
    }, 30000)
  }

  it("picks a dashboard by the focal pattern the signature names, and the welcome screen for sign-in", () => {
    expect(exemplarFor("dashboard", "ProgressRing of today's habits above a WeekStrip")).toBe(blankCopy(EXEMPLARS["dashboard-ring"]))
    expect(exemplarFor("dashboard", "TrendHero of the balance")).toBe(blankCopy(EXEMPLARS["dashboard-trend"]))
    expect(exemplarFor("dashboard", "big gradient number")).toBe(blankCopy(EXEMPLARS["dashboard-bento"]))
    expect(exemplarFor("form", "", "sign-in")).toBe(blankCopy(EXEMPLARS.onboarding))
    expect(exemplarFor("chat")).toBeUndefined()
  })

  it("blanks the example's sentences and app name, so they can't be copied into an app", () => {
    const welcome = exemplarFor("form", "", "sign-in")!
    expect(welcome).not.toContain("Second Nest")
    expect(welcome).not.toContain("Furniture with a past")
    expect(welcome).toContain('<Text variant="largeTitle">{copy}</Text>')
    expect(welcome).toContain('label="Sign in"')
  })
})
