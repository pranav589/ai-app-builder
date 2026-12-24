import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { generateImage, ImageQuotaError, isImageGenerationConfigured } from "../generate"

const jsonResponse = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
const cloudflareOk = () => jsonResponse(200, { success: true, result: { image: Buffer.from("cloudflare").toString("base64") } })
const gatewayOk = () => jsonResponse(200, { data: [{ b64_json: Buffer.from("gateway").toString("base64") }] })
const quotaHit = () => jsonResponse(429, { errors: [{ code: 4006, message: "you have used up your daily free allocation of 10,000 neurons" }] })
const hostOf = (call: unknown[]) => new URL(String(call[0])).host
// The gateway's price list is read after a gateway image (its replies carry no cost); these count only image requests.
const imageCalls = (fetchMock: ReturnType<typeof vi.fn>) => fetchMock.mock.calls.filter((c) => !String(c[0]).endsWith("/models"))

function useCloudflare() {
  process.env.CLOUDFLARE_ACCOUNT_ID = "acct"
  process.env.CLOUDFLARE_WORKERS_AI_TOKEN = "tok"
}
function useGateway() {
  process.env.AI_API_KEY = "gw-key"
  process.env.AI_BASE_URL = "https://gateway.test/v1"
}

beforeEach(() => {
  for (const k of ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_WORKERS_AI_TOKEN", "AI_API_KEY", "AI_BASE_URL", "IMAGE_MODEL"]) delete process.env[k]
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe("generateImage with Cloudflare only", () => {
  beforeEach(useCloudflare)

  it("decodes the base64 image Cloudflare returns", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { success: true, result: { image: Buffer.from("jpegbytes").toString("base64") } }))
    vi.stubGlobal("fetch", fetchMock)

    const { bytes, paid, costInr } = await generateImage("flat white, ceramic cup")
    expect(bytes.toString()).toBe("jpegbytes")
    expect(paid).toBe(false)
    expect(costInr).toBe(0)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe("https://api.cloudflare.com/client/v4/accounts/acct/ai/run/@cf/black-forest-labs/flux-1-schnell")
    expect(init.headers.Authorization).toBe("Bearer tok")
    expect(JSON.parse(init.body)).toEqual({ prompt: "flat white, ceramic cup", steps: 4 })
  })

  it("reports a used-up daily allowance as a quota error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(quotaHit()))
    await expect(generateImage("x")).rejects.toBeInstanceOf(ImageQuotaError)
  })

  it("treats any other failure as an ordinary error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(500, { errors: [{ message: "boom" }] })))
    const err = await generateImage("x").catch((e) => e)
    expect(err).toBeInstanceOf(Error)
    expect(err).not.toBeInstanceOf(ImageQuotaError)
    expect(err.message).toContain("500")
  })

  it("fails when the response has no image", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(200, { success: true, result: {} })))
    await expect(generateImage("x")).rejects.toThrow("no image")
  })
})

describe("generateImage with the gateway", () => {
  beforeEach(useGateway)

  it("asks the gateway for a 1024 image and decodes the base64 it returns", async () => {
    const fetchMock = vi.fn().mockResolvedValue(gatewayOk())
    vi.stubGlobal("fetch", fetchMock)

    expect((await generateImage("flat white")).bytes.toString()).toBe("gateway")
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe("https://gateway.test/v1/images/generations")
    expect(init.headers.Authorization).toBe("Bearer gw-key")
    expect(JSON.parse(init.body)).toEqual({ model: "recraft/recraft-v4.1-flash-v2", prompt: "flat white", n: 1, size: "1024x1024" })
  })

  it("uses the model named in IMAGE_MODEL", async () => {
    process.env.IMAGE_MODEL = "black-forest-labs/flux.2-klein-4b"
    const fetchMock = vi.fn().mockResolvedValue(gatewayOk())
    vi.stubGlobal("fetch", fetchMock)
    await generateImage("x")
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).model).toBe("black-forest-labs/flux.2-klein-4b")
  })

  it("fails when the gateway refuses or returns no image", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(403, { error: { message: "not available in your region" } })))
    await expect(generateImage("x")).rejects.toThrow("403")
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(200, { data: [] })))
    await expect(generateImage("x")).rejects.toThrow("no image")
  })
})

