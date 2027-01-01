import { BACKEND_CALLS_MODULE, type BackendFeatures } from "@app/shared/app-backend/providers"
import type { RoomRule } from "@app/shared/app-runtime/data-model-types"
import type { FileMap } from "@app/shared/verify/types"
import type { AppManifest } from "./schema"

// lib/rooms.ts (compiler-owned): what the people looking at the same record tell each other without saving it, from the
// manifest's "room" rules. The connection is the backend's (joinRoom in lib/backend-calls.ts); this file shares one
// between the hooks of a screen, checks what others send, and lets go when nobody is looking. Without a backend the
// hooks are the same and the person is alone.

export const ROOMS_PATH = "lib/rooms.ts"

const roomsOf = (collections: AppManifest["collections"]): [string, RoomRule][] => Object.entries(collections).flatMap(([name, c]) => (c.room ? [[name, c.room]] : []))

const table = (rooms: [string, RoomRule][]) =>
  JSON.stringify(Object.fromEntries(rooms.map(([name, r]) => [name, { presence: !!r.presence, events: { ...(r.typing ? { typing: { on: "boolean" } } : {}), ...r.events } }])), null, 2)

const TYPING = `
type TypingRoom = { [R in RoomName]: "typing" extends keyof (typeof ROOMS)[R]["events"] ? R : never }[RoomName]
/** Said again this often while someone keeps writing, and forgotten this long after they stopped. */
const TYPING_AGAIN_MS = 2500
const TYPING_ENDS_MS = 5000

/** Who else is writing about the record. Call onType with the field's text on every change, and with "" once it is sent. */
export function useTyping(collection: TypingRoom, id: string | null | undefined): { typing: Person[]; onType: (text: string) => void } {
  const [typing, setTyping] = useState<Person[]>([])
  const ends = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  const said = useRef(0)
  const room = useVisit(collection, id, (event, data, from) => {
    if (event !== "typing") return
    clearTimeout(ends.current.get(from.id))
    const stopped = () => setTyping((list) => list.filter((p) => p.id !== from.id))
    if (!data.on) return stopped()
    setTyping((list) => [...list.filter((p) => p.id !== from.id), from])
    ends.current.set(from.id, setTimeout(stopped, TYPING_ENDS_MS))
  })
  useEffect(() => {
    const timers = ends.current
    return () => {
      for (const timer of timers.values()) clearTimeout(timer)
      timers.clear()
      said.current = 0
      setTyping([])
    }
  }, [collection, id])
  const onType = (text: string) => {
    const writing = text.trim() !== ""
    if (writing ? Date.now() - said.current < TYPING_AGAIN_MS : !said.current) return
    said.current = writing ? Date.now() : 0
    room.send("typing", { on: writing })
  }
  return { typing, onType }
}
`

