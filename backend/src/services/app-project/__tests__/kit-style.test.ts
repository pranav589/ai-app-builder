import { describe, expect, it } from "vitest"
import { changesEveryScreen, isAppOwned, isPlatformOwned } from "@app/shared/verify/ownership"
import { STYLE_PATH, STYLE_SOURCE } from "@/lib/app-project/kit-style"
import { platformKitUpdates } from "@/lib/app-project/platform-kits"
import { renderGate } from "@/lib/verify/gates/render"
import { screensToCheck } from "@/lib/verify/gates/render-host"
import { typecheckGate } from "@/lib/verify/gates/typecheck"
import { runChange, type ModelAdapter } from "@/lib/verify/run"
import type { ToolCallLog } from "@/lib/verify/tools"
import { baseWorkspace } from "./test-workspace"

const SCREEN = `import { Button, Card, Chip, Screen, SearchField, Text, TextField } from "@/kit"

export default function Home() {
  return (
    <Screen>
      <Text variant="title">Today</Text>
      <Card><Text>Hello</Text></Card>
      <Button label="Save" onPress={() => {}} />
      <Chip label="All" />
      <SearchField value="" onChangeText={() => {}} />
      <TextField label="Name" value="" onChangeText={() => {}} />
    </Screen>
  )
}
`

const PILL = STYLE_SOURCE.replace('button: "lg"', 'button: "pill"').replace("button: 52", "button: 56").replace('title: { size: 28, lineHeight: 34,', 'title: { size: 32, lineHeight: 38,')
const model = (calls: ToolCallLog): ModelAdapter => async () => ({ text: "", toolCalls: calls, modelMs: 1 })
const errors = async (files: Record<string, string>, key: string) => (await typecheckGate({ files }, undefined, key)).diagnostics.filter((d) => d.severity === "error")

describe("the app's own style (kit/style.ts)", () => {
  it("is written into every app, and is the one kit file the app owns", () => {
    expect(baseWorkspace(SCREEN).files[STYLE_PATH]).toBe(STYLE_SOURCE)
    expect(isAppOwned(STYLE_PATH)).toBe(true)
    expect(isPlatformOwned(STYLE_PATH)).toBe(false)
    expect(isPlatformOwned("kit/index.tsx") && !isAppOwned("kit/index.tsx")).toBe(true)
    expect(isAppOwned("kit/base.tsx") || isAppOwned("kit/custom/Button.tsx")).toBe(false)
  })

  it("is added to an older app that lacks it, and never overwritten once the app has edited it", () => {
    const { [STYLE_PATH]: _own, ...older } = baseWorkspace(SCREEN).files
    expect(platformKitUpdates(older)[STYLE_PATH]).toBe(STYLE_SOURCE)
    expect(platformKitUpdates({ ...older, [STYLE_PATH]: PILL })[STYLE_PATH]).toBeUndefined()
  })

  it("makes a change to it re-check every screen, not just the ones that import it", () => {
    const ws = baseWorkspace(SCREEN)
    expect(screensToCheck(ws, ["theme/index.tsx"])).toEqual([])
    expect(screensToCheck(ws, [STYLE_PATH])).toEqual(["app/home.tsx"])
    expect(changesEveryScreen(STYLE_PATH) && !changesEveryScreen("kit/index.tsx")).toBe(true)
  })

  it("type-checks and mounts with the defaults and with a restyled copy, and rejects a value it does not allow", async () => {
    const ws = baseWorkspace(SCREEN)
    expect(await errors(ws.files, "kit-style-default")).toEqual([])
    const restyled = { ...ws, files: { ...ws.files, [STYLE_PATH]: PILL } }
    expect(await errors(restyled.files, "kit-style-pill")).toEqual([])
    expect((await renderGate(restyled, ["app/home.tsx"])).ok).toBe(true)
    expect((await errors({ ...ws.files, [STYLE_PATH]: STYLE_SOURCE.replace('button: "lg"', 'button: "huge"') }, "kit-style-bad")).length).toBeGreaterThan(0)
  }, 60000)

  it("can be rewritten by an edit, which the gates accept like any app file", async () => {
    const result = await runChange(baseWorkspace(SCREEN), "Make the buttons pill-shaped and the titles bigger", model([{ name: "write_file", args: { path: STYLE_PATH, content: PILL } }]))
    expect(result.state === "committed" ? "" : result.attempts[0].diagnostics).toBe("")
    if (result.state === "committed") expect(result.ws.files[STYLE_PATH]).toBe(PILL)
  }, 60000)
})
