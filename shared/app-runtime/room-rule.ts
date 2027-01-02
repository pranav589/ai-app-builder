// What people looking at the same record tell each other without saving it ("room" on the collection of that record):
// who is here, who is typing, a game's moves, a moving position. The app's backend passes it on between the people who
// may read the record. Nothing in a room is kept, so whatever must survive is a record.

import { resolveAccess } from "./access"
import type { DataCollection, RoomRule, RoomValue } from "./data-model-types"

export const ROOM_VALUES = ["text", "number", "boolean"] as const satisfies readonly RoomValue[]

/** Every room is a connection each person in it holds. */
export const MAX_ROOMS = 2
export const MAX_ROOM_EVENTS = 6
const MAX_FIELDS = 8
const NAME = /^[a-z][A-Za-z0-9]{0,29}$/
/** Names every object already has, and the platform's own event. */
const TAKEN = new Set(["typing", "constructor", "toString", "valueOf", "hasOwnProperty"])

/** What is wrong with a collection's room, in words the AI can act on; null when it works. */
export function roomProblem(c: Pick<DataCollection, "name" | "access" | "room">): string | null {
  const { presence, typing, events = {} } = c.room ?? {}
  const names = Object.keys(events)
  if (!presence && !typing && !names.length) return `The "room" of "${c.name}" is empty. Give it "presence": true, "typing": true or "events", or remove it.`
  if (names.length > MAX_ROOM_EVENTS) return `A room has at most ${MAX_ROOM_EVENTS} events, not ${names.length}.`
  for (const [name, fields] of Object.entries(events)) {
    if (name === "typing") return `Typing is built in: use "typing": true in the "room" of "${c.name}" instead of an event.`
    for (const n of [name, ...Object.keys(fields)]) if (!NAME.test(n) || TAKEN.has(n)) return `"${n}" can't be used as a name in a room: use camelCase letters and digits, up to 30.`
    if (Object.keys(fields).length > MAX_FIELDS) return `The room event "${name}" has more than ${MAX_FIELDS} fields. Send only what changed.`
  }
  const { read } = resolveAccess(c.access)
  if (read === "none" || read === "owner") return `Only people who can read a "${c.name}" record can be in its room, and nobody but its creator can. Put "room" on the record people share, or change its "access".`
  return null
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v)

/** The parts of a written rule that make sense. */
export function parseRoomRule(raw: unknown): RoomRule | undefined {
  if (!isObject(raw)) return undefined
  const events = Object.entries(isObject(raw.events) ? raw.events : {}).flatMap(([name, fields]): [string, Record<string, RoomValue>][] =>
    isObject(fields) && Object.values(fields).every((v) => ROOM_VALUES.includes(v as RoomValue)) ? [[name, fields as Record<string, RoomValue>]] : []
  )
  return { ...(raw.presence === true ? { presence: true } : {}), ...(raw.typing === true ? { typing: true } : {}), ...(events.length ? { events: Object.fromEntries(events) } : {}) }
}

/** The collections with "room" kept only where it works, on the first few. */
export function settleRooms<C extends DataCollection>(collections: C[]): C[] {
  let left = MAX_ROOMS
  return collections.map((c) => {
    if (!c.room || (!roomProblem(c) && left-- > 0)) return c
    const { room: _room, ...rest } = c
    return rest as C
  })
}
