import { beforeEach, describe, expect, it, vi } from "vitest"

import { apiSamplesFor, probeUrls, samplesBlock, urlsIn } from "../sample"
import { ProbeError, isPublicAddress } from "../safe-get"

const getMock = vi.hoisted(() => vi.fn())
vi.mock("../safe-get", async (importOriginal) => ({ ...(await importOriginal<typeof import("../safe-get")>()), safeGet: getMock }))

const feedMock = vi.hoisted(() => vi.fn())
vi.mock("../safe-feed", () => ({ safeFeed: feedMock }))

const json = (body: unknown, status = 200) => ({ status, contentType: "application/json; charset=utf-8", truncated: false, body: JSON.stringify(body) })

describe("isPublicAddress", () => {
  it.each(["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "::", "fe80::1", "fd00::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "not-an-ip"])(
    "refuses %s",
    (addr) => expect(isPublicAddress(addr)).toBe(false)
  )

  it.each(["8.8.8.8", "172.32.0.1", "100.63.255.255", "2606:4700:4700::1111", "::ffff:8.8.8.8"])("allows %s", (addr) => expect(isPublicAddress(addr)).toBe(true))
})

describe("safeGet refusals (no request is made)", () => {
  const real = async (url: string) => (await vi.importActual<typeof import("../safe-get")>("../safe-get")).safeGet(url)

  it.each([
    ["a loopback address", "http://127.0.0.1:4000/api/projects"],
    ["localhost", "http://localhost:4000/"],
    ["the cloud metadata address", "http://169.254.169.254/latest/meta-data/"],
    ["a private network address", "https://192.168.0.1/"],
    ["an IPv6 loopback", "http://[::1]/"],
    ["a non-http scheme", "file:///etc/passwd"],
    ["a URL with a login", "https://user:pass@example.com/"],
    ["something that isn't a URL", "not a url"],
  ])("refuses %s", async (_label, url) => {
    await expect(real(url)).rejects.toThrow()
  })
})

describe("urlsIn", () => {
  it("ignores a reference link, which isn't an API", () => {
    expect(urlsIn("an app like https://airbnb.com or https://www.spotify.com/us/")).toEqual([])
  })

  it("keeps the URLs that look like an API call", () => {
    const text = "https://api.frankfurter.dev/latest and https://pokeapi.co/api/v2/pokemon/ditto and https://x.dev/data?id=1 and https://restcountries.com/v3.1/all"
    expect(urlsIn(text)).toEqual(["https://api.frankfurter.dev/latest", "https://pokeapi.co/api/v2/pokemon/ditto", "https://x.dev/data?id=1"])
  })

  it("keeps every URL when the message says it is an API, dropping trailing punctuation, duplicates and anything past three", () => {
    const text = "Use this API: https://catfact.ninja/fact, also (https://b.example/z). Again https://catfact.ninja/fact. http://c.example http://d.example"
    expect(urlsIn(text)).toEqual(["https://catfact.ninja/fact", "https://b.example/z", "http://c.example"])
  })

  it("finds none in plain text", () => expect(urlsIn("a habit tracker")).toEqual([]))
})

describe("probeUrls", () => {
  beforeEach(() => getMock.mockReset())

  it("calls a 2xx answer with data working", async () => {
    getMock.mockResolvedValue(json({ rates: { EUR: 0.9 } }))
    const [p] = await probeUrls(["https://api.example.com/latest"])
    expect(p.ok).toBe(true)
    expect(p.block).toContain('"EUR": 0.9')
  })

  it("refuses a URL that isn't HTTPS without making a request", async () => {
    const [p] = await probeUrls(["http://api.example.com/latest"])
    expect(p).toMatchObject({ ok: false, reason: expect.stringContaining("HTTPS") })
    expect(getMock).not.toHaveBeenCalled()
  })

  it.each([
    ["an error status", { status: 404, contentType: "application/json", truncated: false, body: '{"error":"no such page"}' }, "status 404"],
    ["an empty body", { status: 200, contentType: "application/json", truncated: false, body: "  " }, "empty"],
    ["a web page", { status: 200, contentType: "text/html; charset=utf-8", truncated: false, body: "<html></html>" }, "web page"],
  ])("calls %s not working, and says why", async (_label, res, why) => {
    getMock.mockResolvedValue(res)
    const [p] = await probeUrls(["https://api.example.com/x"])
    expect(p.ok).toBe(false)
    expect(p.reason).toContain(why)
  })

  it.each([401, 403])("takes a refusal (%i) as an API that wants a key, which an app can have, not as a broken one", async (status) => {
    getMock.mockResolvedValue({ status, contentType: "application/json", truncated: false, body: '{"error":"no key"}' })
    const [p] = await probeUrls(["https://api.example.com/x"])
    expect(p.ok).toBe(true)
    expect(p.block).toContain("needs a key")
    expect(await apiSamplesFor("use https://api.example.com/x", { workingOnly: true })).toContain("needs a key")
  })

  it("reports a refused or failing fetch in our words, never the raw error", async () => {
    getMock.mockRejectedValueOnce(new ProbeError("Only public internet addresses can be fetched."))
    expect((await probeUrls(["https://api.example.com/x"]))[0].reason).toBe("Only public internet addresses can be fetched.")

    getMock.mockRejectedValueOnce(new Error("secret internal detail"))
    const [p] = await probeUrls(["https://api.example.com/x"])
    expect(p.ok).toBe(false)
    expect(JSON.stringify(p)).not.toContain("secret internal detail")
  })
})

