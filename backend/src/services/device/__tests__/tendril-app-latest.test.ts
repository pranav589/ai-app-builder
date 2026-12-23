import { beforeEach, expect, it, vi } from "vitest"

const getRelease = vi.fn()
vi.mock("@/lib/storage", async (original) => ({
  ...(await original<typeof import("@/lib/storage")>()),
  getRelease: (key: string) => getRelease(key),
  signedReleaseUrl: async (key: string) => `https://files.test/${key}?signed`,
}))

import { TENDRIL_APP, tendrilAppKey, tendrilAppLatest, tendrilAppMetaKey } from "../tendril-app"

beforeEach(() => getRelease.mockReset())

it("offers the build projects ask for, with the checksum written when it was uploaded", async () => {
  getRelease.mockResolvedValue(Buffer.from(JSON.stringify({ sha256: "ab12" })))
  expect(await tendrilAppLatest()).toEqual({ version: TENDRIL_APP.version, sha256: "ab12", url: `https://files.test/${tendrilAppKey()}?signed` })
  expect(getRelease).toHaveBeenCalledWith(tendrilAppMetaKey())
})

it("offers nothing until that build is uploaded", async () => {
  getRelease.mockResolvedValue(null)
  expect(await tendrilAppLatest()).toBeNull()
})

it("keeps the checksum file next to the build", () => {
  expect(tendrilAppMetaKey()).toBe(tendrilAppKey().replace(/\.apk$/, ".json"))
})
