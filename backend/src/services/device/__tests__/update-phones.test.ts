import { afterEach, beforeEach, expect, it, vi } from "vitest"

// The project's files are what the database holds; each test edits them. Modules are the files themselves.
const state = vi.hoisted(() => ({ files: {} as Record<string, string> }))
vi.mock("@/db", async (orig) => ({
  ...(await orig<typeof import("@/db")>()),
  db: { select: () => ({ from: () => ({ where: () => ({ limit: async () => [{ name: "App", previewScreens: null }] }) }) }) },
}))
vi.mock("../../verify/workspace", () => ({ workspaceFromDoc: () => ({ files: state.files, packages: {} }) }))
vi.mock("../../agent/verify-glue", () => ({ withCurrentPlatform: <T>(w: T) => w }))
vi.mock("@/lib/app-project/with-backend", () => ({ withBackend: async (_: string, files: object) => ({ files }) }))
vi.mock("@/lib/packages/packages.service", () => ({ withPackageFiles: async (files: object) => files }))
vi.mock("../runtime/modules", () => ({ projectModules: (files: Record<string, string>) => ({ ...files }), missingImports: () => [] }))

import { catchUpPhone, getRuntimeModules, updatePhones } from "../device.service"
import { subscribe, type Phone, type PhoneMessage } from "../phones"

const v1 = { "app/index.tsx": "home v1", "stores/a.ts": "store v1" }

function phone(platform: Phone["platform"] = "android") {
  const got: PhoneMessage[] = []
  const p: Phone = { platform, send: (m) => got.push(m) }
  return { p, got }
}

let unsubscribe: (() => void)[] = []
beforeEach(() => {
  vi.useFakeTimers()
  state.files = { ...v1 }
})
afterEach(() => {
  unsubscribe.forEach((u) => u())
  unsubscribe = []
  vi.useRealTimers()
})

it("sends each loaded phone only what changed, once for a burst of edits, and nothing to one still loading", async () => {
  const { rev } = (await getRuntimeModules("p1", "android"))!
  const loaded = phone()
  loaded.p.rev = rev
  const loading = phone()
  unsubscribe.push(subscribe("p1", loaded.p), subscribe("p1", loading.p))

  state.files = { ...v1, "app/index.tsx": "home v2" }
  updatePhones("p1")
  state.files = { ...v1, "app/index.tsx": "home v3" }
  updatePhones("p1")
  await vi.advanceTimersByTimeAsync(500)

  expect(loaded.got).toEqual([{ type: "modules", rev: expect.any(String), changed: { "app/index.tsx": "home v3" }, removed: [] }])
  expect(loaded.p.rev).toBe((loaded.got[0] as { rev: string }).rev)
  expect(loading.got).toEqual([])
})

it("catches up a phone that was away, and reloads one whose revision this server never had", async () => {
  const { rev } = (await getRuntimeModules("p2", "ios"))!
  state.files = { ...v1, "stores/a.ts": "store v2" }

  const back = phone("ios")
  back.p.rev = rev
  await catchUpPhone("p2", back.p)
  expect(back.got).toEqual([{ type: "modules", rev: expect.any(String), changed: { "stores/a.ts": "store v2" }, removed: [] }])

  await catchUpPhone("p2", back.p)
  expect(back.got).toHaveLength(1)

  const stranger = phone("ios")
  stranger.p.rev = "from-before-a-restart"
  await catchUpPhone("p2", stranger.p)
  expect(stranger.got).toEqual([{ type: "reload" }])
  expect(stranger.p.rev).toBeUndefined()
})
