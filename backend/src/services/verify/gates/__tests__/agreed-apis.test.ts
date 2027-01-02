import { beforeEach, expect, it, vi } from "vitest"

import { agreedApisGate } from "../agreed-apis"

const getMock = vi.hoisted(() => vi.fn())
vi.mock("../../../api-probe/safe-get", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../../api-probe/safe-get")>()), safeGet: getMock }))
const answer = (status: number) => getMock.mockResolvedValue({ status, contentType: "application/json", truncated: false, body: "[1]" })

const hook = (...urls: string[]) => ({ "hooks/useSky.ts": urls.map((u) => `fetch(\`${u}\`)`).join("\n") })
const KP = "https://noaa.example/products/kp.json"
const check = async (after: Record<string, string>, agreed: string[] = [], before: Record<string, string> = {}) =>
  (await agreedApisGate(agreed)({ files: after }, Object.keys(after), undefined, { files: before })).diagnostics.map((d) => d.code)

beforeEach(() => getMock.mockReset())

it("sends a service nobody was asked about back, to be asked about", async () => {
  expect(await check(hook("https://other.example/x"), [KP])).toEqual(["api_not_agreed"])
})

it("takes an agreed API, with the app's own query and a base it adds paths to", async () => {
  expect(await check(hook(KP, "https://noaa.example/products", "https://meteo.example/v1/forecast?latitude=${lat}"), [KP, "https://meteo.example/v1/forecast?latitude=1"])).toEqual([])
  expect(getMock).not.toHaveBeenCalled()
})

it("takes what the app already calls", async () => expect(await check(hook(KP), [], hook(KP))).toEqual([]))

it("tests a new address on a service already in use, and refuses one that doesn't exist", async () => {
  answer(404)
  expect(await check(hook(KP, "https://noaa.example/products/wind.json"), [], hook(KP))).toEqual(["api_not_working"])
  answer(200)
  expect(await check(hook(KP, "https://noaa.example/products/wind.json"), [], hook(KP))).toEqual([])
})

it("ignores links that are not requests", async () => {
  expect(await check({ "app/about.tsx": 'Linking.openURL("https://x.example")', "hooks/useLinks.ts": 'export const site = "https://x.example"' })).toEqual([])
})

it("holds a live feed to the same rule", async () => {
  const BTC = "wss://feed.example/ws/btc@ticker"
  const feed = (url: string) => ({ "hooks/usePrice.ts": `useLiveFeed(\`${url}\`, { initial: null, on })` })
  expect(await check(feed(BTC), [KP])).toEqual(["api_not_agreed"])
  expect(await check(feed(BTC), [BTC])).toEqual([])
  expect(await check(feed("wss://feed.example/ws/${pair}@ticker"), [BTC])).toEqual([])
})
