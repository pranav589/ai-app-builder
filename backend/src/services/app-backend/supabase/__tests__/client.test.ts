import { transformSync } from "esbuild"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { callsSource, CLIENT_SOURCE } from "../client/files"
import { directTableName } from "../table-names"

// The generated client module itself, run with stand-ins for the packages it imports.

const uploaded: { path: string; contentType: string }[] = []
let onAuth: (event: string) => void
const queryClient = { setQueryData: vi.fn(), resetQueries: vi.fn(), invalidateQueries: vi.fn() }
const queryClientOptions = vi.fn()

function load() {
  const packages: Record<string, unknown> = {
    "@react-native-async-storage/async-storage": { default: {} },
    "react-native": { AppState: { addEventListener: () => {} } },
    "@tanstack/react-query": { QueryClient: function (options: unknown) { queryClientOptions(options); return queryClient } },
    "./supabase-config": { SUPABASE_URL: "", SUPABASE_PUBLISHABLE_KEY: "" },
    "@supabase/supabase-js": {
      createClient: () => ({
        auth: { onAuthStateChange: (fn: typeof onAuth) => (onAuth = fn), getSession: async () => ({ data: { session: { user: { id: "u1" } } } }) },
        storage: {
          from: () => ({
            upload: async (path: string, _body: ArrayBuffer, o: { contentType: string }) => (uploaded.push({ path, ...o }), { data: {}, error: null }),
            getPublicUrl: (path: string) => ({ data: { publicUrl: `https://files/${path}` } }),
          }),
        },
      }),
    },
  }
  const module = { exports: {} as { withUploads: (row: Record<string, unknown>) => Promise<Record<string, unknown>> } }
  new Function("require", "module", "exports", transformSync(CLIENT_SOURCE, { loader: "ts", format: "cjs" }).code)((s: string) => packages[s], module, module.exports)
  return module.exports
}

const dataUrl = (type: string, bytes: number[]) => `data:${type};base64,${Buffer.from(bytes).toString("base64")}`
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]

// Node has neither of these; they stand in for React Native's and read through fetch.
vi.stubGlobal("XMLHttpRequest", class {
  response?: Blob
  onload?: () => void
  onerror?: () => void
  private url = ""
  open(_method: string, url: string) { this.url = url }
  send() { fetch(this.url).then(async (r) => { this.response = await r.blob(); this.onload?.() }, () => this.onerror?.()) }
})
vi.stubGlobal("FileReader", class {
  result?: ArrayBuffer
  onload?: () => void
  readAsArrayBuffer(blob: Blob) { void blob.arrayBuffer().then((b) => { this.result = b; this.onload?.() }) }
})

beforeEach(() => void (uploaded.length = 0))

describe("query client", () => {
  it("tries a failed request at most 3 more times, and not again on every mount", () => {
    load()
    expect(queryClientOptions).toHaveBeenCalledWith({ defaultOptions: { queries: { retry: 3, retryOnMount: false } } })
  })
})

