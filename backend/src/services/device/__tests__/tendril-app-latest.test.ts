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

it("builds the app for the newest release, with its packages and its version", async () => {
  const { setReleasedPackages } = await import("@/lib/native-releases/catalog")
  setReleasedPackages({ "toastify-react-native": { version: "7.0.0", since: TENDRIL_APP.version + 1 } })
  try {
    const { tendrilAppConfig, tendrilAppVersion } = await import("../tendril-app")
    expect(tendrilAppVersion()).toBe(TENDRIL_APP.version + 1)
    expect(JSON.parse(tendrilAppConfig()["package.json"]).dependencies["toastify-react-native"]).toBe("7.0.0")
    expect(JSON.parse(tendrilAppConfig()["app.json"]).expo.android.versionCode).toBe(TENDRIL_APP.version + 1)
    expect(tendrilAppKey()).toContain(`-${TENDRIL_APP.version + 1}.apk`)
  } finally {
    setReleasedPackages({})
  }
})
