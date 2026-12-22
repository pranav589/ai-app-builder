"use client"

import * as React from "react"
import { Bell } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"

export type ScheduledReminder = { id: string; title: string; body: string; when: string }
export type PreviewNotifications = {
  reminders: ScheduledReminder[]
  /** Whether the person allowed this app to send notifications. */
  allowed: boolean
  allow: () => void
  show: (reminder: ScheduledReminder) => void
}

/** In the toolbar under the phone, for any app that uses notifications: what it has scheduled, each playable now, or what is stopping them. */
export function PreviewReminders({ reminders, allowed, allow, show }: PreviewNotifications) {
  const [open, setOpen] = React.useState(false)
  // The panel would cover the banner it plays.
  const play = (reminder: ScheduledReminder) => {
    setOpen(false)
    show(reminder)
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={<Button variant="outline" size="sm" className="h-7 gap-1 px-2 text-xs" title="Notifications" aria-label={`Notifications: ${allowed ? `${reminders.length} scheduled` : "not allowed yet"}`} />}
      >
        <Bell />
        {allowed ? reminders.length : "Off"}
      </PopoverTrigger>
      <PopoverContent side="top" align="end" className="max-h-80 overflow-y-auto">
        <p className="font-medium">Notifications</p>
        {!allowed ? (
          <>
            <p className="text-muted-foreground">The app isn&apos;t allowed to send notifications yet. On a phone, it asks when someone first sets a reminder.</p>
            <Button size="sm" onClick={allow}>
              Allow in preview
            </Button>
          </>
        ) : !reminders.length ? (
          <p className="text-muted-foreground">Nothing is scheduled. Turn on a reminder in the app and it shows up here.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {reminders.map((r) => (
              <li key={r.id} className="flex items-center gap-2">
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{r.title}</span>
                  <span className="block text-xs text-muted-foreground">{r.when}</span>
                </span>
                <Button variant="ghost" size="sm" onClick={() => play(r)}>
                  Show now
                </Button>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  )
}
