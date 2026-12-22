import { describe, expect, it } from "vitest"
import type { AppPlan } from "@app/shared/agent/types"
import { applyThemeChange, completeColors, normalizeThemes, type ThemePackage } from "@app/shared/app-runtime/theme"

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

describe("text on brand colors", () => {
  const base = { background: "#f6f7f9", text: "#111318" }

  it("puts white on a mid-tone coral, where near-black would only score a slightly higher ratio", () => {
    expect(completeColors({ ...base, primary: "#d95a40" }, "light").onPrimary).toBe("#ffffff")
    expect(completeColors({ ...base, primary: "#2f5bea", accent: "#d95a40" }, "light").onAccent).toBe("#ffffff")
  })

  it("puts near-black on a light fill white can't be read on", () => {
    expect(completeColors({ ...base, primary: "#f5c518" }, "light").onPrimary).toBe("#111111")
    expect(completeColors({ ...base, primary: "#f5a00b" }, "light").onPrimary).toBe("#111111")
  })

  it("puts white on a bright orange, which near-black made look wrong", () => {
    expect(completeColors({ ...base, primary: "#f97316" }, "light").onPrimary).toBe("#ffffff")
  })

  it("derives the label colors itself instead of taking the model's pick", () => {
    const plan = { design: { primaryColor: "#d95a40", accentColor: "#2f5bea", backgroundColor: "#f6f7f9", surfaceColor: "#ffffff", textColor: "#111318", cornerRadius: "soft" } } as AppPlan
    const themes = normalizeThemes([{ colors: { onPrimary: "#111111" } }, { name: "Dusk", colors: { primary: "#d95a40", background: "#1a1a1f", text: "#f3f4f6", onPrimary: "#000000" } }], plan)
    expect(themes[0].colors.onPrimary).toBe("#ffffff")
    expect(themes[1].colors.onPrimary).toBe("#ffffff")
  })
})
