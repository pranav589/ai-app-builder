import { describe, expect, it } from "vitest"
import { defaultDevice, deviceMetrics, profileFromPhone } from "../devices"

const phone = { platform: "android" as const, width: 411, height: 914, insets: { top: 36, bottom: 24 }, fontScale: 1.15, osVersion: "14", model: "Pixel 8" }

describe("profileFromPhone", () => {
  it("is the phone's own size, insets and text size, named after its model", () => {
    const d = profileFromPhone(phone)
    expect(d).toMatchObject({ label: "Pixel 8", platform: "android", width: 411, height: 914, insets: { top: 36, bottom: 24 }, homeIndicator: true })
    expect(deviceMetrics(d)).toEqual({ width: 411, height: 914, insets: { top: 36, bottom: 24 }, fontScale: 1.15 })
  })

  it("tells a 3-button Android and a home-button iPhone from a gesture phone", () => {
    expect(profileFromPhone({ ...phone, insets: { top: 24, bottom: 48 }, model: null })).toMatchObject({ label: "Your phone", homeIndicator: false })
    expect(profileFromPhone({ ...phone, platform: "ios", insets: { top: 20, bottom: 0 } }).homeIndicator).toBe(false)
    expect(profileFromPhone({ ...phone, platform: "ios", insets: { top: 59, bottom: 34 } }).homeIndicator).toBe(true)
  })

  it("lets the large-text switch win over the phone's text size, and leaves stock phones alone", () => {
    expect(deviceMetrics(profileFromPhone(phone), true).fontScale).toBe(1.3)
    expect(deviceMetrics(defaultDevice("ios")).fontScale).toBe(1)
  })
})
