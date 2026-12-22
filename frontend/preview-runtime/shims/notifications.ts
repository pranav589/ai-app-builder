// expo-notifications as the preview runs it: a real list of what is scheduled,
// which the host shows beside the phone. Nothing is delivered in the background:
// times are kept while the preview is open, and any of them can be played early
// from that list.

import { config, handlers, rpc } from "../bridge"

type Trigger = { type?: string; date?: Date | number | string; seconds?: number; hour?: number; minute?: number; weekday?: number; repeats?: boolean } | null | undefined
type Content = { title?: string | null; body?: string | null; data?: Record<string, unknown> }
type Scheduled = { identifier: string; content: Content; trigger: Trigger }
type Response = { actionIdentifier: string; notification: { date: number; request: Scheduled } }

const DEFAULT_ACTION = "expo.modules.notifications.actions.DEFAULT"
// Longer delays overflow setTimeout and would fire at once.
const MAX_DELAY = 2 ** 31 - 1
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

const scheduled = new Map<string, Scheduled>()
/** Kept after a one-off has left the list, so a later tap on its banner still knows what it was. */
const delivered = new Map<string, Scheduled>()
const timers = new Map<string, ReturnType<typeof setTimeout>>()
const responseListeners = new Set<(response: Response) => void>()
let lastResponse: Response | null = null
let status: "undetermined" | "granted" | "denied" = "undetermined"
let seq = 0

const permission = () => ({ status, granted: status === "granted", canAskAgain: status !== "denied", expires: "never" })

/** The host remembers what was allowed, so a reloaded app doesn't have to ask again, as on a phone. */
async function getPermissions() {
  if (status !== "granted" && (await rpc<boolean>("native", { kind: "permissionStatus", arg: "notifications" })) === true) status = "granted"
  return permission()
}

async function requestPermission() {
  if (status !== "granted") status = (await rpc<boolean>("native", { kind: "permission", arg: "notifications" })) ? "granted" : "denied"
  return permission()
}

const repeats = (trigger: Trigger) => !!trigger && trigger.date === undefined && (trigger.seconds === undefined || !!trigger.repeats)

/** When it next fires, in ms from now. */
function delayOf(trigger: Trigger): number {
  if (!trigger) return 0
  if (trigger.date !== undefined) return new Date(trigger.date).getTime() - Date.now()
  if (trigger.seconds !== undefined) return trigger.seconds * 1000
  const next = new Date()
  next.setHours(trigger.hour ?? 0, trigger.minute ?? 0, 0, 0)
  if (next.getTime() <= Date.now()) next.setDate(next.getDate() + 1)
  // The phone counts weekdays from 1 (Sunday).
  if (trigger.weekday) next.setDate(next.getDate() + ((trigger.weekday - 1 - next.getDay() + 7) % 7))
  return next.getTime() - Date.now()
}

function describe(trigger: Trigger): string {
  if (!trigger) return "now"
  if (trigger.date !== undefined) return new Date(trigger.date).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
  if (trigger.seconds !== undefined) return `${trigger.repeats ? "every" : "in"} ${trigger.seconds} seconds`
  const time = new Date(2000, 0, 1, trigger.hour ?? 0, trigger.minute ?? 0).toLocaleTimeString(undefined, { timeStyle: "short" })
  // The phone counts weekdays from 1 (Sunday).
  return trigger.weekday ? `${WEEKDAYS[trigger.weekday - 1]}s at ${time}` : `daily at ${time}`
}

let reporting = false
/** One message per burst of changes: an app re-scheduling its list makes many in a row. */
function report() {
  if (reporting) return
  reporting = true
  queueMicrotask(() => {
    reporting = false
    const items = [...scheduled.values()].map(({ identifier, content, trigger }) => ({ id: identifier, title: content.title ?? config.appName, body: content.body ?? "", when: describe(trigger) }))
    void rpc("native", { kind: "scheduled", items })
  })
}

