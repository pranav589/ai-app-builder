// A screen that offers reminders must be in an app that schedules them. Generated screens often had the switch and the
// time but never the call, which looks finished and silently never fires.
//
// Only an *added* miss blocks a file, like the other policy rules, so an app built before it keeps editing normally.

import { NOTIFICATIONS_PATH } from "@app/shared/app-project/notifications"
import { homeScreenId } from "@app/shared/manifest/compile"
import type { Diagnostic, Workspace } from "@app/shared/verify/types"
import { alertSettings } from "../../app-project/settings-layer"
import { isUiFile } from "./data-boundary"

const SCHEDULES = /\b(useReminders|scheduleNotice)\s*\(/
const OFFERS = [/\buseNotificationPermission\s*\(/, /<Toggle\b[^<]*?\blabel=\{?["'`][^"'`]*\b(remind|alert|notif)/i]

const offersReminders = (code: string) => OFFERS.some((re) => re.test(code))

// useReminders("daily", [{ ... }]): a list written out in the call is there from the moment the screen opens, and the
// module only asks for permission when a reminder appears afterwards (so sample records never prompt at launch). Such a
// reminder never asks, so it never fires.
const ALWAYS_ON = /\buseReminders\s*\(\s*[^,()]+,\s*\[\s*\{/

/** Whether anything schedules, including the root layout, which does it for collections with a reminder rule. An app may also still call expo-notifications itself. */
export const schedulesReminders = (ws: Workspace) =>
  Object.entries(ws.files).some(([path, code]) => path !== NOTIFICATIONS_PATH && (SCHEDULES.test(code) || code.includes("scheduleNotificationAsync(")))

/** Whether a file is the screen the app opens on. */
const opensOn = (ws: Workspace, file: string) => file.startsWith("app/") && file.endsWith(`/${homeScreenId(ws.files["app/index.tsx"])}.tsx`)
const openingBuilt = (ws: Workspace) => Object.keys(ws.files).some((f) => opensOn(ws, f))

/**
 * An app with live data and an alert switch in its settings must schedule that alert where the app opens. Screens are
 * built one by one: the first one left it out, and the settings screen, unable to add it there, dropped the switch.
 */
export function owedAlertDiagnostics(ws: Workspace, file: string, scheduled: boolean, before?: string): Diagnostic[] {
  if (scheduled || before !== undefined || !opensOn(ws, file)) return []
  const alerts = alertSettings(ws.files)
  if (!alerts.length || !Object.entries(ws.files).some(([p, code]) => p.startsWith("hooks/") && /\bfetch\s*\(/.test(code))) return []
  const name = alerts[0]
  return [
    {
      gate: "policy",
      code: "alert_not_scheduled",
      severity: "error",
      file,
      message: `The settings have a "${name}" switch, and this is the screen the app opens on, so the alert is scheduled here, from the forecast this screen already reads: useReminders("${name}", settings.${name} ? starts.map((h) => ({ id: String(h.time), title: "...", when: { at: h.at } })) : [], { loading: isLoading }) from "@/notifications", where starts holds only the first time of each run of times that cross the alert's threshold (six wet hours are one alert), still ahead of now, taken from the whole forecast the API returned and not just the hours shown on screen, and at is a real moment as an ISO string with its zone, worked out in the hook: an API's "2026-12-31T14:00" is the place's own time, or UTC, never the phone's, so new Date() on it alone is hours off (with timezone=auto subtract the answer's utc_offset_seconds). To warn before something, make at earlier (30 minutes unless they said) and compare that with now. A banner on the screen is not an alert: it must reach the person with the app closed. The settings screen only saves the switch.`,
    },
  ]
}

export function reminderDiagnostics(ws: Workspace, file: string, code: string, scheduled: boolean, before?: string): Diagnostic[] {
  if (ALWAYS_ON.test(code) && !(before !== undefined && ALWAYS_ON.test(before)))
    return [
      {
        gate: "policy",
        code: "reminder_always_on",
        severity: "error",
        file,
        message: `This reminder is on from the moment the screen opens, so the phone is never asked for permission and it never fires. Give it a Toggle (and a TimeField if the time can change) saved in a stored setting that starts off, and pass the list only while it is on: useReminders("daily", settings.reminderOn ? [{ id: "daily", title: "...", when: { daily: settings.reminderTime } }] : []). Turning it on asks for permission.`,
      },
    ]
  // The screen that owes this alert isn't built yet and will be held to it (owedAlertDiagnostics).
  if (alertSettings(ws.files).some((name) => code.includes(name)) && !openingBuilt(ws)) return []
  if (scheduled || !isUiFile(file) || !offersReminders(code) || (before !== undefined && offersReminders(before))) return []
  return [
    {
      gate: "policy",
      code: "reminder_not_scheduled",
      severity: "error",
      file,
      message: `This offers reminders, but nothing in the app schedules any, so none would ever fire. If they are about a collection's records, give that collection a "reminder" rule in the manifest. If they are alerts about live data, schedule them in the screen the app opens on, from the whole forecast already fetched, one for the start of each run of times that cross the threshold: useReminders("alerts", on ? starts.map((h) => ({ id: h.at, title: "...", when: { at: h.at } })) : [], { loading: isLoading }). If it is one setting for the whole app, call useReminders("daily", on ? [{ id: "daily", title: "...", when: { daily: time } }] : []) from "@/notifications" here. Remove the control only if neither the person nor the plan asked for it.`,
    },
  ]
}
