import { generateKeyPairSync, verify } from "node:crypto"
import { afterEach, describe, expect, it, vi } from "vitest"
import { checkServiceAccount, parseServiceAccount } from "../google-key"

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString()
const keyFile = { type: "service_account", client_email: "uploader@app.iam.gserviceaccount.com", private_key: pem, project_id: "app" }

afterEach(() => vi.unstubAllGlobals())

describe("parseServiceAccount", () => {
  it("reads a service-account key file", () => {
    const sa = parseServiceAccount(JSON.stringify(keyFile))
    expect(sa.clientEmail).toBe(keyFile.client_email)
    expect(JSON.parse(sa.json)).toEqual(keyFile)
  })

  it("refuses other JSON, broken JSON, and an unreadable key", () => {
    expect(() => parseServiceAccount("{")).toThrow(/service-account key file/)
    expect(() => parseServiceAccount(JSON.stringify({ ...keyFile, type: "authorized_user" }))).toThrow(/isn't a service-account key/)
    expect(() => parseServiceAccount(JSON.stringify({ ...keyFile, private_key: "nope" }))).toThrow(/private_key/)
  })
})

describe("checkServiceAccount", () => {
  const sa = parseServiceAccount(JSON.stringify(keyFile))

  it("exchanges a signed RS256 assertion for a Play-scoped token", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }))
    vi.stubGlobal("fetch", fetchMock)
    await checkServiceAccount(sa)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe("https://oauth2.googleapis.com/token")
    const form = init.body as URLSearchParams
    expect(form.get("grant_type")).toBe("urn:ietf:params:oauth:grant-type:jwt-bearer")
    const [h, p, sig] = form.get("assertion")!.split(".")
    const claims = JSON.parse(Buffer.from(p, "base64url").toString())
    expect(claims).toMatchObject({ iss: keyFile.client_email, scope: "https://www.googleapis.com/auth/androidpublisher", aud: "https://oauth2.googleapis.com/token" })
    expect(verify("sha256", Buffer.from(`${h}.${p}`), publicKey, Buffer.from(sig, "base64url"))).toBe(true)
  })

  it("explains a key Google refuses", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response('{"error":"invalid_grant"}', { status: 400 })))
    await expect(checkServiceAccount(sa)).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/refused/) })
  })
})
