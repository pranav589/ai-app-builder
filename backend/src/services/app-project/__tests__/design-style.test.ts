import { describe, expect, it } from "vitest"
import { DESIGN_PRESETS } from "@app/shared/agent/design-presets"
import { designStyleSource, parseFrontMatter, styleFromDesign } from "../design-style"
import { DEFAULT_STYLE, STYLE_SOURCE } from "../kit-style"
import { typecheckGate } from "@/lib/verify/gates/typecheck"
import { policyGate } from "@/lib/verify/gates/policy"
import { baseWorkspace } from "./test-workspace"

const preset = (id: string) => DESIGN_PRESETS.find((p) => p.id === id)!.md

describe("parseFrontMatter", () => {
  it("reads nested maps and strips quotes", () => {
    expect(parseFrontMatter('---\nname: "A"\nrounded:\n  sm: 8px\n  full: 9999px\ncomponents:\n  chip:\n    rounded: "{rounded.full}"\n---\nbody')).toEqual({ name: "A", rounded: { sm: "8px", full: "9999px" }, components: { chip: { rounded: "{rounded.full}" } } })
  })
  it("is empty without front matter", () => {
    expect(parseFrontMatter("# just text")).toEqual({})
  })
})

describe("styleFromDesign", () => {
  it("keeps the kit's own look when there is no design, or one that says nothing", () => {
    expect(styleFromDesign(null)).toEqual(DEFAULT_STYLE)
    expect(designStyleSource("# no front matter")).toBe(STYLE_SOURCE)
  })

  it("takes the corners and type a preset states, held to what a phone reads well", () => {
    const s = styleFromDesign(preset("ink-and-paper"))
    // The preset's cards are rounded.2xl (32px) and its 60px display type is far larger than a phone title.
    expect(s.radius.card).toBe(32)
    expect(s.type.largeTitle.size).toBeLessThanOrEqual(40)
    expect(s.type.body.size).toBeGreaterThanOrEqual(15)
    expect(s.type.label.letterSpacing).toBeDefined()
  })

  it("gives each preset a distinct, valid style that type-checks and passes the policy gate", async () => {
    const sources = new Set(DESIGN_PRESETS.map((p) => designStyleSource(p.md)))
    expect(sources.size).toBeGreaterThan(1)
    for (const p of DESIGN_PRESETS) {
      const style = designStyleSource(p.md)
      const ws = baseWorkspace("export default function Home() {\n  return null\n}\n")
      const files = { ...ws.files, "kit/style.ts": style }
      expect((await typecheckGate({ files }, undefined, `design-style-${p.id}`)).diagnostics.filter((d) => d.severity === "error"), p.id).toEqual([])
      expect(policyGate({ files }, ["kit/style.ts"]).diagnostics.filter((d) => d.severity === "error"), p.id).toEqual([])
    }
  }, 120000)
})
