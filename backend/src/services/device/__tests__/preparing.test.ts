import { afterEach, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({ live: false, bundles: [] as (() => void)[], files: {} as Record<string, string> }))
vi.mock("@/db", async (orig) => ({
  ...(await orig<typeof import("@/db")>()),
  db: {
    select: (cols?: object) => ({
      from: () => ({ where: () => ({ limit: async () => (cols ? [{ currentVersion: 1, previewScreens: { v: 2, screens: [{ id: "a", state: "ready" }], files: m.files } }] : []) }) }),
    }),
  },
}))
vi.mock("../hot", async () => {
  const { leaveQueue } = await import("../queue")
  return {
    isLive: () => m.live,
    isWarm: () => false,
    hasRoomFor: () => true,
    wasReleased: () => false,
    clearReleased: () => {},
    markWarm: () => {},
    touchLive: () => {},
    isFollowed: () => true,
    // Like the real one: taking the slot leaves the line, before anything is awaited.
    ensureMetro: async (id: string) => {
      leaveQueue(id)
      m.live = true
      return 1234
    },
    LivePreviewUnavailableError: class extends Error {},
  }
})
vi.mock("../manifest", () => ({ devBundleUrl: (_base: string, platform: string) => platform, usesReactCompiler: () => false }))

import { getDeviceBuildStatus } from "../device.service"

afterEach(() => vi.unstubAllGlobals())

it("says which phones a starting live preview hasn't compiled for yet, until it has", async () => {
  vi.stubGlobal("fetch", () => new Promise((resolve) => m.bundles.push(() => resolve(new Response("ok")))))
  const preparing = async () => ((await getDeviceBuildStatus("u1", "p1")) as { preparing?: string[] }).preparing

  await getDeviceBuildStatus("u1", "p1")
  expect(await preparing()).toEqual(["android", "ios"])
  await vi.waitFor(() => expect(m.bundles).toHaveLength(1))
  m.bundles[0]()
  await vi.waitFor(() => expect(m.bundles).toHaveLength(2))
  expect(await preparing()).toEqual(["ios"])
  m.bundles[1]()
  await vi.waitFor(async () => expect(await preparing()).toBeUndefined())
})

it("sends only an app Expo Go can't run to the Tendril app", async () => {
  const url = async () => ((await getDeviceBuildStatus("u1", "p1")) as { tendrilAppUrl?: string }).tendrilAppUrl
  expect(await url()).toBeUndefined()
  m.files = { "components/player.tsx": `import { useAudioPlayer } from "expo-audio"\n` }
  expect(await url()).toMatch(/^http:\/\/.+\/api\/device\/p1\/open$/)
})
