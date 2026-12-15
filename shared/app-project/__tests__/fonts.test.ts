import { describe, expect, it } from "vitest"
import { FONT_FAMILIES, FONT_PAIRING_IDS, FONT_PAIRINGS, fontPairingName, fontsSource, previewFontCss, previewSystemFontCss } from "../fonts"
import { pruneProject } from "../prune"

describe("fontsSource", () => {
  it("requires only the chosen pairing's faces and names a family per weight", () => {
    const src = fontsSource("editorial")
    expect(src).toContain('require("@expo-google-fonts/fraunces/600SemiBold/Fraunces_600SemiBold.ttf")')
    expect(src).toContain('require("@expo-google-fonts/inter/400Regular/Inter_400Regular.ttf")')
    expect(src).not.toContain("manrope")
    expect(src).toContain('heading: { "400": "Fraunces_400Regular"')
    expect(src).toContain('body: { "400": "Inter_400Regular"')
  })

  it("requires nothing without a pairing, so the app keeps the system font", () => {
    const src = fontsSource()
    expect(src).not.toContain("require(")
    expect(src).toContain("heading: null, body: null")
  })

  it("lists each face once when heading and body share a family", () => {
    expect(fontsSource("inter").match(/Inter_400Regular: require/g)).toHaveLength(1)
  })
})

describe("previewFontCss", () => {
  it("declares a face for every family and weight, by its registered name", () => {
    const css = previewFontCss("/preview/fonts")
    expect(css).toContain('@font-face{font-family:Inter_600SemiBold;src:url(/preview/fonts/Inter_600SemiBold.ttf)')
    expect(css.match(/@font-face/g)).toHaveLength(FONT_FAMILIES.length * 4)
    expect(css).toContain("font-family:PlayfairDisplay_700Bold")
  })
})

describe("previewSystemFontCss", () => {
  it("declares one weight-keyed family per platform font, so a 600 picks a real semibold", () => {
    const css = previewSystemFontCss("/preview/fonts")
    expect(css).toContain('@font-face{font-family:"PV Inter";font-weight:600;src:url(/preview/fonts/Inter_600SemiBold.ttf)')
    expect(css).toContain('@font-face{font-family:"PV Roboto";font-weight:700;src:url(/preview/fonts/Roboto_700Bold.ttf)')
    expect(css.match(/@font-face/g)).toHaveLength(8)
  })
})

describe("fontPairingName", () => {
  it("names one family once and a split pairing as heading + body, with spaces restored", () => {
    expect(fontPairingName("jakarta")).toBe("Plus Jakarta Sans")
    expect(fontPairingName("luxe")).toBe("Playfair Display + Inter")
  })
})

describe("pruning with fonts", () => {
  it("drops the font packages of pairings the app didn't choose", () => {
    const pkg = JSON.stringify({ dependencies: Object.fromEntries(Object.values(FONT_PAIRINGS).flatMap((p) => [p.heading, p.body]).map((f) => [`@expo-google-fonts/${f.pkg}`, "^0.4.0"])) })
    const files = { "package.json": pkg, "fonts/index.ts": fontsSource("editorial") }
    const deps = Object.keys(JSON.parse(pruneProject(files)["package.json"]).dependencies)
    expect(deps.sort()).toEqual(["@expo-google-fonts/fraunces", "@expo-google-fonts/inter"])
  })

  it("offers every pairing id", () => {
    expect(FONT_PAIRING_IDS).toEqual(Object.keys(FONT_PAIRINGS))
  })
})
