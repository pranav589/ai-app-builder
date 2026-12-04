import { describe, expect, it } from "vitest"

import { nativeConfigHash } from "../native-hash"

const pkg = (deps: Record<string, string>) => JSON.stringify({ name: "app", dependencies: deps })
const app = (expo: Record<string, unknown>) => JSON.stringify({ expo })
const base = { name: "Notes", plugins: ["expo-router"], ios: { bundleIdentifier: "com.a.notes" } }

describe("nativeConfigHash", () => {
  it("is the same across a version bump, a new EAS project id and key order", () => {
    const a = nativeConfigHash(pkg({ expo: "~58.0.0", react: "19" }), app({ ...base, version: "1.0.0" }))
    const b = nativeConfigHash(pkg({ react: "19", expo: "~58.0.0" }), app({ version: "1.2.0", extra: { eas: { projectId: "x" } }, ...base }))
    expect(a).toBe(b)
  })

  it("changes when a native dependency is added", () => {
    const a = nativeConfigHash(pkg({ expo: "~58.0.0" }), app(base))
    expect(nativeConfigHash(pkg({ expo: "~58.0.0", "expo-camera": "~58.0.1" }), app(base))).not.toBe(a)
  })

  it("changes when native config changes: a plugin, the icon or the home-screen name", () => {
    const a = nativeConfigHash(pkg({}), app(base))
    expect(nativeConfigHash(pkg({}), app({ ...base, plugins: ["expo-router", "expo-location"] }))).not.toBe(a)
    expect(nativeConfigHash(pkg({}), app({ ...base, icon: "./assets/store/icon.png" }))).not.toBe(a)
    expect(nativeConfigHash(pkg({}), app({ ...base, name: "Pocket Notes" }))).not.toBe(a)
  })

  it("doesn't throw on broken JSON", () => {
    expect(nativeConfigHash("{", "nope")).toMatch(/^[0-9a-f]{64}$/)
  })
})
