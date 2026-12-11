import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { generateWithCloudflare, ImageQuotaError, isCloudflareConfigured } from "../generate"

const jsonResponse = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })

beforeEach(() => {
  process.env.CLOUDFLARE_ACCOUNT_ID = "acct"
  process.env.CLOUDFLARE_WORKERS_AI_TOKEN = "tok"
})
afterEach(() => {
  vi.unstubAllGlobals()
  delete process.env.CLOUDFLARE_ACCOUNT_ID
  delete process.env.CLOUDFLARE_WORKERS_AI_TOKEN
})

describe("generateWithCloudflare", () => {
  it("decodes the base64 image Cloudflare returns", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { success: true, result: { image: Buffer.from("jpegbytes").toString("base64") } }))
    vi.stubGlobal("fetch", fetchMock)

    const bytes = await generateWithCloudflare("flat white, ceramic cup")
    expect(bytes.toString()).toBe("jpegbytes")
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe("https://api.cloudflare.com/client/v4/accounts/acct/ai/run/@cf/black-forest-labs/flux-1-schnell")
    expect(init.headers.Authorization).toBe("Bearer tok")
    expect(JSON.parse(init.body)).toEqual({ prompt: "flat white, ceramic cup", steps: 4 })
  })

  it("reports a used-up daily allowance as a quota error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(429, { errors: [{ code: 4006, message: "you have used up your daily free allocation of 10,000 neurons" }] })))
    await expect(generateWithCloudflare("x")).rejects.toBeInstanceOf(ImageQuotaError)
  })

  it("treats any other failure as an ordinary error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(500, { errors: [{ message: "boom" }] })))
    const err = await generateWithCloudflare("x").catch((e) => e)
    expect(err).toBeInstanceOf(Error)
    expect(err).not.toBeInstanceOf(ImageQuotaError)
    expect(err.message).toContain("500")
  })

  it("fails when the response has no image", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(200, { success: true, result: {} })))
    await expect(generateWithCloudflare("x")).rejects.toThrow("no image")
  })
})

describe("isCloudflareConfigured", () => {
  it("needs both the account and the token", () => {
    expect(isCloudflareConfigured()).toBe(true)
    delete process.env.CLOUDFLARE_WORKERS_AI_TOKEN
    expect(isCloudflareConfigured()).toBe(false)
  })
})
