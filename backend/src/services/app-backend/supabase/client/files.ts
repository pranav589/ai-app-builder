// The files a Supabase app talks to its project with, following Supabase's Expo guide: one client holding only the
// publishable key, with the session kept in AsyncStorage. Row level security (../schema-sql.ts) is what protects
// the data, so nothing here is secret.

import { BACKEND_PROVIDERS } from "@app/shared/app-backend/providers"
import { ROOM_TOPIC } from "../room-sql"
import { BUCKET } from "../schema-sql"

export const [SUPABASE_PATH, SUPABASE_CONFIG_PATH] = BACKEND_PROVIDERS.supabase.clientPaths
/** The client module of an app that talks to its Supabase project directly. */
export const SUPABASE_MODULE = "@/lib/supabase"

export const configSource = (url: string, key: string) => `// The Supabase project this app uses. Both values are public by design: row level security decides what each
// visitor may read and write. Override them with a .env file to point the app at another project.
export const SUPABASE_URL: string = process.env.EXPO_PUBLIC_SUPABASE_URL || ${JSON.stringify(url)}
export const SUPABASE_PUBLISHABLE_KEY: string = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY || ${JSON.stringify(key)}
`

export const CLIENT_SOURCE = `// Platform module: this app's Supabase client. Import it, never rewrite it.
import AsyncStorage from "@react-native-async-storage/async-storage"
import { createClient } from "@supabase/supabase-js"
import { QueryClient } from "@tanstack/react-query"
import { AppState } from "react-native"
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "./supabase-config"

// A failed request is tried at most 3 more times, and a screen mounting does not start another round: with the project
// unreachable, every mount of every list used to repeat the whole sequence.
export const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 3, retryOnMount: false } } })

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { storage: AsyncStorage, autoRefreshToken: true, persistSession: true, detectSessionInUrl: false },
})

// Sessions are only refreshed while the app is on screen.
AppState.addEventListener("change", (state) => {
  if (state === "active") void supabase.auth.startAutoRefresh()
  else void supabase.auth.stopAutoRefresh()
})

// However the session ends (signing out, or Supabase rejecting it), nothing the last person loaded stays for the next.
// Deferred: a listener must not call back into the client while it is still notifying.
supabase.auth.onAuthStateChange((event) => {
  if (event === "SIGNED_OUT") setTimeout(() => {
    queryClient.setQueryData(["auth"], null)
    void queryClient.resetQueries({ predicate: (q) => q.queryKey[0] !== "auth" })
  }, 0)
  else if (event === "TOKEN_REFRESHED") setTimeout(() => void queryClient.invalidateQueries({ queryKey: ["auth"] }), 0)
})

/** Throws a request's error with a message fit to show. */
export function check<R extends { data: unknown; error: { message: string; code?: string } | null }>(result: R): Extract<R, { error: null }>["data"] {
  const { data, error } = result
  if (!error) return data
  if (error.code === "23505") throw new Error("That already exists.")
  // The same code both ways round: adding a record that points at nothing (a wrong invite code), or deleting one still in use.
  if (error.code === "23503" && error.message.startsWith("insert or update")) throw new Error("That no longer exists.")
  if (error.code === "23503" || error.code === "23001") throw new Error("Other items still use this.")
  if (error.code === "42501") throw new Error("You can't do that.")
  throw new Error(error.message)
}

export async function currentUserId(): Promise<string | null> {
  return (await supabase.auth.getSession()).data.session?.user.id ?? null
}

// Specific enough that text someone typed ("data: 5 items") isn't taken for a file.
const LOCAL_FILE = /^((file|content|ph):\\/\\/|blob:(https?:|null)|data:[\\w.+-]+\\/[\\w.+-]+[;,])/

/**
 * What a file really is, from its first bytes. A record can come from another person, so a "photo" in it may point at
 * any file on this phone: only real images and PDFs are ever uploaded.
 */
function kindOf(body: ArrayBuffer): { type: string; extension: string } | null {
  const head = String.fromCharCode(...new Uint8Array(body.slice(0, 12)))
  if (head.startsWith("\\xff\\xd8\\xff")) return { type: "image/jpeg", extension: "jpg" }
  if (head.startsWith("\\x89PNG")) return { type: "image/png", extension: "png" }
  if (head.startsWith("GIF8")) return { type: "image/gif", extension: "gif" }
  if (head.startsWith("RIFF") && head.slice(8) === "WEBP") return { type: "image/webp", extension: "webp" }
  if (head.slice(4, 8) === "ftyp" && /^(hei|hev|mif1|msf1)/.test(head.slice(8))) return { type: "image/heic", extension: "heic" }
  if (head.startsWith("%PDF")) return { type: "application/pdf", extension: "pdf" }
  return null
}

const token = () => Math.random().toString(36).slice(2, 12)

// Not fetch: Expo's can't open a picked file inside Expo Go on Android, where the path has escaped characters.
// React Native reads local files only as a blob.
function read(uri: string): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const failed = () => reject(new Error("Couldn't read that photo. Pick it again."))
    const request = new XMLHttpRequest()
    request.responseType = "blob"
    request.onerror = failed
    request.onload = () => {
      const reader = new FileReader()
      reader.onerror = failed
      reader.onload = () => resolve(reader.result as ArrayBuffer)
      reader.readAsArrayBuffer(request.response as Blob)
    }
    request.open("GET", uri)
    request.send()
  })
}

/** Uploads a picked file into the signed-in user's folder and answers its public link. */
export async function upload(uri: string): Promise<string> {
  const body = await read(uri)
  const kind = kindOf(body)
  if (!kind) throw new Error("Only photos and PDFs can be uploaded.")
  const path = \`\${(await currentUserId()) ?? "public"}/\${Date.now().toString(36)}-\${token()}\${token()}.\${kind.extension}\`
  check(await supabase.storage.from(${JSON.stringify(BUCKET)}).upload(path, body, { contentType: kind.type }))
  return supabase.storage.from(${JSON.stringify(BUCKET)}).getPublicUrl(path).data.publicUrl
}

/** A record ready to save: a photo picked on this device is uploaded first, or only this phone could open it. */
export async function withUploads<T extends Record<string, unknown>>(row: T): Promise<T> {
  const out: Record<string, unknown> = { ...row }
  for (const [key, value] of Object.entries(out)) if (typeof value === "string" && LOCAL_FILE.test(value)) out[key] = await upload(value)
  return out as T
}
`