/** lib/rooms.ts, or undefined for an app without rooms. */
export function roomsSource({ collections }: Pick<AppManifest, "collections">, { features, files }: { features?: BackendFeatures; files: FileMap }): string | undefined {
  const rooms = roomsOf(collections)
  if (!rooms.length) return undefined
  const accounts = files["hooks/useAuth.ts"] !== undefined
  return `import { useCallback, useEffect, useRef, useState } from "react"
import { AppState } from "react-native"
${accounts ? `import { useAuth } from "@/hooks/useAuth"\n` : ""}${features?.rooms ? `import { joinRoom } from "${BACKEND_CALLS_MODULE}"\n` : ""}
/** Each room and what is said in it. */
const ROOMS = ${table(rooms)} as const

export type RoomName = keyof typeof ROOMS
/** Someone else in the room. */
export type Person = { id: string; name: string }

type Fields = Record<string, unknown>
type Values = { text: string; number: number; boolean: boolean }
type Events<R extends RoomName> = Omit<(typeof ROOMS)[R]["events"], "typing">
type Data<F> = { -readonly [K in keyof F]: F[K] extends keyof Values ? Values[F[K]] : never }
type Handlers<R extends RoomName> = { [E in keyof Events<R>]?: (data: Data<Events<R>[E]>, from: Person) => void }

type Listener = { people: (list: Person[]) => void; event: (name: string, data: Fields, from: Person) => void }
type Room = { listeners: Set<Listener>; people: Person[]; send: (event: string, data: Fields) => void; close: () => void }
${features?.rooms ? "" : `
// No backend yet, so nobody else can be there.
const joinRoom = (..._: unknown[]) => ({ send: (_event: string, _data: Fields) => {}, leave: () => {} })
`}
const GUEST: Person = { id: "guest-" + Math.random().toString(36).slice(2), name: "Guest" }
/** Undefined while it isn't known who is signed in. */
function useMe(): Person | undefined {
${accounts ? `  const { user, isLoading } = useAuth()\n  return isLoading ? undefined : user ? { id: user.id, name: user.name } : GUEST` : "  return GUEST"}
}

/** Whether what someone sent is what the event carries: another phone may run another version of the app. */
function fits(collection: RoomName, event: string, data: unknown): data is Fields {
  const events: Record<string, Record<string, string>> = ROOMS[collection].events
  if (!Object.hasOwn(events, event) || !data || typeof data !== "object") return false
  return Object.entries(events[event]).every(([name, kind]) => typeof (data as Fields)[name] === (kind === "text" ? "string" : kind))
}

const open = new Map<string, Room>()
/** The same event is sent at most this often; in between, the newest replaces the one waiting. */
const SEND_EVERY_MS = 100

function openRoom(collection: RoomName, id: string, me: Person): Room {
  const listeners = new Set<Listener>()
  const waiting = new Map<string, { timer: ReturnType<typeof setTimeout>; data?: Fields }>()
  const joined = joinRoom(collection, id, me, {
    presence: ROOMS[collection].presence,
    onPeople: (list: Person[]) => {
      room.people = list.filter((p) => p.id !== me.id)
      for (const l of listeners) l.people(room.people)
    },
    onEvent: (event: string, data: unknown, from: Person) => {
      if (fits(collection, event, data)) for (const l of [...listeners]) l.event(event, data, from)
    },
  })
  const send = (event: string, data: Fields) => {
    const last = waiting.get(event)
    if (last) {
      last.data = data
      return
    }
    joined.send(event, data)
    const next: { timer: ReturnType<typeof setTimeout>; data?: Fields } = {
      timer: setTimeout(() => {
        waiting.delete(event)
        if (next.data) send(event, next.data)
      }, SEND_EVERY_MS),
    }
    waiting.set(event, next)
  }
  const close = () => {
    for (const { timer } of waiting.values()) clearTimeout(timer)
    joined.leave()
  }
  const room: Room = { listeners, people: [], send, close }
  return room
}

/** Joins listener to the record's room, opening it for the first one. Returns how to leave. */
function enter(collection: RoomName, id: string, me: Person, listener: Listener): { room: Room; leave: () => void } {
  const key = [collection, id, me.id].join(":")
  const room = open.get(key) ?? openRoom(collection, id, me)
  open.set(key, room)
  room.listeners.add(listener)
  listener.people(room.people)
  return {
    room,
    leave: () => {
      room.listeners.delete(listener)
      if (room.listeners.size) return
      open.delete(key)
      room.close()
    },
  }
}

function useVisit(collection: RoomName, id: string | null | undefined, onEvent: Listener["event"]) {
  const me = useMe()
  const [people, setPeople] = useState<Person[]>([])
  const heard = useRef(onEvent)
  const visit = useRef<{ room: Room; leave: () => void } | null>(null)
  useEffect(() => {
    heard.current = onEvent
  }, [onEvent])
  const myId = me?.id
  const myName = me?.name
  useEffect(() => {
    if (!id || !myId) return
    const start = () => {
      visit.current ??= enter(collection, id, { id: myId, name: myName ?? "" }, { people: setPeople, event: (name, data, from) => heard.current(name, data, from) })
    }
    const stop = () => {
      visit.current?.leave()
      visit.current = null
      setPeople([])
    }
    if (AppState.currentState !== "background") start()
    // Someone who put the app away isn't there any more.
    const states = AppState.addEventListener("change", (state) => {
      if (state === "active") start()
      else if (state === "background") stop()
    })
    return () => {
      states.remove()
      stop()
    }
  }, [collection, id, myId, myName])
  // The same function for as long as the screen is open: an effect that sends (a position being watched) depends on it.
  const send = useCallback((event: string, data: Fields) => visit.current?.room.send(event, data), [])
  return { people, send }
}

/**
 * The room of one record while the screen shows it. people: who else is there (never the person themselves). send tells
 * the others; on holds what to do when they tell something.
 */
export function useRoom<R extends RoomName>(collection: R, id: string | null | undefined, on: Handlers<R> = {}) {
  const { people, send } = useVisit(collection, id, (event, data, from) => {
    const handler = (on as Record<string, ((data: Fields, from: Person) => void) | undefined>)[event]
    if (event !== "typing") handler?.(data, from)
  })
  return { people, send: send as <E extends keyof Events<R> & string>(event: E, data: Data<Events<R>[E]>) => void }
}
${rooms.some(([, r]) => r.typing) ? TYPING : ""}`
}

