import { describe, expect, it } from "vitest"
import { applyThemeChange, completeColors, type ThemePackage } from "@app/shared/app-runtime/theme"

const colors = completeColors({ primary: "#2f5bea", background: "#f6f7f9", text: "#111318" }, "light")
const pkg: ThemePackage = {
  activeId: "daybreak",
  hash: "h",
  themes: [
    { id: "original", name: "Original", mode: "light", radius: "soft", colors },
    { id: "daybreak", name: "Daybreak", mode: "light", radius: "soft", colors },
  ],
}

describe("applyThemeChange", () => {
  it("recolors only the active theme and re-derives tokens computed from the changed color", () => {
    const next = applyThemeChange(pkg, { colors: { primary: "#0f766e" } })
    const active = next.themes.find((t) => t.id === "daybreak")!
    expect(active.colors.primary).toBe("#0f766e")
    expect(active.colors.primarySoft).not.toBe(colors.primarySoft)
    expect(active.colors.background).toBe(colors.background)
    expect(next.themes.find((t) => t.id === "original")!.colors).toEqual(colors)
    expect(next.hash).toBe("h")
  })

  it("applies the corner style to every theme and ignores invalid colors", () => {
    const next = applyThemeChange(pkg, { radius: "round", colors: { primary: "teal", border: "#zzz" } })
    expect(next.themes.every((t) => t.radius === "round")).toBe(true)
    expect(next.themes.every((t) => t.colors.primary === colors.primary)).toBe(true)
  })
})
