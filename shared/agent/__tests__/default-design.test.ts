import { describe, expect, it } from "vitest"
import { DEFAULT_DESIGN_MD, designDocBlock } from "@app/shared/agent/default-design"
import { MAX_DESIGN_DOC_BYTES, validateDesignDoc } from "@app/shared/project-rules"

describe("designDocBlock", () => {
  it("uses the built-in default when the creator uploaded nothing", () => {
    for (const none of [undefined, null, "", "  \n "]) {
      const block = designDocBlock(none)
      expect(block).toContain("default")
      expect(block).toContain(DEFAULT_DESIGN_MD.trim())
    }
  })

  it("replaces the default entirely with the creator's design.md", () => {
    const block = designDocBlock("# Brand\nPrimary is #FF3300. Use Fraunces.")
    expect(block).toContain("#FF3300")
    expect(block).toContain("only authority")
    expect(block).not.toContain(DEFAULT_DESIGN_MD.trim())
  })

  it("keeps screen structure with the platform, whatever the creator's document says about navigation", () => {
    expect(designDocBlock("# Brand\nThe bottom nav always floats.")).toContain("Screen structure is the platform's")
  })
})

describe("validateDesignDoc", () => {
  it("accepts ordinary Markdown", () => {
    expect(validateDesignDoc("# Design\n- rounded")).toBeUndefined()
  })

  it("rejects empty, binary and oversized files", () => {
    expect(validateDesignDoc("   ")).toMatch(/empty/)
    expect(validateDesignDoc("a\u0000b")).toMatch(/text or Markdown/)
    expect(validateDesignDoc("x".repeat(MAX_DESIGN_DOC_BYTES + 1))).toMatch(/under/)
  })
})