function cancel(identifier: string) {
  clearTimeout(timers.get(identifier))
  timers.delete(identifier)
  if (scheduled.delete(identifier)) report()
}

function deliver(request: Scheduled) {
  delivered.set(request.identifier, request)
  if (status !== "granted") return
  void rpc("native", { kind: "notify", id: request.identifier, text: request.content.title ?? config.appName, arg: request.content.body ?? "" })
}

function arm(request: Scheduled) {
  const delay = delayOf(request.trigger)
  if (delay > MAX_DELAY) return
  timers.set(
    request.identifier,
    setTimeout(() => {
      if (repeats(request.trigger)) arm(request)
      else cancel(request.identifier)
      deliver(request)
    }, delay)
  )
}

async function schedule({ identifier = `n-${++seq}`, content, trigger }: { identifier?: string; content: Content; trigger: Trigger }) {
  cancel(identifier)
  const request: Scheduled = { identifier, content, trigger }
  if (!repeats(trigger) && delayOf(trigger) <= 0) {
    deliver(request)
    return identifier
  }
  scheduled.set(identifier, request)
  arm(request)
  report()
  return identifier
}

handlers.openNotification = (id) => {
  const request = scheduled.get(id) ?? delivered.get(id)
  if (!request) return
  const response: Response = { actionIdentifier: DEFAULT_ACTION, notification: { date: Date.now(), request } }
  lastResponse = response
  for (const listener of responseListeners) listener(response)
}

/** The host allowed notifications from its own panel: wake the app the way coming back from Settings does. */
handlers.permissionsChanged = () => {
  status = "granted"
  document.dispatchEvent(new Event("visibilitychange"))
}

/** What an app that imports expo-notifications gets. Reporting here tells the host this app uses them, and clears the previous run's list. */
export function loadNotifications() {
  report()
  return Notifications
}

const Notifications = {
  requestPermissionsAsync: requestPermission,
  getPermissionsAsync: getPermissions,
  setNotificationHandler: () => {},
  setNotificationChannelAsync: async () => null,
  scheduleNotificationAsync: schedule,
  cancelScheduledNotificationAsync: async (identifier: string) => cancel(identifier),
  cancelAllScheduledNotificationsAsync: async () => [...scheduled.keys()].forEach(cancel),
  getAllScheduledNotificationsAsync: async () => [...scheduled.values()],
  addNotificationReceivedListener: () => ({ remove() {} }),
  addNotificationResponseReceivedListener: (listener: (response: Response) => void) => {
    responseListeners.add(listener)
    return { remove: () => void responseListeners.delete(listener) }
  },
  removeNotificationSubscription: () => {},
  getBadgeCountAsync: async () => 0,
  setBadgeCountAsync: async () => true,
  getNotificationChannelsAsync: async () => [],
  getNotificationChannelAsync: async () => null,
  deleteNotificationChannelAsync: async () => {},
  getPresentedNotificationsAsync: async () => [],
  dismissNotificationAsync: async () => {},
  dismissAllNotificationsAsync: async () => {},
  getLastNotificationResponseAsync: async () => lastResponse,
  useLastNotificationResponse: () => null,
  getDevicePushTokenAsync: async () => ({ type: config.platform === "ios" ? "ios" : "android", data: "preview-device-token" }),
  addPushTokenListener: () => ({ remove() {} }),
  PermissionStatus: { GRANTED: "granted", DENIED: "denied", UNDETERMINED: "undetermined" },
  AndroidNotificationPriority: { MIN: "min", LOW: "low", DEFAULT: "default", HIGH: "high", MAX: "max" },
  DEFAULT_ACTION_IDENTIFIER: DEFAULT_ACTION,
  getExpoPushTokenAsync: async () => ({ data: "ExponentPushToken[preview]" }),
  AndroidImportance: { DEFAULT: 3, HIGH: 4, MAX: 5 },
  SchedulableTriggerInputTypes: { DATE: "date", TIME_INTERVAL: "timeInterval", DAILY: "daily", WEEKLY: "weekly", CALENDAR: "calendar" },
}
