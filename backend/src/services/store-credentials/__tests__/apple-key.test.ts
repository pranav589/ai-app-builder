import { generateKeyPairSync, verify } from "node:crypto"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ascToken, checkAppleKey, parseAppleKey } from "../apple-key"

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" })
const p8 = privateKey.export({ type: "pkcs8", format: "pem" }).toString()
const input = { keyId: "abc123defg", issuerId: "69A6DE7E-0000-47E3-E053-5B8C7C11A4D1", p8 }

afterEach(() => vi.unstubAllGlobals())

describe("parseAppleKey", () => {
  it("normalises a valid team key", () => {
    expect(parseAppleKey(input)).toEqual({ keyId: "ABC123DEFG", issuerId: "69a6de7e-0000-47e3-e053-5b8c7c11a4d1", p8: p8.trim() + "\n" })
  })

  it("refuses a bad key id, issuer id, or key file", () => {
    expect(() => parseAppleKey({ ...input, keyId: "short" })).toThrow(/key ID/)
    expect(() => parseAppleKey({ ...input, issuerId: "nope" })).toThrow(/issuer ID/)
    expect(() => parseAppleKey({ ...input, p8: "not a key" })).toThrow(/\.p8/)
    const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString()
    expect(() => parseAppleKey({ ...input, p8: rsa })).toThrow(/\.p8/)
  })
})

describe("ascToken", () => {
  it("signs an ES256 JWT for App Store Connect that verifies with the key", () => {
    const key = parseAppleKey(input)
    const [h, p, sig] = ascToken(key, 1_000).split(".")
    expect(JSON.parse(Buffer.from(h, "base64url").toString())).toEqual({ alg: "ES256", typ: "JWT", kid: "ABC123DEFG" })
    expect(JSON.parse(Buffer.from(p, "base64url").toString())).toEqual({ iss: key.issuerId, iat: 1_000, exp: 1_900, aud: "appstoreconnect-v1" })
    const ok = verify("sha256", Buffer.from(`${h}.${p}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(sig, "base64url"))
    expect(ok).toBe(true)
  })
})

describe("checkAppleKey", () => {
  const key = parseAppleKey(input)

  it("lists one app with the key's token", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }))
    vi.stubGlobal("fetch", fetchMock)
    await checkAppleKey(key)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe("https://api.appstoreconnect.apple.com/v1/apps?limit=1")
    expect((init.headers as Record<string, string>).authorization).toMatch(/^Bearer ey/)
  })

  it("explains a refused or under-privileged key", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 401 })))
    await expect(checkAppleKey(key)).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/refused/) })
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 403 })))
    await expect(checkAppleKey(key)).rejects.toMatchObject({ message: expect.stringMatching(/Admin/) })
  })
})