/** lib/backend-calls.ts (shared/app-backend/providers.ts) on Supabase: functions are Edge Functions, procedures are RPCs, live changes come from Realtime. */
export const callsSource = (prefix: string) => `// Platform module: how the app's compiled code reaches its server side on Supabase. Import it, never rewrite it.
import { check, supabase } from "./supabase"

type Refusal = { code?: string; message: string }
const UNREACHABLE = "Couldn't reach the server. Check your connection and try again."

// Phones have both, but React Native's types know neither.
type StreamedAnswer = { body?: { getReader?: () => { read(): Promise<{ done: boolean; value?: Uint8Array }> } } }
declare const TextDecoder: new () => { decode(bytes?: Uint8Array, options?: { stream?: boolean }): string }

async function refusal(error: unknown): Promise<Refusal> {
  // Not "instanceof Response": on a phone Expo's fetch answers with a class of its own.
  const response = (error as { context?: Partial<Response> }).context
  if (typeof response?.json === "function") {
    const answer = (await response.json().catch(() => null)) as { error?: string; message?: string } | null
    if (answer?.message) return { code: answer.error, message: answer.message }
  }
  return { message: UNREACHABLE }
}

/** Calls one of the app's server functions. A refusal comes back as the function's own { code, message }. */
export async function callFunction(name: string, body: unknown): Promise<{ data?: unknown; error?: Refusal }> {
  const { data, error } = await supabase.functions.invoke(name, { body })
  return error ? { error: await refusal(error) } : { data }
}

/**
 * Calls a server function that writes its answer bit by bit (server-sent events) and passes each piece of text on as it
 * arrives. One that answers in one go resolves with that as data. An error can come after some text already has.
 */
export async function streamFunction(name: string, body: Record<string, unknown>, onText: (piece: string) => void): Promise<{ data?: unknown; error?: Refusal }> {
  const { data, error } = await supabase.functions.invoke(name, { body: { ...body, stream: true } })
  if (error) return { error: await refusal(error) }
  const reader = (data as StreamedAnswer | null)?.body?.getReader?.()
  if (!reader) return { data }
  const decoder = new TextDecoder()
  let buffer = ""
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return { error: { message: UNREACHABLE } }
      buffer += decoder.decode(value, { stream: true })
      const events = buffer.split("\\n\\n")
      buffer = events.pop() ?? ""
      for (const line of events) {
        if (!line.startsWith("data: ")) continue
        const event = JSON.parse(line.slice(6)) as { text?: string; done?: boolean; error?: string; message?: string }
        if (event.text) onText(event.text)
        if (event.message) return { error: { code: event.error, message: event.message } }
        if (event.done) return {}
      }
    }
  } catch {
    return { error: { message: UNREACHABLE } }
  }
}

/** Runs one of the app's database procedures; throws a message fit to show. */
export async function callProcedure(name: string, args: Record<string, unknown>): Promise<unknown> {
  return check(await supabase.rpc(name, args))
}

const tableOf = (collection: string) => ${JSON.stringify(prefix)} + collection.toLowerCase().replace(/[^a-z0-9]+/g, "_")
let listeners = 0

/**
 * Tells which of the collections changed, for records the signed-in person may read. onReady runs each time it starts
 * listening, also after a lost connection. Returns how to stop.
 */
export function watchCollections(names: string[], onChange: (name: string) => void, onReady: () => void): () => void {
  // A name of its own: the last person's channel may still be closing.
  const channel = supabase.channel("live-" + ++listeners)
  for (const name of names) channel.on("postgres_changes", { event: "*", schema: "public", table: tableOf(name) }, () => onChange(name))
  let stopped = false
  const start = () => {
    if (!stopped) channel.subscribe((status) => { if (status === "SUBSCRIBED" && !stopped) onReady() })
  }
  // The session first: it decides which changes the person hears about.
  supabase.realtime.setAuth().then(start, start)
  return () => {
    stopped = true
    void supabase.removeChannel(channel)
  }
}

type Person = { id: string; name: string }
type RoomOptions = { presence: boolean; onPeople: (list: Person[]) => void; onEvent: (event: string, data: unknown, from: Person) => void }
/** Channels still closing: the client hands out the old one again until it is gone. */
const closing = new Map<string, Promise<unknown>>()

/**
 * Joins the people looking at one record. The database lets in only those who may read it. What they send isn't checked:
 * a name or an id here is what that phone says it is.
 */
export function joinRoom(collection: string, id: string, me: Person, { presence, onPeople, onEvent }: RoomOptions): { send: (event: string, data: unknown) => void; leave: () => void } {
  const topic = "${ROOM_TOPIC}" + tableOf(collection) + ":" + id
  let channel: ReturnType<typeof supabase.channel> | undefined
  let ready = false
  let left = false
  const start = async () => {
    // The session decides which rooms the person may enter.
    await supabase.realtime.setAuth().catch(() => {})
    await closing.get(topic)
    if (left) return
    const joined = supabase.channel(topic, { config: { private: true, presence: { key: me.id, enabled: presence } } })
    channel = joined
    joined.on("broadcast", { event: "*" }, ({ event, payload }) => {
      const from = payload?.from as Partial<Person> | undefined
      if (typeof from?.id === "string" && from.id !== me.id) onEvent(event, payload.data, { id: from.id, name: String(from.name ?? "").slice(0, 60) })
    })
    if (presence)
      joined.on("presence", { event: "sync" }, () => {
        const here = Object.entries(joined.presenceState<{ name?: unknown }>())
        onPeople(here.map(([key, [first]]) => ({ id: key, name: String(first?.name ?? "").slice(0, 60) })))
      })
    joined.subscribe((status) => {
      ready = status === "SUBSCRIBED"
      if (left) return
      if (ready && presence) void joined.track({ name: me.name })
      // Out of touch, nobody can be said to be there.
      if (!ready) onPeople([])
    })
  }
  void start()
  return {
    send: (event, data) => {
      if (ready) void channel?.send({ type: "broadcast", event, payload: { from: me, data } })
    },
    leave: () => {
      left = true
      ready = false
      if (!channel) return
      const gone: Promise<unknown> = supabase.removeChannel(channel).finally(() => {
        if (closing.get(topic) === gone) closing.delete(topic)
      })
      closing.set(topic, gone)
    },
  }
}
`
