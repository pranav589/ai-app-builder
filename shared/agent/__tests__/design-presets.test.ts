import { describe, expect, it } from "vitest"
import { DESIGN_PRESETS, getDesignPreset } from "@app/shared/agent/design-presets"
import { validateDesignDoc } from "@app/shared/project-rules"

describe("design presets", () => {
  it("ships ten presets with unique ids", () => {
    expect(DESIGN_PRESETS).toHaveLength(10)
    expect(new Set(DESIGN_PRESETS.map((p) => p.id)).size).toBe(10)
  })

  it("keeps every preset within what a design doc may be", () => {
    for (const p of DESIGN_PRESETS) expect(validateDesignDoc(p.md), p.id).toBeUndefined()
  })

  it("is written for React Native, not the web", () => {
    for (const p of DESIGN_PRESETS) {
      expect(p.md, p.id).toMatch(/^---\nversion: 1\nname: /)
      expect(p.md, p.id).not.toMatch(/```html|class="|<iconify-icon|backdrop-blur|sleek/i)
      expect(p.md, p.id).toContain("```tsx")
    }
  })

  it("finds a preset by id", () => {
    expect(getDesignPreset("sunrise-coral")?.name).toBe("Sunrise Coral")
    expect(getDesignPreset("nope")).toBeUndefined()
  })
})
