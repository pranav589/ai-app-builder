import { once } from "node:events"
import { readFileSync } from "node:fs"
import type { AddressInfo } from "node:net"
import { join } from "node:path"
import { beforeAll, describe, expect, it } from "vitest"
import { WebSocketServer } from "ws"
import { DEVICES } from "@app/shared/preview/devices"
import { getBrowser, isMinor, openPhone, responsiveGate, type Phone } from "@/lib/verify/gates/responsive"
import { baseWorkspace } from "../../app-project/__tests__/test-workspace"

// These drive a real Chromium (CHROMIUM_PATH, Playwright's own, or an installed Chrome) and are skipped without one.
process.env.RESPONSIVE_GATE = "on"

const screen = (row: string) => `import { View } from "react-native"
import { Screen, Text } from "@/kit"

export default function Home() {
  return (
    <Screen>
      <Text variant="title">Plan</Text>
      ${row}
    </Screen>
  )
}
`
const row = (width: number) => `<View style={{ width: ${width}, height: 40, backgroundColor: "#ddd" }}><Text>Fixed row</Text></View>`

let available = false
beforeAll(async () => {
  const r = await responsiveGate(baseWorkspace(screen(row(100))))
  available = !r.diagnostics.some((d) => d.code === "responsive_skipped")
}, 60000)

const codes = async (code: string, base?: string) => {
  const r = await responsiveGate(baseWorkspace(code), ["app/home.tsx"], undefined, base === undefined ? undefined : baseWorkspace(base))
  return { ok: r.ok, codes: r.diagnostics.map((d) => d.code), messages: r.diagnostics.map((d) => d.message) }
}

