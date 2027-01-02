import { describe, expect, it } from "vitest"

import {
  appJsonPlugins,
  checkStoreReadiness,
  isAscAppId,
  isPlayTrack,
  permissionsNeeded,
  readPngInfo,
  submitBlockers,
  validateBundleId,
} from "../store-readiness"

/** The first 26 bytes of a PNG: signature, IHDR length and type, width, height, bit depth, colour type. */
function pngHeader(width: number, height: number, colorType: number) {
  const b = new Uint8Array(33)
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
  new DataView(b.buffer).setUint32(16, width)
  new DataView(b.buffer).setUint32(20, height)
  b[24] = 8
  b[25] = colorType
  return b
}

describe("appJsonPlugins", () => {
  it("reads plain names and [name, options] entries", () => {
    const json = JSON.stringify({ expo: { plugins: ["expo-router", ["expo-location", { x: 1 }]] } })
    expect(appJsonPlugins(json)).toEqual(["expo-router", "expo-location"])
  })

  it("is empty for broken JSON or no plugins", () => {
    expect(appJsonPlugins("{")).toEqual([])
    expect(appJsonPlugins("{}")).toEqual([])
  })
})

describe("permissionsNeeded", () => {
  it("lists photos and camera for the image picker, and nothing for plugins without a text", () => {
    expect(permissionsNeeded(["expo-image-picker", "expo-notifications"]).map((p) => p.id)).toEqual(["photos", "camera"])
  })
})

describe("readPngInfo", () => {
  it("reads size and alpha from the header", () => {
    expect(readPngInfo(pngHeader(1024, 1024, 6))).toEqual({ width: 1024, height: 1024, hasAlpha: true })
    expect(readPngInfo(pngHeader(512, 300, 2))).toEqual({ width: 512, height: 300, hasAlpha: false })
  })

  it("returns null for anything that isn't a PNG", () => {
    expect(readPngInfo(new Uint8Array([0xff, 0xd8, 0xff]))).toBeNull()
    expect(readPngInfo(new TextEncoder().encode("not an image at all, just some text"))).toBeNull()
  })
})

describe("validateBundleId", () => {
  it("accepts reverse-domain IDs", () => {
    expect(validateBundleId("com.pranav.notes")).toBeUndefined()
    expect(validateBundleId("io.tendril.App2")).toBeUndefined()
  })

  it("refuses one part, hyphens, and parts starting with a digit", () => {
    expect(validateBundleId("notes")).toBeDefined()
    expect(validateBundleId("com.my-app.notes")).toBeDefined()
    expect(validateBundleId("com.2fast.app")).toBeDefined()
  })
})

describe("checkStoreReadiness", () => {
  const ready = { hasIcon: true, privacyUrl: "https://x.dev/privacy", bundleId: "com.pranav.notes", plugins: ["expo-router"], permissionText: {}, files: {}, collections: [] }

  it("has nothing to say about a complete setup", () => {
    expect(checkStoreReadiness(ready)).toEqual([])
  })

  it("warns about a missing icon, privacy URL and the placeholder bundle ID", () => {
    const ids = checkStoreReadiness({ ...ready, hasIcon: false, privacyUrl: null, bundleId: "com.anything.notes" }).map((i) => i.id)
    expect(ids).toEqual(["icon", "privacy", "bundleId"])
  })

  it("asks for a text for each permission the app uses that has none", () => {
    const files = { "app/index.tsx": "import * as ImagePicker from 'expo-image-picker'" }
    const items = checkStoreReadiness({ ...ready, files, plugins: ["expo-image-picker"], permissionText: { photos: "Pick a profile photo." } })
    expect(items.map((i) => i.id)).toEqual(["permission:camera"])
  })

  it("for an app with push, asks for a direct Supabase backend and the Firebase file, and never blocks a submission", () => {
    expect(checkStoreReadiness({ ...ready, push: { firebase: true, sent: true } })).toEqual([])
    const items = checkStoreReadiness({ ...ready, push: { firebase: false, sent: false } })
    expect(items.map((i) => i.id)).toEqual(["pushBackend", "pushFirebase"])
    expect(submitBlockers(items)).toEqual([])
  })
})

