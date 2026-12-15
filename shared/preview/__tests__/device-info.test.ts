import { describe, expect, it } from "vitest"
import { describeDevice } from "../device-info"

const phone = { width: 360, height: 800, fontScale: 1, osVersion: "14", model: null }

describe("describeDevice", () => {
  it("names the window, the platform and the system version", () => {
    expect(describeDevice("android", phone)).toBe("360×800 Android 14")
    expect(describeDevice("ios", { ...phone, osVersion: "18.1" })).toBe("360×800 iOS 18.1")
  })

  it("says so when the text size is not the default", () => {
    expect(describeDevice("android", { ...phone, fontScale: 1.3 })).toBe("360×800 Android 14, large text")
    expect(describeDevice("android", { ...phone, fontScale: 0.85 })).toBe("360×800 Android 14, small text")
    expect(describeDevice("android", { ...phone, fontScale: 1.1 })).toBe("360×800 Android 14")
  })

  it("copes with an unknown platform and version", () => {
    expect(describeDevice(null, { ...phone, osVersion: null })).toBe("360×800 phone")
  })
})
