// The reminders module ("notifications/index.tsx"), a platform file like the kits but optional: shared/app-project/prune.ts
// drops it, and expo-notifications, from a project nothing imports it in. Screens say which reminders their records call
// for and the module makes the phone match, so no screen ever keeps a notification id.

import { NOTIFICATIONS_PATH } from "@app/shared/app-project/notifications"

export { NOTIFICATIONS_PATH }

export const NOTIFICATIONS_SOURCE = `// Platform module: reminders that fire on the phone, with no server. Import, never rewrite.
import Constants from "expo-constants"
import * as Notifications from "expo-notifications"
import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { Alert, AppState, Linking, Platform } from "react-native"

// #region props
/** When a reminder fires. at: once, an ISO date and time. daily/weekly times are "HH:mm" on the phone's clock; weekdays are 0 (Sunday) to 6, as Date.getDay(). */
export type ReminderWhen = { at: string } | { daily: string } | { weekly: number[]; time: string }
/** One reminder. id is the record's id (or a fixed name for an app-wide reminder), so changing the record replaces it. */
export type Reminder = { id: string; title: string; body?: string; when: ReminderWhen }
/**
 * For useReminders(group, reminders, options), which keeps the phone's reminders for this group equal to the list ([] clears it).
 * loading: the records aren't here yet, so change nothing. partial: more pages exist, so never cancel. onOpen: the reminder was tapped.
 * cancelAllReminders() removes every group's, for sign-out.
 * scheduleNotice(id, notice) shows or schedules a Notice (the same id replaces it); cancelNotice(id) takes it back (a timer was paused).
 * Both useReminders and scheduleNotice ask for permission themselves the first time something needs it.
 */
export type ReminderOptions = { loading?: boolean; partial?: boolean; onOpen?: (id: string) => void }
/** A one-off notification about something the app just did or is timing (a timer, a finished download). seconds from now; left out, it shows at once. */
export type Notice = { title: string; body?: string; seconds?: number }
/** "denied" can only be changed in the phone's Settings: openSettings(). request() asks and resolves true when allowed. */
export type NotificationPermission = { status: "undetermined" | "granted" | "denied"; request: () => Promise<boolean>; openSettings: () => void }
// #endregion props

const CHANNEL = "reminders"
// iOS keeps at most 64 pending notifications per app; the rest are dropped silently.
const MAX_PENDING = 60
// Expo Go keeps one install for every project, so ids name the app.
const PREFIX = (Constants.expoConfig?.slug ?? "app") + ":"
// The Tendril app also holds every project: a tap has to open the one the notification came from. Unset in a published app.
const project = Constants.expoConfig?.extra?.deviceProject

// Without this the phone shows nothing while the app is open.
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
})

const warn = (what: string, e: unknown) => console.warn("[notifications] " + what, e)

let status: NotificationPermission["status"] = "undetermined"
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
const read = () => status

function publish(permission: { granted?: boolean; canAskAgain?: boolean }) {
  const next = permission.granted ? "granted" : permission.canAskAgain === false ? "denied" : "undetermined"
  if (next === status) return
  status = next
  listeners.forEach((listener) => listener())
}

async function refresh() {
  try {
    publish(await Notifications.getPermissionsAsync())
  } catch (e) {
    warn("could not read the permission", e)
  }
}

// A channel only says how notifications look and sound, and Expo Go's channel calls crash natively, so failing to
// make one must never stop the permission prompt or the scheduling.
async function ensureChannel() {
  if (Platform.OS !== "android") return
  try {
    await Notifications.setNotificationChannelAsync(CHANNEL, { name: "Notifications", importance: Notifications.AndroidImportance.HIGH })
  } catch (e) {
    warn("could not create the channel", e)
  }
}

const openSettings = () => void Linking.openSettings()

// Faster than anyone can answer a prompt, so none was shown.
const NO_PROMPT_MS = 400

async function request(): Promise<boolean> {
  // Android 13 only shows the permission prompt once a channel exists.
  await ensureChannel()
  const started = Date.now()
  try {
    publish(await Notifications.requestPermissionsAsync())
  } catch (e) {
    warn("could not ask for permission", e)
  }
  // Once notifications are blocked the phone answers "no" without asking, and a switch would just flip back for no visible reason.
  if (status !== "granted" && Date.now() - started < NO_PROMPT_MS) {
    // Expo Go and the Tendril app hold the permission for every project opened in them.
    const holder = project ? "the app you are previewing in" : "this app"
    Alert.alert("Notifications are off", "Your phone is blocking notifications from " + holder + ". Allow them in Settings to get them.", [
      { text: "Not now", style: "cancel" },
      { text: "Open Settings", onPress: openSettings },
    ])
  }
  return status === "granted"
}

// Asked by the module itself at most once per run, so someone who says "not now" isn't asked on every change.
let asked = false
async function ensurePermission(): Promise<boolean> {
  await refresh()
  if (status !== "granted" && !asked) {
    asked = true
    await request()
  }
  return status === "granted"
}

export function useNotificationPermission(): NotificationPermission {
  const current = useSyncExternalStore(subscribe, read, read)
  const foreground = useForegroundCount()
  // Coming back to the app: Settings may have changed it.
  useEffect(() => {
    void refresh()
  }, [foreground])
  return { status: current, request, openSettings }
}

/** How often the app has come back to the screen since this mounted. */
export function useForegroundCount(): number {
  const [count, setCount] = useState(0)
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") setCount((n) => n + 1)
    })
    return () => sub.remove()
  }, [])
  return count
}

// ------------------------------------------------------------ scheduling

type Planned = { identifier: string; title: string; body: string; trigger: Notifications.SchedulableNotificationTriggerInput; next: number; id: string; sig: string }

/** "20:00", "8:05" or "8:05 PM". */
function parseTime(time: string) {
  const match = /^(\\d{1,2}):([0-5]\\d)\\s*(am|pm)?$/i.exec(time.trim())
  if (!match) return null
  const half = match[3]?.toLowerCase()
  const shown = Number(match[1])
  if (half ? shown < 1 || shown > 12 : shown > 23) return null
  return { hour: half ? (shown % 12) + (half === "pm" ? 12 : 0) : shown, minute: Number(match[2]) }
}

const DAY_NAMES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"]

type RecordRule = { time?: string; days?: string; date?: string; minutesBefore?: number | string; on?: string; skip?: string; title?: string; body?: string }

/** The reminders a collection's records call for, by its "reminder" rule. The root layout calls this; screens don't need to. */
export function recordReminders(records: { id: string }[], rule: RecordRule): Reminder[] {
  return records.flatMap((record): Reminder[] => {
    const value = (field: string | undefined): unknown => (field ? (record as Record<string, unknown>)[field] : undefined)
    if ((rule.on && !value(rule.on)) || value(rule.skip)) return []
    const fill = (text: string) => text.replace(/\\{(\\w+)\\}/g, (_, field: string) => String(value(field) ?? "")).trim()
    const content = { title: fill(rule.title ?? "") || "Reminder", ...(rule.body ? { body: fill(rule.body) } : {}) }
    if (rule.date) {
      const at = Date.parse(String(value(rule.date) ?? ""))
      const before = typeof rule.minutesBefore === "string" ? Number(value(rule.minutesBefore)) || 0 : (rule.minutesBefore ?? 0)
      return Number.isNaN(at) ? [] : [{ id: record.id, ...content, when: { at: new Date(at - before * 60000).toISOString() } }]
    }
    // "1,3,5" or "Mon, Wed, Fri". No days picked means every day: the reminder is on, so it must not silently never fire.
    const days = (String(value(rule.days) ?? "").toLowerCase().match(/[0-6]|sun|mon|tue|wed|thu|fri|sat/g) ?? []).map((d) => (/\\d/.test(d) ? Number(d) : DAY_NAMES.indexOf(d)))
    const times = String(value(rule.time) ?? "").split(",").map((t) => t.trim()).filter(Boolean)
    return times.map((time, i) => ({ id: i ? record.id + "#" + i : record.id, ...content, when: days.length ? { weekly: days, time } : { daily: time } }))
  })
}

/** The notifications one reminder stands for; none when it's in the past or its time can't be read. */
function plan(group: string, reminder: Reminder): Planned[] {
  const { id, title, body = "", when } = reminder
  const one = (slot: string, trigger: Notifications.SchedulableNotificationTriggerInput, next: number): Planned => ({
    identifier: PREFIX + group + ":" + id + ":" + slot,
    id,
    title,
    body,
    trigger,
    next,
    sig: JSON.stringify([title, body, when]),
  })
  const channelId = CHANNEL
  if ("at" in when) {
    const date = new Date(when.at)
    return date.getTime() > Date.now() ? [one("once", { type: Notifications.SchedulableTriggerInputTypes.DATE, date, channelId }, date.getTime())] : []
  }
  if ("daily" in when) {
    const time = parseTime(when.daily)
    return time ? [one("daily", { type: Notifications.SchedulableTriggerInputTypes.DAILY, ...time, channelId }, 0)] : []
  }
  const time = parseTime(when.time)
  if (!time) return []
  return [...new Set(when.weekly)]
    .filter((day) => Number.isInteger(day) && day >= 0 && day <= 6)
    .map((day) => one("w" + day, { type: Notifications.SchedulableTriggerInputTypes.WEEKLY, weekday: day + 1, ...time, channelId }, 0))
}

async function sync(group: string, reminders: Reminder[], partial: boolean) {
  const pending = (await Notifications.getAllScheduledNotificationsAsync()).filter((n) => n.identifier.startsWith(PREFIX))
  const mine = PREFIX + group + ":"
  const others = pending.filter((n) => !n.identifier.startsWith(mine)).length
  // Repeating ones first, then the soonest: the rest wait until the app is opened again.
  const wanted = reminders
    .flatMap((reminder) => plan(group, reminder))
    .sort((a, b) => a.next - b.next)
    .slice(0, Math.max(0, MAX_PENDING - others))
  const existing = new Map(pending.filter((n) => n.identifier.startsWith(mine)).map((n) => [n.identifier, n.content.data?.sig]))
  if (!partial) {
    const keep = new Set(wanted.map((w) => w.identifier))
    for (const identifier of existing.keys()) if (!keep.has(identifier)) await Notifications.cancelScheduledNotificationAsync(identifier)
  }
  const changed = wanted.filter((w) => existing.get(w.identifier) !== w.sig)
  if (changed.length) await ensureChannel()
  for (const w of changed) {
    try {
      await Notifications.scheduleNotificationAsync({
        identifier: w.identifier,
        content: { title: w.title, body: w.body, data: { group, id: w.id.split("#")[0], sig: w.sig, project } },
        trigger: w.trigger,
      })
    } catch (e) {
      // One the phone refuses must not stop the rest.
      warn("could not schedule " + w.identifier, e)
    }
  }
}

// One change at a time, or two screens would each see the same pending list and schedule twice.
let queue: Promise<unknown> = Promise.resolve()
const inTurn = (work: () => Promise<unknown>) => (queue = queue.then(work).catch((e) => warn("could not update the schedule", e)))

export async function cancelAllReminders(): Promise<void> {
  await inTurn(async () => {
    for (const n of await Notifications.getAllScheduledNotificationsAsync()) {
      if (n.identifier.startsWith(PREFIX)) await Notifications.cancelScheduledNotificationAsync(n.identifier)
    }
  })
}

const NOTICE = PREFIX + "~notice:"

export async function scheduleNotice(id: string, { title, body = "", seconds = 0 }: Notice): Promise<void> {
  if (!(await ensurePermission())) return
  await inTurn(async () => {
    await ensureChannel()
    await Notifications.scheduleNotificationAsync({
      identifier: NOTICE + id,
      content: { title, body, data: { project } },
      trigger: seconds >= 1 ? { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: Math.round(seconds), channelId: CHANNEL } : { channelId: CHANNEL },
    })
  })
}

export async function cancelNotice(id: string): Promise<void> {
  await inTurn(() => Notifications.cancelScheduledNotificationAsync(NOTICE + id))
}

// Each tap is acted on once, however many screens listen and however often they mount.
const opened = new Set<string>()

export function useReminders(group: string, reminders: Reminder[], options: ReminderOptions = {}): void {
  const { loading = false, partial = false, onOpen } = options
  const permission = useNotificationPermission().status
  // Reminders that fired meanwhile leave room for more.
  const foreground = useForegroundCount()
  const wanted = JSON.stringify(reminders)
  const onOpenRef = useRef(onOpen)

  useEffect(() => {
    onOpenRef.current = onOpen
  })

  // Someone who just set a reminder expects it to fire, whether or not the screen asked. What was there when the app
  // opened (sample records) or arrived with another page isn't their doing, so it never prompts.
  const before = useRef<{ keys: Set<string>; partial: boolean } | null>(null)
  useEffect(() => {
    if (loading) return
    const keys = new Set((JSON.parse(wanted) as Reminder[]).map((r) => JSON.stringify([r.id, r.when])))
    const last = before.current
    before.current = { keys, partial }
    if (last && !last.partial && [...keys].some((key) => !last.keys.has(key))) void ensurePermission()
  }, [wanted, loading, partial])

  useEffect(() => {
    if (loading || permission !== "granted") return
    void inTurn(() => sync(group, JSON.parse(wanted) as Reminder[], partial))
  }, [group, wanted, loading, partial, permission, foreground])

  useEffect(() => {
    const open = (response: Notifications.NotificationResponse | null) => {
      const request = response?.notification.request
      if (!response || !request || request.content.data?.group !== group || !request.identifier.startsWith(PREFIX)) return
      const tap = request.identifier + "@" + response.notification.date
      if (opened.has(tap) || !onOpenRef.current) return
      opened.add(tap)
      onOpenRef.current(String(request.content.data.id))
    }
    // The tap that started the app happened before anything was listening.
    Notifications.getLastNotificationResponseAsync().then(open, () => {})
    const sub = Notifications.addNotificationResponseReceivedListener(open)
    return () => sub.remove()
  }, [group])
}
`
