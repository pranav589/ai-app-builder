import { describe, expect, it } from "vitest"
import { MAX_SECRETS } from "@app/shared/manifest/server"
import { validateManifest, type AppManifest } from "@app/shared/manifest/schema"

const manifest = (server: unknown) =>
  ({
    schemaVersion: 2,
    app: { name: "Weather", slug: "weather" },
    screens: { today: { title: "Today", presentation: "stack" } },
    navigation: { tabs: [], initial: "today" },
    collections: {},
    server,
  }) as unknown as AppManifest
const codes = (server: unknown) => validateManifest(manifest(server)).diagnostics.map((d) => `${d.code} ${d.message}`)

describe("manifest server keys", () => {
  it("accepts declared keys and leaves the section optional", () => {
    const ok = validateManifest(manifest({ secrets: { OPENWEATHER_KEY: { label: "OpenWeather API key", url: "https://home.openweathermap.org/api_keys" } } }))
    expect(ok.diagnostics).toEqual([])
    expect(ok.manifest?.server?.secrets.OPENWEATHER_KEY.label).toBe("OpenWeather API key")
    expect(validateManifest(manifest(undefined)).diagnostics).toEqual([])
  })

  it("asks for UPPER_SNAKE_CASE names and keeps the prefixes providers reserve", () => {
    expect(codes({ secrets: { openWeather: { label: "Key" } } })[0]).toMatch(/^server_secret .*UPPER_SNAKE_CASE/)
    expect(codes({ secrets: { SUPABASE_KEY: { label: "Key" } } })[0]).toMatch(/^server_secret .*keeps for itself/)
  })

  it("caps how many keys an app declares", () => {
    const secrets = Object.fromEntries(Array.from({ length: MAX_SECRETS + 1 }, (_, i) => [`KEY_${i}`, { label: `Key ${i}` }]))
    expect(codes({ secrets }).some((c) => c.includes(`at most ${MAX_SECRETS}`))).toBe(true)
  })

  it("rejects a help link that isn't https and fields it doesn't know", () => {
    expect(codes({ secrets: { MAPS_KEY: { label: "Maps", url: "http://example.com" } } }).length).toBeGreaterThan(0)
    expect(codes({ secrets: { MAPS_KEY: { label: "Maps", value: "abc" } } }).length).toBeGreaterThan(0)
  })
})

const weatherApi = (over: Record<string, unknown> = {}) => ({
  label: "OpenWeather",
  baseUrl: "https://api.openweathermap.org/data/2.5",
  key: "OPENWEATHER_KEY",
  auth: { in: "query", name: "appid" },
  endpoints: { current: { path: "/weather", params: ["q", "units"], sample: { name: "Pune", main: { temp: 31 } } } },
  ...over,
})
const withApi = (api: unknown) => ({ secrets: { OPENWEATHER_KEY: { label: "OpenWeather API key" } }, apis: { weather: api } })

describe("manifest server apis", () => {
  it("accepts an API whose key is declared, and defaults the method to GET", () => {
    const ok = validateManifest(manifest(withApi(weatherApi())))
    expect(ok.diagnostics).toEqual([])
    expect(ok.manifest?.server?.apis.weather.endpoints.current.method).toBe("GET")
  })

  it("asks for the key to be declared in secrets", () => {
    expect(codes({ apis: { weather: weatherApi() } }).join("\n")).toMatch(/OPENWEATHER_KEY" isn't in server.secrets/)
  })

  it("keeps calls on a public https domain", () => {
    for (const baseUrl of ["https://localhost/api", "https://10.0.0.1/api", "https://api.example.com/v1?x=1", "https://user:pw@api.example.com"]) {
      expect(codes(withApi(weatherApi({ baseUrl }))).length, baseUrl).toBeGreaterThan(0)
    }
    expect(codes(withApi(weatherApi({ baseUrl: "http://api.example.com" }))).length).toBeGreaterThan(0)
  })

  it("won't put the key in a header the platform sets", () => {
    expect(codes(withApi(weatherApi({ auth: { in: "header", name: "Cookie" } }))).join("\n")).toMatch(/can't go in the "Cookie" header/)
  })

  it("checks paths and params against each other and the key", () => {
    const endpoints = (e: Record<string, unknown>) => codes(withApi(weatherApi({ endpoints: { one: { sample: {}, ...e } } }))).join("\n")
    expect(endpoints({ path: "/movie/{id}", params: ["id"] })).toMatch(/already a \{id\} part/)
    expect(endpoints({ path: "/weather", params: ["appid"] })).toMatch(/carries the key/)
    expect(endpoints({ path: "/a/../b" })).toMatch(/can't contain/)
    expect(endpoints({ path: "/weather" })).toBe("")
  })

  it("wants a sample, and a small one", () => {
    expect(codes(withApi(weatherApi({ endpoints: { current: { path: "/weather" } } }))).length).toBeGreaterThan(0)
    const big = { items: Array.from({ length: 2000 }, (_, i) => ({ id: i, title: "x".repeat(10) })) }
    expect(codes(withApi(weatherApi({ endpoints: { current: { path: "/weather", sample: big } } }))).join("\n")).toMatch(/sample is over/)
  })
})
