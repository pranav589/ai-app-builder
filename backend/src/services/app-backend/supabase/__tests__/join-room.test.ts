import { transformSync } from "esbuild"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { callsSource } from "../client/files"

type Person = { id: string; name: string }
type Join = (collection: string, id: string, me: Person, room: { presence: boolean; onPeople: (l: Person[]) => void; onEvent: (e: string, d: unknown, from: Person) => void }) => { send: (e: string, d: unknown) => void; leave: () => void }

const ANA = { id: "ana", name: "Ana" }
const settled = () => new Promise((r) => setTimeout(r))

describe("joinRoom", () => {
  let joinRoom: Join
  let channels: ReturnType<typeof fakeChannel>[]
  let removed: () => void
  const onPeople = vi.fn()
  const onEvent = vi.fn()

  function fakeChannel(topic: string, params: unknown) {
    const handlers: Record<string, (message: object) => void> = {}
    const channel = {
      topic, params, handlers,
      status: (_: string) => {},
      on: (type: string, _: unknown, fn: (message: object) => void) => ((handlers[type] = fn), channel),
      subscribe: (fn: (status: string) => void) => void (channel.status = fn),
      presenceState: () => ({ ana: [{ name: "Ana" }], ben: [{ name: "Ben" }, { name: "Ben" }], cy: [{ name: 7 }] }),
      track: vi.fn(async () => "ok"),
      send: vi.fn(async () => "ok"),
    }
    return channel
  }

  beforeEach(() => {
    vi.clearAllMocks()
    channels = []
    const supabase = {
      realtime: { setAuth: async () => {} },
      channel: (topic: string, params: unknown) => (channels.push(fakeChannel(topic, params)), channels.at(-1)),
      removeChannel: () => new Promise<void>((r) => (removed = r)),
    }
    const module = { exports: {} as { joinRoom: Join } }
    new Function("require", "module", "exports", transformSync(callsSource("app_"), { loader: "ts", format: "cjs" }).code)(() => ({ supabase }), module, module.exports)
    joinRoom = module.exports.joinRoom
  })
  const join = (presence = true) => joinRoom("chatGroups", "g1", ANA, { presence, onPeople, onEvent })

  it("joins the record's private channel and says who is there, again after a lost connection", async () => {
    join()
    await settled()
    expect(channels[0]).toMatchObject({ topic: "room:app_chatgroups:g1", params: { config: { private: true, presence: { key: "ana", enabled: true } } } })
    channels[0].status("SUBSCRIBED")
    channels[0].handlers.presence({})
    expect(onPeople).toHaveBeenLastCalledWith([ANA, { id: "ben", name: "Ben" }, { id: "cy", name: "7" }])
    channels[0].status("CHANNEL_ERROR")
    expect(onPeople).toHaveBeenLastCalledWith([])
    channels[0].status("SUBSCRIBED")
    expect(channels[0].track).toHaveBeenCalledTimes(2)
  })

  it("passes on what others say, with who said it, and nothing without a sender", async () => {
    join()
    await settled()
    channels[0].handlers.broadcast({ event: "move", payload: { from: { id: "ben", name: "Ben" }, data: { x: 1 } } })
    channels[0].handlers.broadcast({ event: "move", payload: { from: ANA, data: {} } })
    channels[0].handlers.broadcast({ event: "move" })
    expect(onEvent.mock.calls).toEqual([["move", { x: 1 }, { id: "ben", name: "Ben" }]])
  })

  it("sends only while connected, and shows nobody where the room has no presence", async () => {
    const room = join(false)
    room.send("move", {})
    await settled()
    expect(channels[0].handlers.presence).toBeUndefined()
    room.send("move", {})
    expect(channels[0].send).not.toHaveBeenCalled()
    channels[0].status("SUBSCRIBED")
    room.send("move", { x: 1 })
    expect(channels[0].send).toHaveBeenCalledWith({ type: "broadcast", event: "move", payload: { from: ANA, data: { x: 1 } } })
    expect(channels[0].track).not.toHaveBeenCalled()
  })

  it("waits for the old channel to close before joining again, and never joins once left", async () => {
    join().leave()
    await settled()
    expect(channels).toHaveLength(0)
    const first = join()
    await settled()
    first.leave()
    join()
    await settled()
    expect(channels).toHaveLength(1)
    removed()
    await settled()
    expect(channels).toHaveLength(2)
  })
})
