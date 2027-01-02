import { transformSync } from "esbuild"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NO_BACKEND_FEATURES } from "@app/shared/app-backend/providers"
import { compileManifest, dataFromManifest } from "@app/shared/manifest/compile"
import { roomsDoc, ROOMS_PATH } from "@app/shared/manifest/rooms"
import { validateManifest, type AppManifest } from "@app/shared/manifest/schema"
import { typeErrors } from "./type-check"

type Rule = NonNullable<AppManifest["collections"][string]["room"]>
const RULE: Rule = { presence: true, typing: true, events: { move: { x: "number", note: "text" }, ready: {} } }
const app = (room: Rule | undefined = RULE, access: "shared" | "private" = "shared"): AppManifest => ({
  schemaVersion: 2,
  app: { name: "Game", slug: "game" },
  screens: { home: { title: "Home", presentation: "stack" } },
  navigation: { tabs: [], initial: "home" },
  collections: { games: { label: "Games", fields: { name: { type: "string" } }, seed: [], access, ...(room ? { room } : {}) } },
  allowedPackages: [],
})
const connected = { queryClientModule: "@/lib/client", features: { ...NO_BACKEND_FEATURES, rooms: true } }

describe("compiling rooms", () => {
  it("writes lib/rooms.ts only for an app with a room, and connects only on a backend that has them", () => {
    expect(compileManifest(app(RULE), connected)[ROOMS_PATH]).toContain('import { joinRoom } from "@/lib/backend-calls"')
    expect(compileManifest(app(RULE))[ROOMS_PATH]).not.toContain("backend-calls")
    const none = app()
    delete none.collections.games.room
    expect(compileManifest(none, connected)[ROOMS_PATH]).toBeUndefined()
    expect(roomsDoc(none.collections)).toBe("")
  })

  it("keeps the room in the data model, and explains one nobody else can enter", () => {
    expect(dataFromManifest(undefined, app()).collections[0].room).toEqual(RULE)
    expect(validateManifest(app()).manifest).toBeDefined()
    expect(validateManifest(app(RULE, "private")).diagnostics).toEqual([expect.objectContaining({ code: "room_rule" })])
  })

  it("tells the coder about what the app's room has and nothing else", () => {
    expect(roomsDoc(app().collections)).toContain('"move" { x: number, note: string }')
    const typing = roomsDoc(app({ typing: true }).collections)
    expect(typing).toContain("useTyping(")
    expect(typing).not.toContain("send(event")
    expect(typing).not.toContain("watchPositionAsync")
    // An example is copied as it is, so it has to be this app's own.
    expect(roomsDoc(app().collections)).toContain('useRoom("games", recordId, { move: (data, from) =>')
  })
})

describe("lib/rooms.ts types", () => {
  const stubs = `
declare module "react-native" { export const AppState: { currentState: string; addEventListener(type: "change", fn: (state: string) => void): { remove(): void } } }
declare module "@/hooks/useAuth" { export function useAuth(): { user: { id: string; name: string; email: string } | null; isLoading: boolean } }
type P = { id: string; name: string }
declare module "@/lib/backend-calls" { export function joinRoom(collection: string, id: string, me: P, room: { presence: boolean; onPeople: (list: P[]) => void; onEvent: (event: string, data: unknown, from: P) => void }): { send(event: string, data: unknown): void; leave(): void } }`
  const source = (opts: object, rule = RULE) => compileManifest(app(rule), opts)[ROOMS_PATH]
  const usage = `import { useRoom, useTyping } from "./lib/rooms"
const { people, send } = useRoom("games", "g1", { move: (data, from) => { const n: number = data.x; const t: string = data.note + from.name; void [n, t] } })
send("move", { x: 1, note: "a" }); send("ready", {}); people[0]?.name
const { typing, onType } = useTyping("games", undefined); onType("a"); typing.map((p) => p.name)
`
  it("checks with and without accounts and a backend, and with each part alone", () => {
    expect(typeErrors({ name: "rooms", source: source({ ...connected, files: { "hooks/useAuth.ts": "" } }) }, usage, stubs)).toEqual([])
    expect(typeErrors({ name: "rooms", source: source({}) }, usage, stubs)).toEqual([])
    expect(typeErrors({ name: "rooms", source: source(connected, { typing: true }) }, `import { useTyping } from "./lib/rooms"\nuseTyping("games", null)\n`, stubs)).toEqual([])
    expect(typeErrors({ name: "rooms", source: source(connected, { presence: true }) }, `import { useRoom } from "./lib/rooms"\nuseRoom("games", "a").people\n`, stubs)).toEqual([])
  }, 30_000)

  it("refuses an unknown event, a wrong value and an unknown room", () => {
    const wrong = (line: string) => typeErrors({ name: "rooms", source: source(connected) }, `import { useRoom } from "./lib/rooms"\n${line}\n`, stubs).length
    expect(wrong(`useRoom("games", "a").send("jump", {})`)).toBeGreaterThan(0)
    expect(wrong(`useRoom("games", "a").send("move", { x: "1", note: "" })`)).toBeGreaterThan(0)
    expect(wrong(`useRoom("teams", "a")`)).toBeGreaterThan(0)
    expect(wrong(`useRoom("games", "a", { jump: () => {} })`)).toBeGreaterThan(0)
    expect(wrong(`useRoom("games", "a", { jump: (data: unknown) => { void data } })`)).toBeGreaterThan(0)
  }, 30_000)
})