/** The rooms as the coder sees them: how screens use lib/rooms.ts, then one line per room. */
export function roomsDoc(collections: AppManifest["collections"]): string {
  const rooms = roomsOf(collections)
  if (!rooms.length) return ""
  const some = (has: (r: RoomRule) => boolean) => rooms.some(([, r]) => has(r))
  const typing = some((r) => !!r.typing)
  const line = ([name, r]: [string, RoomRule]) => {
    const events = Object.entries(r.events ?? {}).map(([e, fields]) => `"${e}" { ${Object.entries(fields).map(([f, kind]) => `${f}: ${kind === "text" ? "string" : kind}`).join(", ")} }`)
    return `- room "${name}": ${[...(r.presence ? ["people"] : []), ...(r.typing ? ["typing"] : []), ...(events.length ? [`events ${events.join(", ")}`] : [])].join("; ")}`
  }
  // The coder copies the example as it is, so it names a room and an event this app has.
  const [spoken, rule] = rooms.find(([, r]) => r.events) ?? rooms[0]
  const event = Object.keys(rule.events ?? {})[0]
  return `ROOMS (the manifest's "room" rules; "@/lib/rooms" is generated from them: what people looking at the same record tell each other, never saved)
import { useRoom${typing ? ", useTyping" : ""}, type Person } from "@/lib/rooms"
- const { people, send } = useRoom("${spoken}", recordId${event ? `, { ${event}: (data, from) => setShown(data) }` : ""}). Call it once on the screen of that record, with the id it already has. from and people are Person { id, name }.
${some((r) => !!r.presence) ? `- people is everyone else on that record right now, never the person themselves: "Ana and Ben are here", a green dot, "2 watching" from people.length. Show nothing when it is empty.\n` : ""}${typing ? `- const { typing, onType } = useTyping(collection, recordId): onChangeText={(t) => { setText(t); onType(t) }}, and onType("") right after sending. typing is who else is writing: show one quiet line above the input ("Ana is typing…"), nothing when it is empty. Never write a typing timer yourself.\n` : ""}${some((r) => !!r.events) ? `- send(event, data) reaches the others who are there now, not the sender: change your own screen yourself. Someone who arrives later never gets it, and any phone can send anything, so whatever counts or must still be there tomorrow (a score, whose turn it is, a finished move, the last position) is also saved as a record, and the screen starts from the records. A position that moves is sent again and again while sharing is on: Location.watchPositionAsync({ accuracy: Location.Accuracy.High, timeInterval: 3000, distanceInterval: 5 }, (p) => send(...)) from expo-location in an effect that removes its subscription when sharing stops or the screen closes, never once.\n` : ""}- Until the app has a backend the person is always alone there. The screen must work and look complete with nobody else in it: never wait for others behind a spinner, never make up people.
${rooms.map(line).join("\n")}
`
}
