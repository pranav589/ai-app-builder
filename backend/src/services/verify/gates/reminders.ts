// A screen that offers reminders must be in an app that schedules them. Generated screens often had the switch and the
// time but never the call, which looks finished and silently never fires.
//
// Only an *added* miss blocks a file, like the other policy rules, so an app built before it keeps editing normally.

import { NOTIFICATIONS_PATH } from "@app/shared/app-project/notifications"
import type { Diagnostic, Workspace } from "@app/shared/verify/types"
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

export function reminderDiagnostics(file: string, code: string, scheduled: boolean, before?: string): Diagnostic[] {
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
  if (scheduled || !isUiFile(file) || !offersReminders(code) || (before !== undefined && offersReminders(before))) return []
  return [
    {
      gate: "policy",
      code: "reminder_not_scheduled",
      severity: "error",
      file,
      message: `This offers reminders, but nothing in the app schedules any, so none would ever fire. If they are about a collection's records, give that collection a "reminder" rule in the manifest. If they are alerts about live data, schedule them in the screen the app opens on, from the forecast already fetched: useReminders("alerts", on ? upcoming.map((h) => ({ id: h.time, title: "...", when: { at: h.time } })) : [], { loading: isLoading }). If it is one setting for the whole app, call useReminders("daily", on ? [{ id: "daily", title: "...", when: { daily: time } }] : []) from "@/notifications" here. If the app shouldn't remind anyone, remove the control.`,
    },
  ]
}