describe("responsive gate", () => {
  it("flags a row wider than a small phone, at the smallest phone it overflows", async (ctx) => {
    if (!available) return ctx.skip()
    const r = await codes(screen(row(380)))
    expect(r.ok).toBe(false)
    expect(r.codes).toContain("responsive_overflow")
    expect(r.messages.join(" ")).toContain("360pt-wide Android phone")
  }, 60000)

  it("passes a row that fits the narrowest phone", async (ctx) => {
    if (!available) return ctx.skip()
    expect((await codes(screen(row(300)))).ok).toBe(true)
  }, 60000)

  it("lets through an overflow that was already there before the edit", async (ctx) => {
    if (!available) return ctx.skip()
    const wide = screen(row(380))
    expect((await codes(wide.replace("Plan", "Plans"), wide)).ok).toBe(true)
  }, 60000)

  it("lets a screen's backdrop run off the edge, since it is cut at the screen on purpose", async (ctx) => {
    if (!available) return ctx.skip()
    const blob = `<View style={{ position: "absolute", width: 500, height: 200, left: -60, backgroundColor: "#ddd" }} />`
    expect((await codes(screen(row(100)).replace("<Screen>", `<Screen backdrop={${blob}}>`))).ok).toBe(true)
    expect((await codes(screen(blob))).codes).toContain("responsive_overflow")
  }, 60000)

  it("doesn't measure a pager's other pages, laid out off screen and hidden, but still a small hidden box that overflows", async (ctx) => {
    if (!available) return ctx.skip()
    const pages = `<View style={{ height: 40 }}>
        <View aria-hidden style={{ position: "absolute", left: -400, width: 360 }}><View style={{ width: 360 }}><Text>Other page</Text></View></View>
        <Text>Shown page</Text>
      </View>`
    expect((await codes(screen(pages))).ok).toBe(true)
    const icon = `<View style={{ flexDirection: "row" }}><View style={{ width: 300 }} /><View aria-hidden style={{ width: 100, height: 20, backgroundColor: "#ddd" }} /></View>`
    expect((await codes(screen(icon))).codes).toContain("responsive_overflow")
  }, 60000)

  it("flags text cut off by a box with a fixed height and hidden overflow", async (ctx) => {
    if (!available) return ctx.skip()
    const r = await codes(screen(`<View style={{ height: 10, overflow: "hidden" }}><Text variant="heading">Cut off heading</Text></View>`))
    expect(r.codes).toContain("responsive_clipped")
    expect(r.messages.join(" ")).toContain("minHeight")
  }, 60000)

  it("says a box is too narrow, not too short, when text is cut off on the side", async (ctx) => {
    // Found live: a fixed-width time column cut "12:30 PM" at large text, and height advice failed four repairs.
    if (!available) return ctx.skip()
    const r = await codes(screen(`<View style={{ width: 30, overflow: "hidden", flexDirection: "row" }}><Text style={{ flexShrink: 0 }}>Wednesday</Text></View>`))
    expect(r.codes).toContain("responsive_clipped")
    expect(r.messages.join(" ")).toContain("too narrow")
  }, 60000)

  it("flags text hidden behind a card pulled up over it, but not a card placed below it", async (ctx) => {
    if (!available) return ctx.skip()
    const hidden = `<View style={{ height: 60 }}><Text variant="heading">Covered title</Text></View><View style={{ marginTop: -60, backgroundColor: "#ffffff", padding: 12 }}><Text>Card</Text></View>`
    const r = await codes(screen(hidden))
    expect(r.codes).toContain("responsive_overlap")
    expect(r.messages.join(" ")).toContain("Covered title")
    const beside = `<View style={{ height: 60 }}><Text variant="heading">Plain title</Text></View><View style={{ backgroundColor: "#ffffff", padding: 12 }}><Text>Card</Text></View>`
    expect((await codes(screen(beside))).codes).not.toContain("responsive_overlap")
  }, 60000)

  it("flags a word that breaks across two lines in a narrow box, but not words that wrap between words", async (ctx) => {
    if (!available) return ctx.skip()
    const r = await codes(screen(`<View style={{ width: 50 }}><Text>Breakfast</Text></View>`))
    expect(r.codes).toContain("responsive_broken_word")
    expect(r.messages.join(" ")).toContain("Breakfast")
    expect((await codes(screen(`<View style={{ width: 120 }}><Text>Soup and salad with bread</Text></View>`))).codes).not.toContain("responsive_broken_word")
  }, 60000)

  it("flags a row's own button hidden under the floating add button, but not whole rows under it", async (ctx) => {
    if (!available) return ctx.skip()
    const list = (trailing: string) => `import { ListScreen, ListItem, Button } from "@/kit"
const ROWS = Array.from({ length: 14 }, (_, i) => ({ id: String(i), name: "Habit " + i }))
export default function Home() {
  return <ListScreen fab={{ icon: "add", label: "Add habit", onPress: () => {} }} data={ROWS} keyExtractor={(r) => r.id} renderItem={(r) => <ListItem title={r.name}${trailing} />} />
}
`
    const r = await codes(list(` onPress={() => {}} trailing={<Button label="Done" variant="secondary" onPress={() => {}} />}`))
    expect(r.codes).toContain("responsive_under_fab")
    expect(r.messages.join(" ")).toContain("in the header as an IconButton")
    expect((await codes(list(` onPress={() => {}}`))).codes).not.toContain("responsive_under_fab")
  }, 60000)

  it("doesn't measure a full-screen map's pins, which wait unseen in its corner here, but still a button over the map under the status bar", async (ctx) => {
    // Found live: no map loads in this page, so every full-screen map failed on pins the screen can't move.
    if (!available) return ctx.skip()
    const map = (over = "") => `import { View } from "react-native"
import { Button } from "@/kit"
import { MapView } from "@/map"

export default function Home() {
  return (
    <View style={{ flex: 1 }}>
      <MapView markers={[{ id: "a", lat: 18.52, lng: 73.85, title: "Dog", icon: "paw", onPress: () => {} }]} />
      ${over}
    </View>
  )
}
`
    expect((await codes(map())).codes).toEqual([])
    const under = await codes(map(`<View style={{ position: "absolute", top: 0, left: 0 }}><Button label="Report" onPress={() => {}} /></View>`))
    expect(under.codes).toContain("responsive_under_bar")
    expect(under.messages.join(" ")).toContain("Report")
  }, 60000)

  it("finds nothing wrong with the kit's own components (the parity fixture) at any phone size", async (ctx) => {
    if (!available) return ctx.skip()
    const ws = baseWorkspace(`import ParityHome from "@/components/ParityHome"\nexport default function Home() {\n  return <ParityHome />\n}\n`)
    ws.files["components/ParityHome.tsx"] = readFileSync(join(__dirname, "../../../../eval/fixtures/parity-home.tsx.txt"), "utf8")
    const r = await responsiveGate(ws, ["app/home.tsx"])
    expect(r.diagnostics.map((d) => `${d.code}: ${d.message}`)).toEqual([])
  }, 60000)
})

