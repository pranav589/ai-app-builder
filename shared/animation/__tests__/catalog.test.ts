import { describe, expect, it } from "vitest"
import { ANIMATIONS, ANIMATION_CREDITS, animationCatalogDoc } from "../catalog"

describe("animation catalog", () => {
  it("has unique kebab-case names and unique files", () => {
    const names = ANIMATIONS.map((a) => a.name)
    expect(new Set(names).size).toBe(names.length)
    for (const n of names) expect(n).toMatch(/^[a-z]+(-[a-z]+)*$/)
    expect(new Set(ANIMATIONS.map((a) => a.file)).size).toBe(ANIMATIONS.length)
  })

  it("names its source and licence, and says when to pick each entry", () => {
    for (const a of ANIMATIONS) {
      expect(a.source).not.toBe("")
      expect(a.license).not.toBe("")
      expect(a.use.length).toBeGreaterThan(8)
      expect(a.file).toMatch(/\.json$/)
      expect(a.origin).not.toBe("")
    }
  })

  it("credits every source it uses, with its licence", () => {
    for (const a of ANIMATIONS) expect(ANIMATION_CREDITS).toContain(`${a.source} (${a.license})`)
  })

  it("lists every name once in the prompt text", () => {
    const doc = animationCatalogDoc()
    for (const a of ANIMATIONS) expect(doc).toContain(`  ${a.name}: ${a.use}`)
  })
})
