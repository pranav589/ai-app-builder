import { beforeAll, describe, expect, it, vi } from "vitest"
import { compileManifest } from "@app/shared/manifest/compile"
import type { FlowStep } from "@app/shared/agent/types"
import type { AppManifest } from "@app/shared/manifest/schema"
import type { Workspace } from "@app/shared/verify/types"
import { runFlows } from "@/lib/verify/flows"
import { getBrowser } from "@/lib/verify/gates/responsive"
import { baseWorkspace } from "../../app-project/__tests__/test-workspace"

const safeGet = vi.hoisted(() => vi.fn())
vi.mock("../../api-probe/safe-get", async (original) => ({ ...(await original<object>()), safeGet }))

// A real Chromium, as in responsive.test.ts; skipped without one.
let available = false
beforeAll(async () => {
  available = !!(await getBrowser())
}, 60000)

const manifest: AppManifest = {
  schemaVersion: 1,
  app: { name: "Flows", slug: "flows" },
  screens: { home: { title: "Home", presentation: "stack" }, detail: { title: "Detail", presentation: "stack" } },
  navigation: { tabs: [], initial: "home" },
  collections: {},
  allowedPackages: [],
}
const HOME = `import { useState } from "react"
import { Button, Screen, Text } from "@/kit"
import { go } from "@/lib/nav"
export default function Home() {
  const [saved, setSaved] = useState(false)
  return (
    <Screen>
      <Text variant="title">Only on home</Text>
      <Button label="Open" onPress={() => go("detail")} />
      <Button label="Save" onPress={() => setSaved(true)} />
      {saved ? <Text>Home saved</Text> : null}
    </Screen>
  )
}
`
const DETAIL = `import { useState } from "react"
import { Button, Screen, Text } from "@/kit"
export default function Detail() {
  const [saved, setSaved] = useState(false)
  return (
    <Screen>
      <Text variant="title">The detail</Text>
      <Button label="Save" onPress={() => setSaved(true)} />
      {saved ? <Text>Detail saved</Text> : null}
    </Screen>
  )
}
`
const app = (): Workspace => ({ files: { ...baseWorkspace(HOME).files, ...compileManifest(manifest), "app/detail.tsx": DETAIL } })
const play = async (steps: FlowStep[]) => (await runFlows(app(), [{ name: "f", steps }], { home: "/home", detail: "/detail" }))![0]

describe("user flows in an app that reads a public API", () => {
  const SEARCH = `import { useState } from "react"
import { Screen, Text, TextField } from "@/kit"
import { useCity } from "@/hooks/useCity"
export default function Home() {
  const [q, setQ] = useState("")
  const country = useCity(q)
  return <Screen><TextField label="Search city" value={q} onChangeText={setQ} /><Text>{country}</Text></Screen>
}
`
  const HOOK = `import { useEffect, useState } from "react"
export function useCity(q: string) {
  const [country, setCountry] = useState("")
  useEffect(() => {
    if (q) fetch("https://geo.example.com/search?name=" + q).then((r) => r.json()).then((j) => setCountry(j.country)).catch(() => {})
  }, [q])
  return country
}
`
  const files = { ...app().files, "app/home.tsx": SEARCH, "hooks/useCity.ts": HOOK }
  const search = (see: string) => runFlows({ files }, [{ name: "f", steps: [{ open: "home" }, { type: "Paris", into: "Search city" }, { see }] }], { home: "/home" })

  it("get its real answer, and still fail when the app doesn't show it", async (ctx) => {
    if (!available) return ctx.skip()
    safeGet.mockResolvedValue({ status: 200, contentType: "application/json", body: '{"country":"France"}', truncated: false })
    expect(await search("France")).toEqual([{ flow: "f", ok: true }])
    expect(safeGet).toHaveBeenCalledWith("https://geo.example.com/search?name=Paris")
    expect(await search("Spain")).toMatchObject([{ ok: false, failedStep: 3 }])
  }, 60000)

  it("are left out, not failed, when it doesn't answer", async (ctx) => {
    if (!available) return ctx.skip()
    safeGet.mockRejectedValue(new Error("no answer"))
    expect(await search("France")).toEqual([])
  }, 60000)
})

describe("user flows look at the screen in front", () => {
  it("doesn't see a text left behind on the screen underneath", async (ctx) => {
    if (!available) return ctx.skip()
    const r = await play([{ open: "home" }, { tap: "Open" }, { see: "The detail" }, { see: "Only on home" }])
    expect(r).toMatchObject({ ok: false, failedStep: 4 })
    expect(r.screen).not.toContain("Only on home")
    expect((await play([{ open: "home" }, { tap: "Open" }, { see: "The detail" }, { notSee: "Only on home" }])).problem).toBeUndefined()
  }, 60000)

  it("taps the button in front when the screen underneath has one with the same label", async (ctx) => {
    if (!available) return ctx.skip()
    expect((await play([{ open: "home" }, { tap: "Open" }, { see: "The detail" }, { tap: "Save" }, { see: "Detail saved" }])).problem).toBeUndefined()
  }, 60000)
})

describe("typing on a screen with a tab bar", () => {
  const CHAT = `import { useState } from "react"
import { Button, Screen, Text, TextField } from "@/kit"
export default function Home() {
  const [text, setText] = useState("")
  const [sent, setSent] = useState("")
  return (
    <Screen footer={<><TextField label="Message" value={text} onChangeText={setText} /><Button label="Send" onPress={() => { setSent("Sent: " + text) }} /></>}>
      <Text>{sent}</Text>
    </Screen>
  )
}
`

  it("keeps the footer's button above the keyboard", async (ctx) => {
    if (!available) return ctx.skip()
    const tabbed: AppManifest = { ...manifest, screens: { home: { title: "Home", presentation: "tab", icon: "home-outline" }, detail: { title: "Detail", presentation: "tab", icon: "person-outline" } }, navigation: { tabs: ["home", "detail"], initial: "home" } }
    const { "app/home.tsx": _home, ...rest } = baseWorkspace(CHAT).files
    const ws: Workspace = { files: { ...rest, ...compileManifest(tabbed), "app/(tabs)/home.tsx": CHAT, "app/(tabs)/detail.tsx": DETAIL } }
    const [r] = (await runFlows(ws, [{ name: "f", steps: [{ open: "home" }, { type: "hi", into: "Message" }, { tap: "Send" }, { see: "Sent: hi" }] }], { home: "/home", detail: "/detail" }))!
    expect(r.problem).toBeUndefined()
  }, 60000)
})
