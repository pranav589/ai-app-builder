import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { compileForPreview } from "@app/shared/app-project/project"
import { LIVE_FEED_REFERENCE } from "@/lib/app-project/platform-kits"
import { typecheckGate } from "@/lib/verify/gates/typecheck"
import { LIVE_FEED_PATH, LIVE_FEED_SOURCE } from "../live-feed"
import { baseWorkspace } from "./test-workspace"

type Feed = { data: unknown; isLoading: boolean; isLive: boolean; error: Error | null }
type Options = { initial: unknown; on: (data: never, message: never) => unknown; subscribe?: string | object; pace?: number }

class FakeSocket {
  static all: FakeSocket[] = []
  onopen: (() => void) | null = null
  onmessage: ((e: { data: unknown }) => void) | null = null
  onerror: (() => void) | null = null
  onclose: (() => void) | null = null
  send = vi.fn()
  close = vi.fn()
  constructor(readonly url: string) {
    FakeSocket.all.push(this)
  }
  says(message: unknown) {
    this.onmessage?.({ data: typeof message === "string" ? message : JSON.stringify(message) })
  }
}

/** The module on a small stand-in for React: hooks by call order, effects run after a render when their dependencies changed. */
function mount(fetchImpl?: unknown, os = "android") {
  let appState = (_: string) => {}
  const cells: unknown[] = []
  let at = 0
  let effects: (() => void)[] = []
  const cleanups = new Map<number, () => void>()
  const react = {
    useState: (init: unknown) => {
      const i = at++
      if (!(i in cells)) cells[i] = init
      return [cells[i], (next: unknown) => void (cells[i] = next)]
    },
    useRef: (init: unknown) => (cells[at] ??= { current: init }, cells[at++]),
    useEffect: (run: () => void | (() => void), deps: unknown[]) => {
      const i = at++
      const before = cells[i] as unknown[] | undefined
      if (before && deps.every((d, n) => Object.is(d, before[n]))) return
      cells[i] = deps
      effects.push(() => {
        cleanups.get(i)?.()
        cleanups.delete(i)
        const stop = run()
        if (stop) cleanups.set(i, stop)
      })
    },
  }
  const modules: Record<string, unknown> = { react, "react-native": { Platform: { OS: os }, AppState: { currentState: "active", addEventListener: (_: string, fn: typeof appState) => ((appState = fn), { remove() {} }) } } }
  const exports = {} as { useLiveFeed: (url: string | null, options: Options) => Feed }
  new Function("require", "module", "exports", "__jsx", "__frag", "React", "WebSocket", "fetch", "__DEV__", compileForPreview(LIVE_FEED_PATH, LIVE_FEED_SOURCE))((name: string) => modules[name], { exports }, exports, null, null, react, FakeSocket, fetchImpl, false)
  const render = (url: string | null, options: Options): Feed => {
    at = 0
    effects = []
    const out = exports.useLiveFeed(url, options)
    for (const run of effects) run()
    return out
  }
  return { render, state: (s: string) => appState(s), unmount: () => cleanups.forEach((stop) => stop()) }
}

const URL = "wss://feed.example.com/btc"
const price: Options = { initial: null, on: ((last: number | null, m: { p?: number }) => m.p ?? last) as Options["on"] }