describe("source checks", () => {
  const base = { hasIcon: true, privacyUrl: "https://x.dev/privacy", bundleId: "com.pranav.notes", plugins: [] as string[], permissionText: {}, collections: [] }
  const ids = (files: Record<string, string>, extra: Partial<Parameters<typeof checkStoreReadiness>[0]> = {}) =>
    checkStoreReadiness({ ...base, files, ...extra }).map((i) => i.id)
  const account = { "hooks/useAuth.ts": "export function useAuth() { return { deleteAccount() {} } }" }

  it("blocks an app with accounts whose screens never call deleteAccount", () => {
    const items = checkStoreReadiness({ ...base, files: { ...account, "app/profile.tsx": "<Text>Hi</Text>" } })
    expect(submitBlockers(items).map((i) => i.id)).toEqual(["deleteAccount"])
    expect(ids({ ...account, "app/profile.tsx": "const { deleteAccount, signOut } = useAuth()" })).toEqual([])
  })

  it("warns, without blocking, when nobody can sign out", () => {
    const items = checkStoreReadiness({ ...base, files: { ...account, "app/profile.tsx": "deleteAccount()" } })
    expect(items.map((i) => i.id)).toEqual(["signOut"])
    expect(submitBlockers(items)).toEqual([])
  })

  it("leaves apps without accounts alone", () => {
    expect(ids({ "app/index.tsx": "<Text>Hi</Text>" })).toEqual([])
  })

  it("warns about buttons with empty handlers", () => {
    expect(ids({ "app/index.tsx": "<Pressable onPress={() => {}} />" })).toEqual(["deadButtons"])
    expect(ids({ "app/index.tsx": "<Pressable onPress={ async () => undefined } />" })).toEqual(["deadButtons"])
    expect(ids({ "app/index.tsx": "<Pressable onPress={() => router.back()} />" })).toEqual([])
  })

  it("asks for report and block where people see each other's content", () => {
    const shared = [{ name: "posts", label: "Posts", fields: [], seed: [], access: "shared" as const }]
    const files = { ...account, "app/profile.tsx": "deleteAccount(); signOut()" }
    expect(ids(files, { collections: shared })).toEqual(["ugcModeration"])
    expect(ids({ ...files, "app/feed.tsx": "<Text>Report post</Text>" }, { collections: shared })).toEqual([])
    expect(ids(files, { collections: [{ ...shared[0], access: "private" as const }] })).toEqual([])
  })

  it("flags a permission plugin no screen uses, and a used package app.json doesn't declare", () => {
    expect(ids({ "app/index.tsx": "import * as Location from 'expo-location'" }, { plugins: [] })).toEqual(["missingPlugin:expo-location"])
    expect(ids({ "app/index.tsx": "<Text />" }, { plugins: ["expo-location"], permissionText: { location: "Find cafés." } })).toEqual(["unusedPlugin:expo-location"])
  })
})

describe("store submission", () => {
  it("blocks on the privacy URL, icon and placeholder bundle ID, not on permission texts", () => {
    const items = checkStoreReadiness({ hasIcon: false, privacyUrl: null, bundleId: "com.anything.notes", plugins: ["expo-image-picker"], permissionText: {}, files: {}, collections: [] })
    expect(items.some((i) => i.id.startsWith("permission:"))).toBe(true)
    expect(submitBlockers(items).map((i) => i.id).sort()).toEqual(["bundleId", "icon", "privacy"])
  })

  it("knows the Play tracks and the App Store Connect app ID shape", () => {
    expect(["internal", "alpha", "beta", "production"].every(isPlayTrack)).toBe(true)
    expect(isPlayTrack("nightly")).toBe(false)
    expect(isAscAppId("1234567890")).toBe(true)
    expect(isAscAppId("12a4")).toBe(false)
    expect(isAscAppId("")).toBe(false)
  })
})
