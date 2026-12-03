import { beforeEach, describe, expect, it, vi } from "vitest"

const { lookup } = vi.hoisted(() => ({ lookup: vi.fn() }))
vi.mock("node:dns/promises", () => ({ default: { lookup } }))

const { assertPublicEnvTargets } = await import("../env-targets")

const PUBLIC = [{ address: "93.184.216.34", family: 4 }]
const ok = {
  DATABASE_URL: "postgres://u:p@db.example.com:5432/app",
  AUTH_URL: "https://auth.example.com",
  S3_ENDPOINT: "https://s3.example.com",
}

beforeEach(() => {
  lookup.mockReset()
  lookup.mockResolvedValue(PUBLIC)
})

describe("assertPublicEnvTargets", () => {
  it("accepts a normal CloudHike environment", async () => {
    await expect(assertPublicEnvTargets(ok)).resolves.toBeUndefined()
  })

  it("ignores keys that are absent", async () => {
    await expect(assertPublicEnvTargets({ S3_BUCKET: "bucket" })).resolves.toBeUndefined()
    expect(lookup).not.toHaveBeenCalled()
  })

  it.each([
    ["loopback", { AUTH_URL: "https://127.0.0.1" }],
    ["IPv6 loopback", { AUTH_URL: "https://[::1]" }],
    ["private range", { S3_ENDPOINT: "https://10.0.0.5" }],
    ["cloud metadata address", { AUTH_URL: "https://169.254.169.254/latest" }],
    ["private database host", { DATABASE_URL: "postgres://u:p@192.168.1.10:5432/app" }],
  ])("rejects a literal %s address", async (_name, patch) => {
    await expect(assertPublicEnvTargets({ ...ok, ...patch })).rejects.toThrow(/isn't allowed/)
  })

  it("rejects a name that resolves to a private address, even if only one record is private", async () => {
    lookup.mockResolvedValue([...PUBLIC, { address: "10.1.2.3", family: 4 }])
    await expect(assertPublicEnvTargets({ AUTH_URL: "https://rebind.example.com" })).rejects.toThrow(/AUTH_URL/)
  })

  it("rejects a name that does not resolve", async () => {
    lookup.mockRejectedValue(new Error("ENOTFOUND"))
    await expect(assertPublicEnvTargets({ S3_ENDPOINT: "https://nowhere.example.com" })).rejects.toThrow(/S3_ENDPOINT/)
  })

  it.each([
    ["plain http for auth", { AUTH_URL: "http://auth.example.com" }],
    ["a non-URL", { S3_ENDPOINT: "not a url" }],
    ["a file URL", { AUTH_URL: "file:///etc/passwd" }],
    ["a web URL as the database", { DATABASE_URL: "https://db.example.com" }],
  ])("rejects %s", async (_name, patch) => {
    await expect(assertPublicEnvTargets({ ...ok, ...patch })).rejects.toThrow(/isn't allowed/)
  })

  it.each(["host", "hostaddr"])("rejects a Postgres URL whose ?%s= swaps the host for another", async (param) => {
    await expect(assertPublicEnvTargets({ DATABASE_URL: `postgres://u:p@db.example.com/app?${param}=127.0.0.1` })).rejects.toThrow(/DATABASE_URL/)
  })

  it("checks DIRECT_URL as well", async () => {
    await expect(assertPublicEnvTargets({ ...ok, DIRECT_URL: "postgres://u:p@127.0.0.1/app" })).rejects.toThrow(/DIRECT_URL/)
  })

  it("reuses a recent answer instead of resolving again", async () => {
    const env = { AUTH_URL: "https://cached.example.com" }
    await assertPublicEnvTargets(env)
    await assertPublicEnvTargets(env)
    expect(lookup).toHaveBeenCalledTimes(1)
  })
})
