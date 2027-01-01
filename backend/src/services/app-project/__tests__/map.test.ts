import { describe, expect, it } from "vitest"
import { normalizeDataModel } from "@app/shared/app-runtime/data-model"
import { fallbackThemes } from "@app/shared/app-runtime/theme"
import type { AppPlan } from "@app/shared/agent/types"
import type { Workspace } from "@app/shared/verify/types"
import { MAP_PATH } from "@/lib/app-project/map"
import { PLATFORM_KIT_FILES } from "@/lib/app-project/platform-kits"
import { platformFiles } from "@/lib/app-project/templates"
import { policyGate } from "@/lib/verify/gates/policy"
import { renderGate } from "@/lib/verify/gates/render"
import { typecheckGate } from "@/lib/verify/gates/typecheck"

const plan: AppPlan = {
  appName: "Places",
  summary: "A test app.",
  targetUsers: "Testers.",
  coreFeatures: ["Map"],
  navigation: "A single tab.",
  design: { style: "Clean", primaryColor: "#4f46e5", accentColor: "#f59e0b", backgroundColor: "#f6f7f9", surfaceColor: "#ffffff", textColor: "#111111", cornerRadius: "soft", typography: "System" },
  screens: [{ id: "home", name: "Home", purpose: "Show places", keyElements: [], navigatesTo: [], presentation: "tab" }],
}
const data = normalizeDataModel({ collections: [], settings: {}, user: { name: "Alex", email: "alex@example.com" } }, "test-hash")

function workspace(screen: string): Workspace {
  const files = platformFiles(plan, { themes: fallbackThemes(plan), activeId: "original", hash: "t", motion: "expressive" }, data)
  return { files: { ...files, ...PLATFORM_KIT_FILES, "app/home.tsx": screen } }
}

const SCREEN = `import { useState } from "react"
import { View } from "react-native"
import { Screen, Text } from "@/kit"
import { MapView, type MapPoint } from "@/map"

const SHOP: MapPoint = { lat: 18.5289, lng: 73.8744 }
const HOME: MapPoint = { lat: 18.5167, lng: 73.8563 }

export default function Home() {
  const [tapped, setTapped] = useState("nothing")
  return (
    <Screen scroll={false} padded={false}>
      <View style={{ flex: 1 }}>
        <MapView
          markers={[{ id: "shop", ...SHOP, title: "Shop", icon: "storefront", onPress: () => setTapped("shop") }, { id: "home", ...HOME, title: "Home", tone: "danger" }]}
          route={[SHOP, HOME]}
          me={HOME}
          inset={{ bottom: 80 }}
          onPress={(p) => setTapped(p.lat.toFixed(2))}
        />
      </View>
      <MapView height={180} center={HOME} zoom={15} />
      <Text>{tapped}</Text>
    </Screen>
  )
}
`

describe("the map module", () => {
  it("type-checks itself and a screen that uses it, and passes the policy gate", async () => {
    const ws = workspace(SCREEN)
    for (const [files, key] of [[[MAP_PATH], "map-module"], [["app/home.tsx"], "map-screen"]] as const)
      expect((await typecheckGate(ws, [...files], key)).diagnostics.filter((d) => d.file === files[0])).toEqual([])
    expect(policyGate(ws, ["app/home.tsx"]).diagnostics.filter((d) => d.severity === "error")).toEqual([])
  }, 60_000)

  it("mounts in the render gate, where no map can load, with pins that can be pressed", async () => {
    const r = await renderGate(workspace(SCREEN), ["app/home.tsx"])
    expect(r.diagnostics).toEqual([])
    expect(r.ok).toBe(true)
  }, 30_000)

  it("is what an app is told to use instead of a map package", () => {
    const d = policyGate(workspace(`import MapView from "react-native-maps"\nexport default function Home() { return <MapView /> }\n`), ["app/home.tsx"]).diagnostics
    expect(d.find((x) => x.severity === "error")?.message).toContain(`from "@/map"`)
  })

  it("leaves JavaScript's own Map alone in files that use it", () => {
    const exported = PLATFORM_KIT_FILES[MAP_PATH].match(/^export (?:const|function) (\w+)/gm)?.map((m) => m.split(" ")[2]) ?? []
    expect(exported).toEqual(["MapView"])
    for (const name of exported) expect(name in globalThis).toBe(false)
  })
})
