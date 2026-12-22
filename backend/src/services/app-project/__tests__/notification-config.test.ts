import { describe, expect, it } from "vitest"
import { NOTIFICATION_ICON_PATH, notificationConfig } from "@/lib/app-project/notification-config"

const appJson = (plugins: unknown[]) => JSON.stringify({ expo: { name: "A", plugins } })
const uses = { "notifications/index.tsx": `import * as Notifications from "expo-notifications"\n` }
const pluginsOf = (text: string | undefined) => JSON.parse(text ?? "{}").expo.plugins

describe("notificationConfig", () => {
  it("leaves an app without notifications alone", () => {
    const before = appJson(["expo-router"])
    expect(notificationConfig({ "app.json": before }, undefined)).toEqual({ appJson: before, binaries: {} })
  })

  it("adds the bell and local-only options, keeping the ones already set", () => {
    const out = notificationConfig({ ...uses, "app.json": appJson(["expo-router", ["expo-notifications", { color: "#123456" }]]) }, undefined)
    expect(pluginsOf(out.appJson)).toEqual(["expo-router", ["expo-notifications", { icon: "./" + NOTIFICATION_ICON_PATH, enableRemoteNotifications: false, color: "#123456" }]])
    expect(out.binaries[NOTIFICATION_ICON_PATH].subarray(1, 4).toString()).toBe("PNG")
  })
})
