import { beforeAll, describe, expect, it, vi } from "vitest"
import { compileManifest } from "@app/shared/manifest/compile"
import type { FlowStep, PlannedStep } from "@app/shared/agent/types"
import type { AppManifest } from "@app/shared/manifest/schema"
import type { Workspace } from "@app/shared/verify/types"
import { playableFlows, runFlows } from "@/lib/verify/flows"
import { flowControlsGate } from "@/lib/verify/gates/flow-controls"
import { getBrowser } from "@/lib/verify/gates/responsive"
import { baseWorkspace } from "../../app-project/__tests__/test-workspace"

const safeGet = vi.hoisted(() => vi.fn())
vi.mock("../../api-probe/safe-get", async (original) => ({ ...(await original<object>()), safeGet }))
const safeFeed = vi.hoisted(() => vi.fn())
vi.mock("../../api-probe/safe-feed", () => ({ safeFeed }))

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

describe("user flows in an app that reads a live feed", () => {
  const PRICE = `import { Screen, Text } from "@/kit"
import { usePrice } from "@/hooks/usePrice"
export default function Home() {
  const { data, isLoading } = usePrice()
  return <Screen><Text>{isLoading ? "Waiting" : "Price " + data}</Text></Screen>
}
`
  const hook = (url: string, subscribe = "") => `import { useLiveFeed } from "@/live-feed"
export function usePrice() {
  return useLiveFeed("${url}", { initial: 0, on: (last, m: { p?: number }) => m.p ?? last${subscribe} })
}
`
  const watch = (code: string) => runFlows({ files: { ...app().files, "app/home.tsx": PRICE, "hooks/usePrice.ts": code } }, [{ name: "f", steps: [{ open: "home" }, { see: "Price 42" }] }], { home: "/home" })

  it("hear what the real one says, by itself or when asked", async (ctx) => {
    if (!available) return ctx.skip()
    safeFeed.mockResolvedValue(['{"status":"hi"}', '{"p":42}'])
    expect(await watch(hook("wss://feed.example.com/btc"))).toEqual([{ flow: "f", ok: true }])
    expect(safeFeed).toHaveBeenLastCalledWith("wss://feed.example.com/btc", undefined)
    expect(await watch(hook("wss://feed.example.com/btc", ', subscribe: { method: "subscribe" }'))).toEqual([{ flow: "f", ok: true }])
    expect(safeFeed).toHaveBeenLastCalledWith("wss://feed.example.com/btc", '{"method":"subscribe"}')
  }, 60000)

  it("hear server-sent events", async (ctx) => {
    if (!available) return ctx.skip()
    safeGet.mockResolvedValue({ status: 200, contentType: "text/event-stream", body: 'data: {"p":42}\n\n', truncated: false })
    expect(await watch(hook("https://feed.example.com/stream"))).toEqual([{ flow: "f", ok: true }])
    expect(safeGet).toHaveBeenLastCalledWith("https://feed.example.com/stream", "text/event-stream")
  }, 60000)

  it("are left out when it says nothing", async (ctx) => {
    if (!available) return ctx.skip()
    safeFeed.mockResolvedValue([])
    expect(await watch(hook("wss://feed.example.com/btc"))).toEqual([])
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

describe("planned flows", () => {
  const LIST = `import { Alert } from "react-native"
import { Button, ListItem, Screen, Text, TextField, Toggle } from "@/kit"
import { useState } from "react"
import { useNotes } from "@/hooks/useNotes"
export default function Home() {
  const { items, add, clear, loud, setLoud } = useNotes()
  const [text, setText] = useState("")
  return (
    <Screen fab={{ icon: "trash", label: "Weg", onPress: () => Alert.alert("Sicher?", "", [{ text: "Nein", style: "cancel" }, { text: "Ja", onPress: clear }]), testID: "clear-notes" }}>
      <Text>{items.length} von 8</Text><Text>Notizen</Text>
      <TextField label="Titel" value={text} onChangeText={setText} testID="note-title" />
      <Toggle label="Laut" value={loud} onValueChange={setLoud} testID="loud" />
      <Button label="Los" onPress={() => add(text)} testID="save-note" />
      {items.map((n) => <ListItem key={n} title={n} />)}
    </Screen>
  )
}
`
  // The wording is German and the count is split over two texts: nothing a planner could have predicted.
  const HOOK = `import AsyncStorage from "@react-native-async-storage/async-storage"
import { create } from "zustand"
import { createJSONStorage, persist } from "zustand/middleware"
type S = { items: string[]; loud: boolean; add: (t: string) => void; clear: () => void; setLoud: (v: boolean) => void }
export const useNotes = create<S>()(persist((set) => ({ items: ["Brot"], loud: false, add: (t) => set((s) => ({ items: [...s.items, t] })), clear: () => set({ items: [] }), setLoud: (loud) => set({ loud }) }), { name: "app:notes", storage: createJSONStorage(() => AsyncStorage) }))
`
  const notes = (screen = LIST, hook = HOOK): Workspace => ({ files: { ...app().files, "app/home.tsx": screen, "hooks/useNotes.ts": hook } })
  const planned = async (steps: PlannedStep[], ws = notes()) => (await runFlows(ws, [{ name: "f", steps: [{ open: "home" }, ...steps] }], { home: "/home", detail: "/detail" }))![0]
  const on = "home"
  const save: PlannedStep[] = [{ enter: "Milch", field: "note-title", on }, { press: "save-note", on }, { expect: "saved", field: "note-title" }]

  it("pass on what was stored, whatever the screen's language or layout", async (ctx) => {
    if (!available) return ctx.skip()
    expect(await planned(save)).toEqual({ flow: "f", ok: true })
    expect(await planned([{ press: "loud", on }, { expect: "saved" }])).toEqual({ flow: "f", ok: true })
  }, 60000)

  it("agree to the app's own question, and may add then delete", async (ctx) => {
    if (!available) return ctx.skip()
    expect(await planned([...save, { press: "clear-notes", on }, { expect: "saved" }])).toEqual({ flow: "f", ok: true })
  }, 60000)

  it("fail when nothing is stored, when something else is, and when no screen shows it", async (ctx) => {
    if (!available) return ctx.skip()
    const forgets = LIST.replace("onPress={() => add(text)}", "onPress={() => setText(\"\")}")
    const wrong = LIST.replace("add(text)", "add(\"note\")")
    const hides = LIST.replace("{items.length} von 8", "Hallo").replace(/\{items\.map.*\n/, "")
    const [a, b, c] = await Promise.all([planned(save, notes(forgets)), planned(save, notes(wrong)), planned(save, notes(hides))])
    expect(a.problem).toContain("stored nothing")
    expect(b.problem).toContain('not "Milch"')
    expect(c.problem).toContain("nobody can see it")
  }, 60000)

  it("fail on a disabled button, and on a screen that doesn't react", async (ctx) => {
    if (!available) return ctx.skip()
    const disabled = LIST.replace('testID="save-note"', 'testID="save-note" disabled')
    const dead = LIST.replace("onPress={() => add(text)}", "onPress={() => {}}")
    const [a, b, c] = await Promise.all([planned(save, notes(disabled)), planned([{ press: "save-note", on }, { expect: "screen" }], notes(dead)), planned([{ press: "save-note", on }, { expect: "screen" }])])
    expect(a.problem).toContain("disabled or covered")
    expect(b.problem).toContain("Nothing on the screen changed")
    expect(c.ok).toBe(true)
  }, 60000)

  it("are only played on code that still has their controls", () => {
    const flows = [{ name: "f", steps: [{ open: "home" }, ...save] }, { name: "old", steps: [{ open: "home" }, { tap: "Los" }] as FlowStep[] }]
    expect(playableFlows(flows, notes().files).map((f) => f.name)).toEqual(["f"])
    expect(playableFlows(flows, notes(LIST.replace("save-note", "other")).files)).toEqual([])
  })

  it("hold a screen to its controls, also when a component of its own has them", async () => {
    const controls = [{ id: "save-note", kind: "press" as const, screen: "home" }, { id: "note-date", kind: "enter" as const, screen: "home" }]
    const split = notes('import { Form } from "@/components/home/Form"\nexport default function Home() { return <Form /> }')
    split.files["components/home/Form.tsx"] = LIST
    for (const ws of [notes(), split]) {
      const result = await flowControlsGate("app/home.tsx", controls)(ws)
      expect(result.diagnostics.map((d) => [d.code, d.message.includes('testID="note-date"')])).toEqual([["missing_control", true]])
    }
  })
})
