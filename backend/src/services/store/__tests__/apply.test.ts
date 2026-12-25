import { describe, expect, it } from "vitest"

import { applyStoreSettings, type StoreAppConfig } from "../apply"

const base = JSON.stringify({
  expo: { name: "Notes", slug: "notes", plugins: ["expo-router", "expo-image-picker", ["expo-location", { isAndroidBackgroundLocationEnabled: false }]] },
})
const none: StoreAppConfig = { displayName: null, hasIcon: false, hasSplash: false, splashBackground: null, permissionText: {}, hasGoogleServices: false }
const expoOf = (json: string) => JSON.parse(json).expo

describe("applyStoreSettings", () => {
  it("changes nothing that wasn't set", () => {
    expect(expoOf(applyStoreSettings(base, none))).toEqual(expoOf(base))
  })

  it("sets the home-screen name and points the icon at the exported file", () => {
    const expo = expoOf(applyStoreSettings(base, { ...none, displayName: "  Pocket Notes ", hasIcon: true }))
    expect(expo.name).toBe("Pocket Notes")
    expect(expo.icon).toBe("./assets/store/icon.png")
  })

  it("puts each permission text on the plugin that asks for it, keeping that plugin's other options", () => {
    const expo = expoOf(applyStoreSettings(base, { ...none, permissionText: { photos: "Pick a cover photo.", location: "Find notes near you." } }))
    expect(expo.plugins).toContainEqual(["expo-image-picker", { photosPermission: "Pick a cover photo." }])
    expect(expo.plugins).toContainEqual(["expo-location", { isAndroidBackgroundLocationEnabled: false, locationWhenInUsePermission: "Find notes near you." }])
  })

  it("ignores a text for a permission the app doesn't use, so it never adds a plugin", () => {
    const expo = expoOf(applyStoreSettings(base, { ...none, permissionText: { faceId: "Unlock with Face ID." } }))
    expect(expo.plugins).toEqual(expoOf(base).plugins)
  })

  it("sets the splash image and colour through the splash-screen plugin, once", () => {
    const withSplash = JSON.stringify({ expo: { plugins: [["expo-splash-screen", { backgroundColor: "#000000" }]] } })
    const expo = expoOf(applyStoreSettings(withSplash, { ...none, hasSplash: true, splashBackground: "#1A1A2E" }))
    expect(expo.plugins).toEqual([["expo-splash-screen", { image: "./assets/store/splash.png", backgroundColor: "#1A1A2E" }]])
  })

  it("points Android at the exported google-services.json, keeping the other android settings", () => {
    const withAndroid = JSON.stringify({ expo: { android: { package: "com.asha.photos" } } })
    expect(expoOf(applyStoreSettings(withAndroid, { ...none, hasGoogleServices: true })).android).toEqual({ package: "com.asha.photos", googleServicesFile: "./google-services.json" })
  })

  it("leaves app.json alone when it isn't valid JSON", () => {
    expect(applyStoreSettings("{oops", { ...none, hasIcon: true })).toBe("{oops")
  })
})
