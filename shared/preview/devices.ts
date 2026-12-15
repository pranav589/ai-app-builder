// The phones the preview can pretend to be. The host sizes the frame from a profile and the
// frame's shims (insets, Platform, StatusBar, PixelRatio) read the same numbers, so a layout
// that overflows or hides under a bar here does on that phone too.

import type { PhoneInfo } from "./device-info"
import type { DeviceMetrics } from "./protocol"

export type DeviceProfile = {
  id: string
  label: string
  platform: "ios" | "android"
  width: number
  height: number
  insets: { top: number; bottom: number }
  /** Whether the phone draws a home indicator over the app (not on a home-button iPhone or 3-button Android). */
  homeIndicator: boolean
  /** A real phone's own text size; the stock profiles leave it out and follow the large-text toggle. */
  fontScale?: number
}

export const PHONE_DEVICE_ID = "my-phone"

/** The phone that is connected to the project, as a profile the preview can pretend to be. */
export function profileFromPhone(p: PhoneInfo): DeviceProfile {
  return {
    id: PHONE_DEVICE_ID,
    label: p.model ?? "Your phone",
    platform: p.platform,
    width: p.width,
    height: p.height,
    insets: p.insets,
    // iOS draws the indicator whenever there is a bottom inset; an Android navigation bar of 3 buttons is about 48dp, gestures about 24.
    homeIndicator: p.platform === "ios" ? p.insets.bottom > 0 : p.insets.bottom <= 32,
    fontScale: p.fontScale,
  }
}

// Sizes are the CSS viewport in points/dp; insets are the typical status bar and home indicator or navigation bar heights.
export const DEVICES: DeviceProfile[] = [
  { id: "iphone-se", label: "iPhone SE", platform: "ios", width: 375, height: 667, insets: { top: 20, bottom: 0 }, homeIndicator: false },
  { id: "iphone-16e", label: "iPhone 16e", platform: "ios", width: 390, height: 844, insets: { top: 47, bottom: 34 }, homeIndicator: true },
  { id: "iphone-16", label: "iPhone 16", platform: "ios", width: 393, height: 852, insets: { top: 59, bottom: 34 }, homeIndicator: true },
  { id: "iphone-17", label: "iPhone 17", platform: "ios", width: 402, height: 874, insets: { top: 62, bottom: 34 }, homeIndicator: true },
  { id: "iphone-air", label: "iPhone Air", platform: "ios", width: 420, height: 912, insets: { top: 62, bottom: 34 }, homeIndicator: true },
  { id: "iphone-17-pro-max", label: "iPhone 17 Pro Max", platform: "ios", width: 440, height: 956, insets: { top: 62, bottom: 34 }, homeIndicator: true },
  { id: "android-small", label: "Small Android (3-button)", platform: "android", width: 360, height: 800, insets: { top: 24, bottom: 48 }, homeIndicator: false },
  { id: "galaxy-s25", label: "Galaxy S25", platform: "android", width: 360, height: 780, insets: { top: 32, bottom: 24 }, homeIndicator: true },
  { id: "pixel-10", label: "Pixel 10", platform: "android", width: 412, height: 923, insets: { top: 36, bottom: 24 }, homeIndicator: true },
  { id: "galaxy-s25-ultra", label: "Galaxy S25 Ultra", platform: "android", width: 412, height: 915, insets: { top: 32, bottom: 24 }, homeIndicator: true },
]

export const LARGE_TEXT_SCALE = 1.3

const DEFAULTS = { ios: "iphone-17", android: "pixel-10" } as const

export const defaultDevice = (platform: "ios" | "android"): DeviceProfile => DEVICES.find((d) => d.id === DEFAULTS[platform]) ?? DEVICES[0]

export const devicesFor = (platform: "ios" | "android") => DEVICES.filter((d) => d.platform === platform)

export const deviceMetrics = (d: DeviceProfile, largeText = false): DeviceMetrics => ({
  width: d.width,
  height: d.height,
  insets: d.insets,
  fontScale: largeText ? LARGE_TEXT_SCALE : (d.fontScale ?? 1),
})