describe("what a gateway image costs", () => {
  beforeEach(useGateway)
  const priced = (model: string, matrix: object) => (url: string) =>
    Promise.resolve(url.endsWith("/models") ? jsonResponse(200, { data: [{ id: model, exchange_rate: 90, image_cost_matrix: JSON.stringify(matrix) }] }) : gatewayOk())

  it("prices a flat-rate model from the gateway's price list, in rupees", async () => {
    process.env.IMAGE_MODEL = "test/flat-model"
    vi.stubGlobal("fetch", vi.fn(priced("test/flat-model", { formula: "flat", per_image_usd: 0.01 })))
    expect((await generateImage("x")).costInr).toBeCloseTo(0.9)
  })

  it("prices a size-based model for a 1024 image", async () => {
    process.env.IMAGE_MODEL = "test/wh-model"
    vi.stubGlobal("fetch", vi.fn(priced("test/wh-model", { formula: "wh", base_usd: 0.014, w_div: 1024, h_div: 1024 })))
    expect((await generateImage("x")).costInr).toBeCloseTo(1.26)
  })

  it("is still a paid photo when its price can't be read, with no cost recorded", async () => {
    process.env.IMAGE_MODEL = "test/unlisted-model"
    vi.stubGlobal("fetch", vi.fn(priced("test/other-model", { formula: "flat", per_image_usd: 0.01 })))
    const { paid, costInr } = await generateImage("x")
    expect(paid).toBe(true)
    expect(costInr).toBe(0)
  })
})

describe("generateImage with both providers", () => {
  beforeEach(() => {
    useCloudflare()
    useGateway()
  })

  it("tries Cloudflare first outside production and falls back to the gateway", async () => {
    vi.stubEnv("NODE_ENV", "development")
    const fetchMock = vi.fn().mockResolvedValueOnce(quotaHit()).mockResolvedValueOnce(gatewayOk())
    vi.stubGlobal("fetch", fetchMock)

    expect((await generateImage("x")).bytes.toString()).toBe("gateway")
    expect(imageCalls(fetchMock).map(hostOf)).toEqual(["api.cloudflare.com", "gateway.test"])
  })

  it("tries the gateway first in production and falls back to Cloudflare", async () => {
    vi.stubEnv("NODE_ENV", "production")
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse(500, {})).mockResolvedValueOnce(cloudflareOk())
    vi.stubGlobal("fetch", fetchMock)

    expect((await generateImage("x")).bytes.toString()).toBe("cloudflare")
    expect(imageCalls(fetchMock).map(hostOf)).toEqual(["gateway.test", "api.cloudflare.com"])
  })

  it("does not touch the second provider when the first one works", async () => {
    vi.stubEnv("NODE_ENV", "production")
    const fetchMock = vi.fn().mockResolvedValue(gatewayOk())
    vi.stubGlobal("fetch", fetchMock)

    await generateImage("x")
    expect(imageCalls(fetchMock)).toHaveLength(1)
  })

  it("reports the real failure, not the quota, when the other provider broke for another reason", async () => {
    vi.stubEnv("NODE_ENV", "production")
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(jsonResponse(500, {})).mockResolvedValueOnce(quotaHit()))
    const err = await generateImage("x").catch((e) => e)
    expect(err).not.toBeInstanceOf(ImageQuotaError)
    expect(err.message).toContain("Gateway")
  })
})

describe("isImageGenerationConfigured", () => {
  it("needs a complete provider: Cloudflare's account and token, or the gateway's key and URL", () => {
    expect(isImageGenerationConfigured()).toBe(false)
    process.env.CLOUDFLARE_ACCOUNT_ID = "acct"
    expect(isImageGenerationConfigured()).toBe(false)
    process.env.CLOUDFLARE_WORKERS_AI_TOKEN = "tok"
    expect(isImageGenerationConfigured()).toBe(true)
    delete process.env.CLOUDFLARE_WORKERS_AI_TOKEN
    useGateway()
    expect(isImageGenerationConfigured()).toBe(true)
  })
})