describe("useLiveFeed", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(Math, "random").mockReturnValue(0.5)
    FakeSocket.all = []
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it("shows the newest of many messages, and doesn't count one that says nothing", () => {
    const { render } = mount()
    expect(render(URL, price)).toEqual({ data: null, isLoading: true, isLive: false, error: null })
    const [socket] = FakeSocket.all
    socket.onopen?.()
    socket.says({ status: "hello" })
    vi.advanceTimersByTime(300)
    expect(render(URL, price)).toMatchObject({ isLoading: true, isLive: true })
    for (const p of [1, 2, 3]) socket.says({ p })
    expect(render(URL, price).data).toBeNull()
    vi.advanceTimersByTime(300)
    expect(render(URL, price)).toEqual({ data: 3, isLoading: false, isLive: true, error: null })
    expect(FakeSocket.all).toHaveLength(1)
  })

  it("takes one message in each pace, and an unwanted one doesn't use it up", () => {
    const { render } = mount()
    const options: Options = { initial: [], on: ((list: number[], m: { p?: number }) => (m.p ? [m.p, ...list] : list)) as Options["on"], pace: 1500 }
    render(URL, options)
    const [socket] = FakeSocket.all
    for (const m of [{}, { p: 1 }, { p: 2 }, { p: 3 }]) socket.says(m)
    vi.advanceTimersByTime(1600)
    socket.says({})
    socket.says({ p: 4 })
    socket.says({ p: 5 })
    vi.advanceTimersByTime(300)
    expect(render(URL, options).data).toEqual([4, 1])
  })

  it("subscribes each time it opens, and passes text that isn't JSON on as it is", () => {
    const { render } = mount()
    const options: Options = { initial: "", on: ((_: string, m: string) => m) as Options["on"], subscribe: { method: "subscribe" } }
    render(URL, options)
    FakeSocket.all[0].onopen?.()
    expect(FakeSocket.all[0].send).toHaveBeenCalledWith('{"method":"subscribe"}')
    FakeSocket.all[0].says("plain text")
    vi.advanceTimersByTime(300)
    expect(render(URL, options).data).toBe("plain text")
    expect(FakeSocket.all).toHaveLength(1)
  })

  it("connects again after a loss, later each time, and keeps the last value without calling it live", () => {
    const { render } = mount()
    render(URL, price)
    FakeSocket.all[0].onopen?.()
    FakeSocket.all[0].says({ p: 1 })
    const lose = () => {
      // A browser reports one loss as both events.
      FakeSocket.all.at(-1)!.onerror?.()
      FakeSocket.all.at(-1)!.onclose?.()
    }
    lose()
    vi.advanceTimersByTime(300)
    expect(render(URL, price)).toEqual({ data: 1, isLoading: false, isLive: false, error: null })
    vi.advanceTimersByTime(700)
    expect(FakeSocket.all).toHaveLength(2)
    lose()
    vi.advanceTimersByTime(1900)
    expect(FakeSocket.all).toHaveLength(2)
    vi.advanceTimersByTime(100)
    expect(FakeSocket.all).toHaveLength(3)
  })

  it("says so when nothing can be read at all, and recovers", () => {
    const { render } = mount()
    render(URL, price)
    FakeSocket.all[0].onclose?.()
    vi.advanceTimersByTime(300)
    expect(render(URL, price)).toMatchObject({ isLoading: false, error: expect.objectContaining({ message: expect.stringContaining("Trying again") }) })
    vi.advanceTimersByTime(1000)
    FakeSocket.all[1].says({ p: 5 })
    vi.advanceTimersByTime(300)
    expect(render(URL, price)).toMatchObject({ data: 5, error: null })
  })

  it("takes a connection that went silent for lost, and soon leaves a slow feed alone", () => {
    const { render } = mount()
    render(URL, price)
    const latest = () => FakeSocket.all.at(-1)!
    latest().onopen?.()
    latest().says({ p: 1 })
    // A phone without a network: open, and nothing more is ever said.
    vi.advanceTimersByTime(15_500)
    expect(FakeSocket.all[0].close).toHaveBeenCalled()
    expect(render(URL, price)).toMatchObject({ data: 1, isLive: false, error: null })
    vi.advanceTimersByTime(1000)
    expect(FakeSocket.all).toHaveLength(2)

    // Something each 25 seconds is slow, not silent.
    latest().onopen?.()
    for (let i = 0; i < 6; i++) {
      vi.advanceTimersByTime(25_000)
      latest().says({ p: i })
    }
    expect(FakeSocket.all).toHaveLength(2)

    // Once it is steady, a loss is noticed quickly again.
    for (let i = 0; i < 30; i++) latest().says({ p: i })
    vi.advanceTimersByTime(21_500)
    expect(FakeSocket.all).toHaveLength(3)
  })

  it("keeps loading, and claims nothing is wrong, while an open feed has said nothing", () => {
    const { render } = mount()
    render(URL, price)
    FakeSocket.all[0].onopen?.()
    vi.advanceTimersByTime(15_500)
    expect(render(URL, price)).toMatchObject({ isLoading: true, error: null })
  })

  it("isn't connected in the background, after leaving, or without an address", () => {
    const { render, state, unmount } = mount()
    render(null, price)
    expect(render(null, price)).toMatchObject({ isLoading: false })
    expect(FakeSocket.all).toHaveLength(0)
    render(URL, price)
    state("background")
    expect(FakeSocket.all[0].close).toHaveBeenCalled()
    vi.advanceTimersByTime(60_000)
    expect(FakeSocket.all).toHaveLength(1)
    state("active")
    expect(FakeSocket.all).toHaveLength(2)
    unmount()
    expect(FakeSocket.all[1].close).toHaveBeenCalled()
    vi.advanceTimersByTime(60_000)
    expect(FakeSocket.all).toHaveLength(2)
  })

  it("starts empty when the address changes, and survives a message it can't read", () => {
    const { render } = mount()
    const strict: Options = { initial: null, on: ((_: unknown, m: { a: { b: number } }) => m.a.b) as Options["on"] }
    render(URL, strict)
    FakeSocket.all[0].says({ odd: true })
    FakeSocket.all[0].says({ a: { b: 7 } })
    vi.advanceTimersByTime(300)
    expect(render(URL, strict).data).toBe(7)
    expect(render("wss://feed.example.com/eth", strict)).toMatchObject({ data: null, isLoading: true })
    expect(FakeSocket.all[0].close).toHaveBeenCalled()
  })

  it("reads server-sent events, also when one is split anywhere", async () => {
    vi.useRealTimers()
    const bytes = new TextEncoder().encode(':ok\r\n\r\nevent: message\r\ndata: {"p":\r\ndata: 1}\r\n\r\ndata: {"p":2,"n":"é🌍"}\n\ndata: {"p":3')
    const pieces = Array.from(bytes, (b) => new Uint8Array([b]))
    const fetched = vi.fn(async () => ({ ok: true, body: { getReader: () => ({ read: () => (pieces.length ? Promise.resolve({ done: false, value: pieces.shift() }) : new Promise(() => {})) }) } }))
    const { render, unmount } = mount(fetched)
    const options: Options = { initial: [], on: ((list: unknown[], m: unknown) => [...list, m]) as Options["on"] }
    render("https://feed.example.com/stream", options)
    await vi.waitFor(() => expect(render("https://feed.example.com/stream", options).data).toEqual([{ p: 1 }, { p: 2, n: "é🌍" }]), 3000)
    unmount()
    expect(fetched).toHaveBeenCalledWith("https://feed.example.com/stream", expect.objectContaining({ headers: { Accept: "text/event-stream", Connection: "close" } }))
    const inBrowser = vi.fn((_url: string, _init: object) => new Promise(() => {}))
    mount(inBrowser, "web").render("https://feed.example.com/stream", options)
    // One more header there would make the browser ask permission first, which few feeds answer.
    expect(inBrowser).toHaveBeenCalledWith("https://feed.example.com/stream", expect.objectContaining({ headers: { Accept: "text/event-stream" } }))
  })
})

describe("the module in an app", () => {
  it("type-checks with a hook that uses it, in React Native's types", async () => {
    const ws = baseWorkspace(`import { Text } from "@/kit"\nimport { usePrice } from "@/hooks/usePrice"\nexport default function Home() {\n  const { data, isLoading, error } = usePrice("btcusdt")\n  return <Text>{isLoading ? "…" : error ? error.message : data?.value.toFixed(2)}</Text>\n}\n`)
    const hook = `import { useLiveFeed } from "@/live-feed"
type Price = { value: number }
type Ticker = { s?: string; c?: string }
export function usePrice(pair: string) {
  return useLiveFeed(\`wss://data-stream.binance.vision/ws/\${pair}@miniTicker\`, { initial: null as Price | null, on: (last, m: Ticker) => (m.c ? { value: Number(m.c) } : last) })
}
`
    const { diagnostics } = await typecheckGate({ files: { ...ws.files, "hooks/usePrice.ts": hook } }, undefined, "live-feed-test")
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([])
    expect(LIVE_FEED_REFERENCE).toContain("useLiveFeed<Data, Message>")
  }, 60_000)
})