describe("lib/rooms.ts", () => {
  type Person = { id: string; name: string }
  type Joined = { collection: string; id: string; me: Person; onPeople: (list: Person[]) => void; onEvent: (event: string, data: unknown, from: Person) => void; send: ReturnType<typeof vi.fn>; leave: ReturnType<typeof vi.fn> }
  type Hooks = { useRoom: (c: string, id: string, on?: object) => { people: Person[]; send: (e: string, d: object) => void }; useTyping: (c: string, id: string) => { typing: Person[]; onType: (t: string) => void } }
  const ANA = { id: "ana", name: "Ana" }
  const BEN = { id: "ben", name: "Ben" }
  let joins: Joined[]
  let appState: ((state: string) => void)[]

  // A small stand-in for React: hooks by call order, effects run after the render when their dependencies changed.
  function mount<T>(render: (hooks: Hooks) => T) {
    const cells: unknown[] = []
    let at = 0
    let effects: (() => void)[] = []
    const cleanups = new Map<number, () => void>()
    const react = {
      useState: (init: unknown) => {
        const i = at++
        if (!(i in cells)) cells[i] = init
        return [cells[i], (next: unknown) => void (cells[i] = typeof next === "function" ? next(cells[i]) : next)]
      },
      useCallback: (fn: unknown, deps: unknown[]) => {
        const i = at++
        const before = cells[i] as { fn: unknown; deps: unknown[] } | undefined
        if (!before || !deps.every((d, n) => d === before.deps[n])) cells[i] = { fn, deps }
        return (cells[i] as { fn: unknown }).fn
      },
      useRef: (init: unknown) => (cells[at] ??= { current: init }, cells[at++]),
      useEffect: (run: () => void | (() => void), deps: unknown[]) => {
        const i = at++
        const before = cells[i] as unknown[] | undefined
        if (before && deps.every((d, n) => d === before[n])) return
        cells[i] = deps
        effects.push(() => {
          cleanups.get(i)?.()
          const stop = run()
          if (stop) cleanups.set(i, stop)
        })
      },
    }
    current = react
    const again = () => {
      current = react
      at = 0
      effects = []
      const out = render(hooks)
      for (const e of effects) e()
      return out
    }
    return { again, unmount: () => cleanups.forEach((stop) => stop()) }
  }
  let current: Record<string, unknown>
  let hooks: Hooks

  beforeEach(() => {
    vi.useFakeTimers()
    joins = []
    appState = []
    const modules: Record<string, unknown> = {
      react: { useState: (v: unknown) => (current.useState as (v: unknown) => unknown)(v), useRef: (v: unknown) => (current.useRef as (v: unknown) => unknown)(v), useEffect: (f: unknown, d: unknown) => (current.useEffect as (f: unknown, d: unknown) => unknown)(f, d), useCallback: (f: unknown, d: unknown) => (current.useCallback as (f: unknown, d: unknown) => unknown)(f, d) },
      "react-native": { AppState: { currentState: "active", addEventListener: (_: string, fn: (s: string) => void) => (appState.push(fn), { remove() {} }) } },
      "@/hooks/useAuth": { useAuth: () => ({ user: ANA, isLoading: false }) },
      "@/lib/backend-calls": {
        joinRoom: (collection: string, id: string, me: Person, options: Pick<Joined, "onPeople" | "onEvent">) => {
          const joined = { collection, id, me, ...options, send: vi.fn(), leave: vi.fn() }
          joins.push(joined)
          return joined
        },
      },
    }
    const module = { exports: {} as Hooks }
    const source = compileManifest(app(), { ...connected, files: { "hooks/useAuth.ts": "" } })[ROOMS_PATH]
    new Function("require", "module", "exports", transformSync(source, { loader: "ts", format: "cjs" }).code)((s: string) => modules[s], module, module.exports)
    hooks = module.exports
  })
  afterEach(() => void vi.useRealTimers())

  it("shows the others, never the person themselves, over one connection for the whole screen", () => {
    const screen = mount((h) => ({ room: h.useRoom("games", "g1"), typing: h.useTyping("games", "g1") }))
    screen.again()
    expect(joins).toHaveLength(1)
    expect(joins[0]).toMatchObject({ collection: "games", id: "g1", me: ANA })
    joins[0].onPeople([ANA, BEN])
    expect(screen.again().room.people).toEqual([BEN])
    screen.unmount()
    expect(joins[0].leave).toHaveBeenCalledTimes(1)
  })

  it("passes on only events that are what the app declared", () => {
    const move = vi.fn()
    const screen = mount((h) => h.useRoom("games", "g1", { move }))
    screen.again()
    joins[0].onEvent("move", { x: 1, note: "a" }, BEN)
    for (const [event, data] of [["move", { x: "1", note: "a" }], ["move", null], ["toString", {}], ["jump", {}]] as const) joins[0].onEvent(event, data, BEN)
    expect(move.mock.calls).toEqual([[{ x: 1, note: "a" }, BEN]])
  })

  it("sends quick changes of one event as the newest, and other events at once", () => {
    const screen = mount((h) => h.useRoom("games", "g1"))
    const { send } = screen.again()
    for (const x of [1, 2, 3]) send("move", { x, note: "" })
    send("ready", {})
    expect(joins[0].send.mock.calls.map(([e, d]) => [e, d.x])).toEqual([["move", 1], ["ready", undefined]])
    vi.advanceTimersByTime(150)
    expect(joins[0].send.mock.calls.at(-1)).toEqual(["move", { x: 3, note: "" }])
  })

  it("keeps the same send while others come and go, so an effect that sends doesn't start over", () => {
    const screen = mount((h) => h.useRoom("games", "g1"))
    const { send } = screen.again()
    joins[0].onPeople([BEN])
    expect(screen.again().send).toBe(send)
  })

  it("leaves in the background and comes back", () => {
    const screen = mount((h) => h.useRoom("games", "g1"))
    screen.again()
    joins[0].onPeople([BEN])
    appState[0]("background")
    expect(joins[0].leave).toHaveBeenCalled()
    expect(screen.again().people).toEqual([])
    appState[0]("active")
    expect(joins).toHaveLength(2)
  })

  it("shows who types until they stop, send, or fall silent", () => {
    const screen = mount((h) => h.useTyping("games", "g1"))
    screen.again()
    joins[0].onEvent("typing", { on: true }, BEN)
    expect(screen.again().typing).toEqual([BEN])
    joins[0].onEvent("typing", { on: false }, BEN)
    expect(screen.again().typing).toEqual([])
    joins[0].onEvent("typing", { on: true }, BEN)
    vi.advanceTimersByTime(6000)
    expect(screen.again().typing).toEqual([])
  })

  it("says the person is typing now and then, and once that they stopped", () => {
    const screen = mount((h) => h.useTyping("games", "g1"))
    const { onType } = screen.again()
    onType("")
    for (const t of ["h", "he", "hel"]) onType(t)
    vi.advanceTimersByTime(3000)
    onType("hell")
    vi.advanceTimersByTime(200)
    onType("")
    onType("")
    expect(joins[0].send.mock.calls.map(([, d]) => d.on)).toEqual([true, true, false])
  })
})
