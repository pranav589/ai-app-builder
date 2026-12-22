// What a phone says about itself when it reports an error, so the person (and the repair prompt) can tell "only on a
// small phone" or "only at a large text size" from a bug that happens everywhere.

export type DeviceInfo = {
  /** The window in points, not the screen. */
  width: number
  height: number
  /** 1 at the default text size; above 1.15 reads as "large text". */
  fontScale: number
  osVersion: string | null
  model: string | null
}

/** What a connected phone reports about itself: enough to draw the preview as that phone. */
export type PhoneInfo = DeviceInfo & {
  platform: "ios" | "android"
  /** The status bar and the home indicator or navigation bar, in points. */
  insets: { top: number; bottom: number }
}

/** "360×800 Android 14, large text": what to show next to an error and what to tell the repair model. */
export function describeDevice(platform: "ios" | "android" | null, d: DeviceInfo): string {
  const os = platform === "ios" ? "iOS" : platform === "android" ? "Android" : "phone"
  const text = d.fontScale >= 1.15 ? ", large text" : d.fontScale <= 0.9 ? ", small text" : ""
  return `${d.width}×${d.height} ${os}${d.osVersion ? ` ${d.osVersion}` : ""}${text}`
}