describe("uploads", () => {
  it("sends a picked photo to the user's own folder, typed by what it is", async () => {
    const row = await load().withUploads({ photo: dataUrl("text/plain", PNG), title: "x" })
    expect(uploaded).toEqual([{ path: expect.stringMatching(/^u1\/[^/]+\.png$/), contentType: "image/png" }])
    expect(row).toEqual({ photo: expect.stringMatching(/^https:\/\/files\/u1\//), title: "x" })
  })

  it("never publishes a file that isn't a photo or PDF, whatever a shared record calls it", async () => {
    await expect(load().withUploads({ photo: dataUrl("image/jpeg", [...Buffer.from('{"access_token":"secret"}')]) })).rejects.toThrow("Only photos and PDFs")
    expect(uploaded).toEqual([])
  })

  it("leaves text that only looks like an address alone", async () => {
    const row = { a: "data: 5 items", b: "file: the report", c: "https://x/y.jpg", d: "content://", e: 3 }
    await expect(load().withUploads({ ...row, d: "" })).resolves.toEqual({ ...row, d: "" })
  })
})

describe("the end of a session", () => {
  it("drops everything the last person loaded", async () => {
    vi.useFakeTimers()
    load()
    onAuth("SIGNED_OUT")
    vi.runAllTimers()
    vi.useRealTimers()
    expect(queryClient.setQueryData).toHaveBeenCalledWith(["auth"], null)
    const { predicate } = queryClient.resetQueries.mock.calls[0][0]
    expect([["notes"], ["auth"]].map((queryKey) => predicate({ queryKey }))).toEqual([true, false])
  })
})

describe("callFunction", () => {
  type Answer = { data?: unknown; error?: { code?: string; message: string } }
  const call = (context: unknown) => {
    const module = { exports: {} as { callFunction: (name: string, body: unknown) => Promise<Answer> } }
    const supabase = { functions: { invoke: async () => ({ data: null, error: { context } }) } }
    new Function("require", "module", "exports", transformSync(callsSource(""), { loader: "ts", format: "cjs" }).code)(() => ({ supabase }), module, module.exports)
    return module.exports.callFunction("app-api", {})
  }

  it("passes on the function's own refusal, also from a fetch whose answers aren't the global Response", async () => {
    const refusal = { error: "upstream", message: "NASA didn't answer." }
    const expected = { error: { code: "upstream", message: "NASA didn't answer." } }
    expect(await call(new Response(JSON.stringify(refusal), { status: 502 }))).toEqual(expected)
    expect(await call({ status: 502, json: async () => refusal })).toEqual(expected)
  })

  it("says the server can't be reached when nothing answered", async () => {
    expect((await call(new TypeError("Network request failed"))).error).toEqual({ message: expect.stringContaining("Couldn't reach the server") })
  })
})

describe("watchCollections", () => {
  type Watch = (names: string[], onChange: (name: string) => void, onReady: () => void) => () => void
  function watching(prefix: string) {
    const tables: Record<string, () => void> = {}
    const channel = { on: (_: string, { table }: { table: string }, fn: () => void) => ((tables[table] = fn), channel), subscribe: vi.fn() }
    const supabase = { channel: vi.fn((_name: string) => channel), removeChannel: vi.fn(), realtime: { setAuth: async () => {} } }
    const module = { exports: {} as { watchCollections: Watch } }
    new Function("require", "module", "exports", transformSync(callsSource(prefix), { loader: "ts", format: "cjs" }).code)(() => ({ supabase }), module, module.exports)
    return { tables, channel, supabase, watch: module.exports.watchCollections }
  }

  it("listens to the tables the schema makes, and says when it is listening, each time", async () => {
    const { tables, channel, watch } = watching("app_")
    const changed: string[] = []
    const ready = vi.fn()
    watch(["groupMessages", "to-dos"], (name) => changed.push(name), ready)
    expect(Object.keys(tables)).toEqual(["groupMessages", "to-dos"].map((name) => directTableName(name, "app_")))
    tables.app_groupmessages()
    expect(changed).toEqual(["groupMessages"])
    await Promise.resolve()
    const status = channel.subscribe.mock.calls[0][0]
    for (const s of ["SUBSCRIBED", "CHANNEL_ERROR", "SUBSCRIBED"]) status(s)
    expect(ready).toHaveBeenCalledTimes(2)
  })

  it("never subscribes once stopped, and gives every listener a channel of its own", async () => {
    const { channel, supabase, watch } = watching("")
    watch(["notes"], () => {}, () => {})()
    watch(["notes"], () => {}, () => {})()
    await Promise.resolve()
    expect(channel.subscribe).not.toHaveBeenCalled()
    expect(supabase.removeChannel).toHaveBeenCalledTimes(2)
    expect(new Set(supabase.channel.mock.calls.map(([name]) => name)).size).toBe(2)
  })
})