describe("one page for every phone size", () => {
  // What a screen sees of the phone: the platform as its module loads, the window, the safe area and the text size.
  const probe = `import { Platform, Text, useWindowDimensions, View } from "react-native"
import { useSafeAreaInsets } from "react-native-safe-area-context"
const LOADED_ON = Platform.select({ ios: "ios", android: "android" })
export default function Home() {
  const { width, height } = useWindowDimensions()
  const insets = useSafeAreaInsets()
  return (
    <View style={{ paddingTop: insets.top }}>
      <Text>{\`probe \${LOADED_ON} \${Platform.OS} \${width}x\${height} \${insets.top}/\${insets.bottom}\`}</Text>
      <Text style={{ fontSize: 20 }}>Sized text</Text>
    </View>
  )
}
`
  const look = async (phone: Phone) => {
    await phone.reset("/home")
    await phone.page.waitForTimeout(150)
    return phone.page.evaluate(`[document.body.innerText.match(/probe [^\\n]*/)?.[0], getComputedStyle([...document.querySelectorAll("div")].find((d) => d.textContent === "Sized text")).fontSize]`)
  }

  it("shrinks a Hero with no photo and nothing on it to its back button's row, and keeps a titled one tall", async (ctx) => {
    if (!available) return ctx.skip()
    const hero = (props: string) => `import { Screen, Hero, Text } from "@/kit"

export default function Home() {
  return (
    <Screen>
      <Hero ${props} onBack={() => {}} />
      <Text>Below the hero</Text>
    </Screen>
  )
}
`
    const browser = (await getBrowser())!
    const below = async (code: string) => {
      const phone = await openPhone(browser, baseWorkspace(code), DEVICES.find((d) => d.platform === "ios")!, false)
      try {
        await phone.reset("/home")
        await phone.page.waitForTimeout(150)
        return Number(await phone.page.evaluate(`[...document.querySelectorAll("div")].find((d) => d.textContent === "Below the hero").getBoundingClientRect().top`))
      } finally {
        await phone.context.close()
      }
    }
    expect(await below(hero(""))).toBeLessThan(150)
    expect(await below(hero(`title="Morning Hatha"`))).toBeGreaterThan(220)
  }, 60000)

  it("draws each phone exactly as a fresh page opened at that size does", async (ctx) => {
    if (!available) return ctx.skip()
    const browser = (await getBrowser())!
    const ws = baseWorkspace(probe)
    const sizes = [
      { profile: DEVICES.find((d) => d.platform === "android")!, largeText: false },
      { profile: DEVICES.find((d) => d.platform === "ios")!, largeText: false },
      { profile: DEVICES.find((d) => d.platform === "ios")!, largeText: true },
    ]
    const switched = await openPhone(browser, ws, sizes[2].profile, true)
    try {
      for (const { profile, largeText } of sizes) {
        const fresh = await openPhone(browser, ws, profile, largeText)
        try {
          await switched.switchDevice(profile, largeText)
          expect(await look(switched)).toEqual(await look(fresh))
        } finally {
          await fresh.context.close()
        }
      }
    } finally {
      await switched.context.close()
    }
  }, 60000)
})

describe("isMinor", () => {
  it("lets through only a few points cut at the large text size", () => {
    expect(isMinor({ code: "clipped", amount: 5, largeText: true })).toBe(true)
    expect(isMinor({ code: "clipped", amount: 5, largeText: false })).toBe(false)
    expect(isMinor({ code: "clipped", amount: 12, largeText: true })).toBe(false)
    expect(isMinor({ code: "overflow", amount: 5, largeText: true })).toBe(false)
  })
})

describe("a phone's network", () => {
  it("never lets an app open a socket", async (ctx) => {
    if (!available) return ctx.skip()
    const server = new WebSocketServer({ port: 0 })
    await once(server, "listening")
    let reached = 0
    server.on("connection", () => reached++)
    const phone = await openPhone((await getBrowser())!, baseWorkspace(screen(row(100))), DEVICES[0], false)
    try {
      const { port } = server.address() as AddressInfo
      await phone.page.evaluate((url) => new Promise((done) => { new WebSocket(url); setTimeout(done, 500) }), `ws://localhost:${port}`)
      expect(reached).toBe(0)
    } finally {
      await phone.context.close()
      server.close()
    }
  }, 60000)
})
