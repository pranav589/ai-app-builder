import { PGlite } from "@electric-sql/pglite"
import ts from "typescript"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { serverSchema } from "@app/shared/manifest/server"
import { API_LIMIT_SQL, apiFunctionSource, serverHash } from "../api-function"
import { SUPABASE } from "./supabase-database"

const server = serverSchema.parse({
  secrets: { WEATHER_KEY: { label: "Weather key" }, TMDB_KEY: { label: "TMDB key" } },
  apis: {
    weather: { label: "OpenWeather", baseUrl: "https://api.weather.test/data/", key: "WEATHER_KEY", auth: { in: "query", name: "appid" }, endpoints: { current: { path: "/weather", params: ["q"], sample: {} } } },
    movieDb: { label: "TMDB", baseUrl: "https://api.tmdb.test/3", key: "TMDB_KEY", auth: { in: "header", name: "Authorization", prefix: "Bearer " }, endpoints: { movie: { path: "/movie/{id}", sample: {} }, rate: { path: "/rate", method: "POST", sample: {} } } },
  },
})

type Handler = (req: Request) => Promise<Response>
const env: Record<string, string | undefined> = {}
const rpc = vi.fn()
const getUser = vi.fn()
const upstream = vi.fn<(url: URL, init: RequestInit) => Promise<Response>>()

/** The generated function, run in Node: Deno.serve hands back the handler, and the Supabase client is a stub. */
function load(): Handler {
  const js = ts.transpileModule(apiFunctionSource(server), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  let handler: Handler | undefined
  const Deno = { env: { get: (k: string) => env[k] }, serve: (h: Handler) => (handler = h) }
  const require = (spec: string) => {
    expect(spec).toBe("npm:@supabase/supabase-js@2")
    return { createClient: () => ({ rpc, auth: { getUser } }) }
  }
  new Function("exports", "require", "Deno", "fetch", js)({}, require, Deno, upstream)
  return handler!
}

const call = (body: unknown, headers: Record<string, string> = {}) =>
  load()(new Request("https://ref.supabase.co/functions/v1/app-api", { method: "POST", body: JSON.stringify(body), headers: { "x-forwarded-for": "1.2.3.4, 5.6.7.8", ...headers } }))
const json = async (res: Response) => ({ status: res.status, body: await res.json() })

beforeEach(() => {
  for (const k of Object.keys(env)) delete env[k]
  Object.assign(env, { WEATHER_KEY: "w-secret", TMDB_KEY: "t-secret" })
  rpc.mockReset().mockResolvedValue({ data: true, error: null })
  getUser.mockReset().mockResolvedValue({ data: { user: null } })
  upstream.mockReset().mockImplementation(async () => new Response(JSON.stringify({ ok: 1 }), { status: 200 }))
})

describe("the app-api Edge Function", () => {
  it("adds the key in the query, passes only listed params, and refuses redirects", async () => {
    expect(await json(await call({ api: "weather", endpoint: "current", params: { q: "Pune", evil: "x", appid: "mine" } }))).toEqual({ status: 200, body: { ok: 1 } })
    const [url, init] = upstream.mock.calls[0]
    expect(String(url)).toBe("https://api.weather.test/data/weather?q=Pune&appid=w-secret")
    expect(init).toMatchObject({ method: "GET", redirect: "error" })
    expect(rpc).toHaveBeenCalledWith("app_api_allow", { p_caller: "ip:1.2.3.4", p_max: 60 })
  })

  it("puts the key in a header, fills path parts and sends a POST body", async () => {
    await call({ api: "movieDb", endpoint: "movie", params: { id: "12/../x" } })
    expect(String(upstream.mock.calls[0][0])).toBe("https://api.tmdb.test/3/movie/12%2F..%2Fx")
    expect(upstream.mock.calls[0][1].headers).toMatchObject({ Authorization: "Bearer t-secret" })
    await call({ api: "movieDb", endpoint: "rate", body: { value: 8 } })
    expect(upstream.mock.calls[1][1]).toMatchObject({ method: "POST", body: '{"value":8}' })
  })

  it("counts a signed-in person by their id", async () => {
    getUser.mockResolvedValue({ data: { user: { id: "u1" } } })
    await call({ api: "weather", endpoint: "current" }, { authorization: "Bearer a.b.c" })
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_caller: "user:u1" })
  })

  it("turns away what the manifest doesn't declare, including inherited names", async () => {
    for (const body of [{ api: "nope", endpoint: "x" }, { api: "weather", endpoint: "toString" }, { api: "__proto__", endpoint: "x" }, null]) {
      expect((await call(body)).status).toBe(404)
    }
    expect(upstream).not.toHaveBeenCalled()
  })

  it("says the key is missing, the limit is reached, or a path part is missing", async () => {
    delete env.WEATHER_KEY
    expect(await json(await call({ api: "weather", endpoint: "current" }))).toMatchObject({ status: 503, body: { error: "key_missing" } })
    rpc.mockResolvedValue({ data: false, error: null })
    expect(await json(await call({ api: "movieDb", endpoint: "movie", params: { id: 1 } }))).toMatchObject({ status: 429, body: { error: "busy" } })
    rpc.mockResolvedValue({ data: true, error: null })
    expect(await json(await call({ api: "movieDb", endpoint: "movie" }))).toMatchObject({ status: 400, body: { error: "params" } })
    expect(upstream).not.toHaveBeenCalled()
  })

  it("reports a rejected key, an upstream error and a failed fetch without leaking the key", async () => {
    upstream.mockResolvedValueOnce(new Response("no", { status: 401 }))
    expect(await json(await call({ api: "weather", endpoint: "current" }))).toMatchObject({ status: 502, body: { error: "key_rejected" } })
    upstream.mockResolvedValueOnce(new Response("down", { status: 500 }))
    const down = await json(await call({ api: "weather", endpoint: "current" }))
    expect(down).toMatchObject({ status: 502, body: { error: "upstream" } })
    upstream.mockRejectedValueOnce(new Error("redirect to https://evil.test?appid=w-secret"))
    const failed = await json(await call({ api: "weather", endpoint: "current" }))
    expect(failed.status).toBe(502)
    expect(JSON.stringify([down, failed])).not.toContain("w-secret")
  })

  it("answers preflight and refuses other methods", async () => {
    expect((await load()(new Request("https://x.test", { method: "OPTIONS" }))).status).toBe(204)
    expect((await load()(new Request("https://x.test", { method: "GET" }))).status).toBe(405)
  })
})