describe("samples for the model", () => {
  beforeEach(() => getMock.mockReset())

  it("shows the working APIs' real fields, with arrays cut to three items and long strings shortened", async () => {
    getMock.mockResolvedValue(json({ rates: { USD: 1.1 }, list: [1, 2, 3, 4, 5], long: "x".repeat(500) }))
    const out = await apiSamplesFor("convert with https://api.example.com/latest")
    expect(out).toContain('<api url="https://api.example.com/latest" status="200"')
    expect(out).toContain('"USD": 1.1')
    expect(out).not.toContain("4,")
    expect(out).not.toContain("x".repeat(200))
  })

  it("returns nothing, and makes no request, without an API URL", async () => {
    expect(await apiSamplesFor("a habit tracker")).toBe("")
    expect(getMock).not.toHaveBeenCalled()
  })

  it("keeps a broken API in an edit, so the coder asks, but leaves it out of a build", async () => {
    getMock.mockResolvedValueOnce(json({ error: "nope" }, 404)).mockResolvedValueOnce(json({ error: "nope" }, 404))
    const edit = await apiSamplesFor("https://api.example.com/x")
    expect(edit).toContain("Not working")
    expect(edit).toContain("ask the user")
    expect(await apiSamplesFor("https://api.example.com/x", { workingOnly: true })).toBe("")
  })

  it("lists only the working ones when asked for a build's samples", async () => {
    getMock.mockResolvedValueOnce(json({ ok: 1 })).mockResolvedValueOnce(json({}, 500))
    const out = await apiSamplesFor("API: https://a.example/good https://b.example/bad", { workingOnly: true })
    expect(out).toContain("https://a.example/good")
    expect(out).not.toContain("https://b.example/bad")
  })

  it("samplesBlock is empty when nothing worked", () => {
    expect(samplesBlock([{ url: "u", ok: false, reason: "r", block: "b" }])).toBe("")
  })
})

describe("live feeds", () => {
  const FEED = "wss://feed.example.com/btc"
  beforeEach(() => {
    getMock.mockReset()
    feedMock.mockReset()
  })

  it("finds one in a message, whatever the message calls it", () => expect(urlsIn(`show the price from ${FEED}.`)).toEqual([FEED]))

  it("shows its messages, and how to read a feed only when there is one", async () => {
    feedMock.mockResolvedValue(['{"s":"BTCUSDT","c":"1"}', "hello"])
    const block = await apiSamplesFor(FEED)
    expect(block).toContain(`<live-feed url="${FEED}" kind="WebSocket">\n{"s":"BTCUSDT","c":"1"}\nhello\n</live-feed>`)
    expect(block).toContain("useLiveFeed<Data, Message>")
    getMock.mockResolvedValue(json({ a: 1 }))
    expect(await apiSamplesFor("https://api.example.com/latest")).not.toContain("useLiveFeed")
  })

  it("takes server-sent events for a feed", async () => {
    getMock.mockResolvedValue({ status: 200, contentType: "text/event-stream", truncated: false, body: ':ok\n\ndata: {"title":"Cat"}\n\n' })
    expect((await probeUrls(["https://stream.example.com/changes"]))[0]).toMatchObject({ ok: true, feed: true, block: expect.stringContaining('kind="server-sent events">\n{"title":"Cat"}\n') })
  })

  it("asks for events when an answer has no end", async () => {
    getMock.mockImplementation(async (_url: string, accept?: string) => (accept ? { status: 200, contentType: "text/event-stream", truncated: false, body: "data: 1\n\n" } : { status: 200, contentType: "application/json", truncated: true, body: '{"n":1}\n{"n":2}' }))
    expect((await probeUrls(["https://stream.example.com/changes"]))[0]).toMatchObject({ ok: true, feed: true })
    getMock.mockImplementation(async (_url: string, accept?: string) => ({ ...json([1]), ...(accept ? { status: 406 } : { truncated: true }) }))
    const [large] = await probeUrls(["https://api.example.com/large"])
    expect(large).toMatchObject({ ok: true })
    expect(large.feed).toBeUndefined()
  })

  it("says that a silent one waits to be asked", async () => {
    feedMock.mockResolvedValue([])
    expect((await probeUrls([FEED]))[0]).toMatchObject({ ok: true, block: expect.stringContaining("subscribe message") })
  })

  it("refuses one that needs a key, which would ship in the app, and one that isn't secure", async () => {
    feedMock.mockResolvedValue(['{"error":"Unauthorized: API key is required"}'])
    const probes = await probeUrls([FEED, `${FEED}?token=abc`, "ws://feed.example.com/btc"])
    expect(probes.map((p) => p.ok)).toEqual([false, false, false])
    expect(probes[0].reason).toContain("needs a key")
    expect(probes[1].reason).toContain("needs a key")
    expect(feedMock).toHaveBeenCalledTimes(1)
  })

  it("passes on why one can't be reached", async () => {
    feedMock.mockRejectedValue(new ProbeError("Couldn't reach that address."))
    expect((await probeUrls([FEED]))[0]).toMatchObject({ ok: false, reason: "Couldn't reach that address." })
  })
})
