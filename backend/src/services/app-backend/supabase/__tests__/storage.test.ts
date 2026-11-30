import { afterEach, describe, expect, it, vi } from "vitest"
import { parseUpload } from "../../uploads"
import { ensureBucket, readFile, uploadFile } from "../storage"

const env = { SUPABASE_URL: "https://ref.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "svc" }
const png = `data:image/png;base64,${Buffer.from("png-bytes").toString("base64")}`

afterEach(() => vi.unstubAllGlobals())

describe("supabase storage", () => {
  it("uploads with the service key and answers the served url", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }))
    vi.stubGlobal("fetch", fetchMock)
    const { url } = await uploadFile(env, png, (k) => `https://builder/files/${k}`)
    const [target, init] = fetchMock.mock.calls[0]
    expect(target).toMatch(/^https:\/\/ref\.supabase\.co\/storage\/v1\/object\/uploads\/uploads\/\d{4}-\d{2}\/[0-9a-f-]{36}\.png$/)
    expect(init.headers).toMatchObject({ authorization: "Bearer svc", "content-type": "image/png" })
    expect(url).toMatch(/^https:\/\/builder\/files\/uploads\//)
  })

  it("reads a stored file, 404s a missing one and refuses keys it never issued", async () => {
    const key = parseUpload(png).key
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response("abc", { status: 200 })).mockResolvedValueOnce(new Response("{}", { status: 404 })))
    const file = await readFile(env, key)
    expect(file.type).toBe("image/png")
    expect(Buffer.from(file.body).toString()).toBe("abc")
    await expect(readFile(env, key)).rejects.toMatchObject({ status: 404 })
    await expect(readFile(env, "../secret")).rejects.toMatchObject({ status: 404 })
  })

  it("accepts a bucket that already exists but fails on other errors", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response('{"error":"Duplicate"}', { status: 409 })))
    await expect(ensureBucket(env)).resolves.toBeUndefined()
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response("boom", { status: 500 })))
    await expect(ensureBucket(env)).rejects.toThrow(/bucket setup failed/)
  })
})