describe("API_LIMIT_SQL", () => {
  it("allows the limit per caller a minute, can be rerun, and is out of reach of app users", async () => {
    const db = await PGlite.create()
    await db.exec(SUPABASE)
    await db.exec(API_LIMIT_SQL)
    await db.exec(API_LIMIT_SQL)
    const allow = async (caller: string) => (await db.query<{ ok: boolean }>("select public.app_api_allow($1, 2) as ok", [caller])).rows[0].ok
    expect([await allow("ip:a"), await allow("ip:a"), await allow("ip:a"), await allow("ip:b")]).toEqual([true, true, false, true])
    await db.exec("set role authenticated")
    await expect(db.query("select public.app_api_allow('x', 99)")).rejects.toThrow(/permission denied/)
    await expect(db.query("select * from public.app_api_calls")).rejects.toThrow(/permission denied/)
  }, 120_000)
})

describe("serverHash", () => {
  it("is the same for no APIs and no server section, and changes with the APIs", () => {
    expect(serverHash(undefined)).toBe(serverHash(serverSchema.parse({})))
    expect(serverHash(server)).not.toBe(serverHash(undefined))
    // Samples only shape the app, so a new one doesn't redeploy.
    const resampled = structuredClone(server)
    resampled.apis.weather.endpoints.current.sample = { temp: 1 }
    expect(serverHash(resampled)).toBe(serverHash(server))
  })
})
