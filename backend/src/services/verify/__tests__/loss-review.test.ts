import { describe, expect, it } from "vitest"
import { removedCode } from "../loss-review"

const app = (files: Record<string, string>) => ({ files })

describe("removedCode", () => {
  it("shows what an edit took out next to what replaced it", () => {
    const out = removedCode(app({ "app/home.tsx": "a\nmine || sent\nb" }), app({ "app/home.tsx": "a\nmine\nb" }))
    expect(out).toBe("app/home.tsx:\n  a\n- mine || sent\n+ mine\n  b")
  })

  it("is empty when code was only added, or only Tendril's own files changed", () => {
    expect(removedCode(app({ "app/home.tsx": "a" }), app({ "app/home.tsx": "a\nb", "hooks/useX.ts": "x" }))).toBe("")
    expect(removedCode(app({ "kit/index.tsx": "a\nb" }), app({ "kit/index.tsx": "a" }))).toBe("")
  })

  it("includes a file that was deleted", () => {
    expect(removedCode(app({ "components/Note.tsx": "note" }), app({}))).toContain("- note")
  })
})
