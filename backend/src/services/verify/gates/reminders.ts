// A screen that offers reminders must be in an app that schedules them. Generated screens often had the switch and the
// time but never the call, which looks finished and silently never fires.
//
// Only an *added* miss blocks a file, like the other policy rules, so an app built before it keeps editing normally.

import { NOTIFICATIONS_PATH } from "@app/shared/app-project/notifications"
import type { Diagnostic, Workspace } from "@app/shared/verify/types"
import { isUiFile } from "./data-boundary"

const SCHEDULES = /\b(useReminders|scheduleNotice)\s*\(/
const OFFERS = [/\buseNotificationPermission\s*\(/, /<Toggle\b[^<]*?\blabel=\{?["'`][^"'`]*\bremind/i]

const offersReminders = (code: string) => OFFERS.some((re) => re.test(code))

/** Whether anything schedules, including the root layout, which does it for collections with a reminder rule. An app may also still call expo-notifications itself. */
export const schedulesReminders = (ws: Workspace) =>
  Object.entries(ws.files).some(([path, code]) => path !== NOTIFICATIONS_PATH && (SCHEDULES.test(code) || code.includes("scheduleNotificationAsync(")))

export function reminderDiagnostics(file: string, code: string, scheduled: boolean, before?: string): Diagnostic[] {
  if (scheduled || !isUiFile(file) || !offersReminders(code) || (before !== undefined && offersReminders(before))) return []
  return [
    {
      gate: "policy",
      code: "reminder_not_scheduled",
      severity: "error",
      file,
      message: `This offers reminders, but nothing in the app schedules any, so none would ever fire. If they are about a collection's records, give that collection a "reminder" rule in the manifest. If it is one setting for the whole app, call useReminders("daily", on ? [{ id: "daily", title: "...", when: { daily: time } }] : []) from "@/notifications" here. If the app shouldn't remind anyone, remove the control.`,
    },
  ]
}
