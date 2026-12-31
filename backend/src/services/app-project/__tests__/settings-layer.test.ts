import { describe, expect, it } from "vitest"
import { normalizeDataModel } from "@app/shared/app-runtime/data-model"
import { pickTargets } from "@/lib/agent/backend-conversion"
import { describeExistingDataLayer } from "@/lib/app-project/data-layer"
import { SETTINGS_HOOK, alertSettings, describeSettings, settingsLayer, settingsUpdate } from "@/lib/app-project/settings-layer"
import { renderGate } from "@/lib/verify/gates/render"
import { typecheckGate } from "@/lib/verify/gates/typecheck"
import { baseWorkspace } from "./test-workspace"

const model = (settings: Record<string, unknown>, collections: unknown[] = []) => normalizeDataModel({ collections, settings, user: { name: "Sam", email: "s@x.y" } }, "h")
const units = model({ distanceUnit: "km", alertsOn: false, threshold: 5 })

const SCREEN = `import { Chip, Screen, Text, Toggle } from "@/kit"
import { useSettings } from "@/hooks/useSettings"

export default function Home() {
  const { settings, set } = useSettings()
  return (
    <Screen>
      <Text>{settings.distanceUnit === "km" ? "53 km" : "33 miles"}</Text>
      <Chip label="miles" selected={settings.distanceUnit === "miles"} onPress={() => set({ distanceUnit: "miles", threshold: 6 })} />
      <Toggle label="Alerts" value={settings.alertsOn} onValueChange={(alertsOn) => set({ alertsOn })} />
    </Screen>
  )
}
`

describe("settings hook", () => {
  it("type-checks and mounts in a screen that reads and saves settings", async () => {
    const ws = baseWorkspace(SCREEN)
    Object.assign(ws.files, settingsLayer(units, "p1"))
    expect((await typecheckGate(ws, undefined, "settings-hook")).diagnostics.filter((d) => d.severity === "error")).toEqual([])
    expect((await renderGate(ws, ["app/home.tsx"])).ok).toBe(true)
  }, 30000)

  it("starts an alert switch off even when the plan has it on, since turning it on is what asks for permission", () => {
    const code = settingsLayer(model({ rainAlert: true, showDone: true, alertThreshold: 5 }), "p1")[SETTINGS_HOOK]
    expect(code).toContain('"rainAlert": false')
    expect(code).toContain('"showDone": true')
    expect(alertSettings({ [SETTINGS_HOOK]: code })).toEqual(["rainAlert"])
  })

  it("is left out without settings, and when a collection named settings owns the file", () => {
    expect(settingsLayer(model({}), "p1")).toEqual({})
    expect(settingsLayer(model({ on: true }, [{ name: "settings", label: "Settings", fields: [{ name: "v", type: "string" }], seed: [] }]), "p1")).toEqual({})
  })

  it("is added with an app's first settings, takes new ones while untouched, and is never written over an app's own", () => {
    expect(settingsUpdate({}, undefined, units, "p1")).toEqual(settingsLayer(units, "p1"))
    const more = model({ ...units.settings, sound: true })
    expect(settingsUpdate(settingsLayer(units, "p1"), units, more, "p1")[SETTINGS_HOOK]).toContain('"sound": true')
    expect(settingsUpdate({ [SETTINGS_HOOK]: "// the app's own" }, units, more, "p1")).toEqual({})
    // Built before this hook existed: it keeps its settings some other way.
    expect(settingsUpdate({}, units, more, "p1")).toEqual({})
  })

  it("lists the hooks the AI wrote itself beside it, each once, so an edit elsewhere can find them", () => {
    const own = '/** Aurora forecast for the next days.\n * From NOAA. */\nexport function useKpForecast() {\n  const [data] = useState([]);\n  return { data, isLoading, error };\n}\n'
    const said = describeExistingDataLayer({ ...settingsLayer(units, "p1"), "hooks/useKpForecast.ts": own }, units)
    expect(said).toContain('- import { useKpForecast } from "@/hooks/useKpForecast" -> { data, isLoading, error }: Aurora forecast for the next days. From NOAA.')
    expect(said.match(/@\/hooks\/useSettings/g)).toHaveLength(1)
  })

  it("is listed with the settings its code has, and connecting a backend leaves it alone", () => {
    const files = settingsLayer(units, "p1")
    expect(describeExistingDataLayer(files, units)).toContain('"distanceUnit": "km", "alertsOn": false, "threshold": 5')
    expect(describeSettings({ [SETTINGS_HOOK]: "export const useSettings = () => ({})" })).toBe("")
    expect(pickTargets(files, null)).toEqual([])
  })
})
