import { describe, expect, it } from "vitest"
import { normalizeDataModel } from "@app/shared/app-runtime/data-model"
import { fallbackThemes } from "@app/shared/app-runtime/theme"
import { compileForPreview } from "@app/shared/app-project/project"
import { ANIMATIONS } from "@app/shared/animation/catalog"
import { platformFiles } from "@/lib/app-project/templates"
import { ANIMATION_PATH, ANIMATION_SOURCE } from "@/lib/app-project/animation"
import { ANIMATION_EXPORTS, ANIMATION_PROPS_REFERENCE, PLATFORM_KIT_FILES, platformKitUpdates } from "@/lib/app-project/platform-kits"
import { policyGate } from "@/lib/verify/gates/policy"
import { typecheckGate } from "@/lib/verify/gates/typecheck"
import { renderGate } from "@/lib/verify/gates/render"
import type { AppPlan } from "@app/shared/agent/types"
import type { Workspace } from "@app/shared/verify/types"

const plan: AppPlan = {
  appName: "Weather App",
  summary: "A test app.",
  targetUsers: "Testers.",
  coreFeatures: ["Weather"],
  navigation: "A single tab.",
  design: { style: "Clean", primaryColor: "#4f46e5", accentColor: "#f59e0b", backgroundColor: "#f6f7f9", surfaceColor: "#ffffff", textColor: "#111111", cornerRadius: "soft", typography: "System" },
  screens: [{ id: "home", name: "Home", purpose: "Show the weather", keyElements: [], navigatesTo: [], presentation: "tab" }],
}

const data = normalizeDataModel({ collections: [], settings: {}, user: { name: "Alex", email: "alex@example.com" } }, "test-hash")

function workspace(screenCode?: string): Workspace {
  const files = platformFiles(plan, { themes: fallbackThemes(plan), activeId: "original", hash: "t", motion: "expressive" }, data)
  return { files: { ...files, ...PLATFORM_KIT_FILES, ...(screenCode ? { "app/home.tsx": screenCode } : {}) } }
}

const SCREEN = (name: string) => `import { Text } from "react-native"
import { Screen } from "@/kit"
import { Animation, AnimationCredits, weatherAnimation } from "@/animation"

export default function Home() {
  const sky = weatherAnimation("Light rain", { night: true })
  return (
    <Screen>
      <Animation name="${name}" size={200} />
      <Animation name={sky} loop={false} />
      <Text>Rainy</Text>
      <AnimationCredits />
    </Screen>
  )
}
`

/** The module's own code, run with every import stubbed: it only declares things at load. */
function loadModule() {
  const exports: Record<string, unknown> = {}
  new Function("require", "module", "exports", "__jsx", "__frag", "React", compileForPreview(ANIMATION_PATH, ANIMATION_SOURCE))(() => ({}), { exports }, exports, () => null, null, {})
  return exports as { weatherAnimation: (c: string | number, o?: { night?: boolean }) => string }
}

describe("animation module", () => {
  it("is a platform kit file that exports the component, the helper and the props", () => {
    expect(PLATFORM_KIT_FILES[ANIMATION_PATH]).toBe(ANIMATION_SOURCE)
    for (const name of ["Animation", "AnimationCredits", "weatherAnimation", "AnimationName", "AnimationProps"]) expect(ANIMATION_EXPORTS).toContain(name)
    expect(ANIMATION_PROPS_REFERENCE).toContain("export type AnimationProps")
    expect(ANIMATION_PROPS_REFERENCE).not.toContain("#region")
  })

  it("serializes every catalog entry", () => {
    for (const a of ANIMATIONS) expect(ANIMATION_SOURCE).toContain(`${JSON.stringify(a.name)}: { file: ${JSON.stringify(a.file)}`)
  })

  it("type-checks against the real lottie-react-native types", async () => {
    const r = await typecheckGate(workspace(), undefined, "animation-test-standalone")
    expect(r.diagnostics.filter((d) => d.severity === "error")).toEqual([])
  })

  it("type-checks a screen using it and passes policy", async () => {
    const ws = workspace(SCREEN("rain"))
    expect((await typecheckGate(ws, undefined, "animation-test-screen")).diagnostics.filter((d) => d.severity === "error")).toEqual([])
    expect(policyGate(ws, ["app/home.tsx"]).ok).toBe(true)
  })

  it("rejects an animation name the catalog doesn't have", async () => {
    const r = await typecheckGate(workspace(SCREEN("dumbbell")), undefined, "animation-test-bad-name")
    expect(r.diagnostics.some((d) => d.severity === "error" && d.file === "app/home.tsx")).toBe(true)
  })

  it("mounts in the render gate", async () => {
    const r = await renderGate(workspace(SCREEN("rain")), ["app/home.tsx"])
    expect(r.diagnostics).toEqual([])
    expect(r.ok).toBe(true)
  }, 20000)

  it("is added to a project that doesn't have it", () => {
    const { [ANIMATION_PATH]: _a, ...old } = workspace().files
    expect(Object.keys(platformKitUpdates(old))).toEqual([ANIMATION_PATH])
  })
})

describe("weatherAnimation", () => {
  const { weatherAnimation } = loadModule()
  const names = new Set<string>(ANIMATIONS.map((a) => a.name))

  it.each([
    ["Sunny", "sunny"],
    ["Clear sky", "sunny"],
    ["Partly cloudy", "partly-cloudy"],
    ["Mostly cloudy", "cloudy"],
    ["Overcast", "overcast"],
    ["Light drizzle", "drizzle"],
    ["Heavy rain", "rain"],
    ["Rain showers", "rain-showers"],
    ["Thunderstorms", "thunderstorm"],
    ["Freezing rain", "sleet"],
    ["Snow flurries", "snow"],
    ["Dense fog", "fog"],
    ["Breezy", "wind"],
    ["something unknown", "cloudy"],
  ])("maps the text %s to %s", (text, expected) => expect(weatherAnimation(text)).toBe(expected))

  it.each([
    [0, "sunny"],
    [2, "partly-cloudy"],
    [3, "overcast"],
    [45, "fog"],
    [53, "drizzle"],
    [63, "rain"],
    [66, "sleet"],
    [75, "snow"],
    [81, "rain-showers"],
    [95, "thunderstorm"],
    [99, "thunderstorm"],
  ])("maps the WMO code %i to %s", (code, expected) => expect(weatherAnimation(code)).toBe(expected))

  it("gives the night version where there is one", () => {
    expect(weatherAnimation("Clear", { night: true })).toBe("clear-night")
    expect(weatherAnimation("Partly cloudy", { night: true })).toBe("partly-cloudy-night")
    expect(weatherAnimation("Rain showers", { night: true })).toBe("rain-showers-night")
    expect(weatherAnimation("Snow", { night: true })).toBe("snow")
  })

  it("only ever returns a catalog name", () => {
    for (let code = 0; code <= 99; code++) expect(names.has(weatherAnimation(code))).toBe(true)
    for (const text of ["", "Blizzard", "hail", "tornado", "smoke", "mist"]) expect(names.has(weatherAnimation(text, { night: true }))).toBe(true)
  })
})
