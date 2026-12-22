import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const bridge = vi.hoisted(() => {
  const posted: Record<string, unknown>[] = []
  return {
    posted,
    config: { appName: "Habit App", platform: "android" },
    handlers: {} as { openNotification?: (id: string) => void; permissionsChanged?: () => void },
    rpc: async (_method: string, args: Record<string, unknown>) => {
      posted.push(args)
      return true
    },
  }
})
vi.mock("../../bridge", () => bridge)

const { loadNotifications } = await import("../notifications")
const Notifications = loadNotifications()

const sent = (kind: string) => bridge.posted.filter((p) => p.kind === kind)
const listed = () => sent("scheduled").at(-1)?.items
const daily = { identifier: "a", content: { title: "Drink water" }, trigger: { type: "daily", hour: 20, minute: 0 } }

describe("preview notifications", () => {
  it("tells the host the app uses notifications as soon as it loads them, with nothing scheduled", () => {
    expect(listed()).toEqual([])
  })

  beforeEach(() => vi.useFakeTimers())
  afterEach(async () => {
    await Notifications.cancelAllScheduledNotificationsAsync()
    await vi.advanceTimersByTimeAsync(0)
    bridge.posted.length = 0
    vi.useRealTimers()
  })

  it("lists what is scheduled, and drops what is cancelled, without asking for permission", async () => {
    await Notifications.scheduleNotificationAsync(daily)
    await vi.advanceTimersByTimeAsync(0)
    expect(listed()).toEqual([expect.objectContaining({ id: "a", title: "Drink water", when: expect.stringContaining("daily at") })])
    expect(sent("permission")).toEqual([])
    expect(sent("notify")).toEqual([])
    await Notifications.cancelScheduledNotificationAsync("a")
    await vi.advanceTimersByTimeAsync(0)
    expect(listed()).toEqual([])
  })

  it("fires a daily one at its time, and again the next day", async () => {
    vi.setSystemTime(new Date(2026, 0, 5, 19, 59))
    await Notifications.requestPermissionsAsync()
    await Notifications.scheduleNotificationAsync(daily)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(sent("notify")).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(24 * 60 * 60_000)
    expect(sent("notify")).toHaveLength(2)
  })

  it("fires a one-off at its time, and a tap reaches the app", async () => {
    await Notifications.requestPermissionsAsync()
    const taps: string[] = []
    const sub = Notifications.addNotificationResponseReceivedListener((r) => taps.push(r.notification.request.identifier))
    await Notifications.scheduleNotificationAsync({ identifier: "once", content: { title: "Call" }, trigger: { type: "date", date: Date.now() + 60_000 } })
    await vi.advanceTimersByTimeAsync(59_000)
    expect(sent("notify")).toEqual([])
    await vi.advanceTimersByTimeAsync(1_000)
    expect(sent("notify")).toEqual([expect.objectContaining({ id: "once", text: "Call" })])
    expect(await Notifications.getAllScheduledNotificationsAsync()).toEqual([])
    bridge.handlers.openNotification?.("once")
    expect(taps).toEqual(["once"])
    sub.remove()
  })

  it("wakes the app when the person allows notifications beside the phone", async () => {
    const woken = vi.fn()
    vi.stubGlobal("document", { dispatchEvent: woken })
    bridge.handlers.permissionsChanged?.()
    vi.unstubAllGlobals()
    expect(woken).toHaveBeenCalledOnce()
    expect(await Notifications.getPermissionsAsync()).toMatchObject({ granted: true })
  })
})
