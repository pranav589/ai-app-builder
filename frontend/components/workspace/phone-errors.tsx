"use client"

import * as React from "react"
import { AlertTriangle, Wrench, X } from "lucide-react"

import type { DeviceErrorEntry } from "@app/shared/api-types"
import { describeDevice } from "@app/shared/preview/device-info"
import { Button } from "@/components/ui/button"
import { useDeviceErrors } from "@/hooks/use-device-errors"

const MAX_FIX_ATTEMPTS = 2

function ErrorRow({ error, onFix, onDismiss }: { error: DeviceErrorEntry; onFix: () => void; onDismiss: () => void }) {
  const [open, setOpen] = React.useState(false)
  const gaveUp = error.fixAttempts >= MAX_FIX_ATTEMPTS
  return (
    <li className="py-2">
      <div className="flex items-start gap-2">
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="min-w-0 flex-1 text-left">
          <span className="block break-words text-sm font-medium">{error.message}</span>
          <span className="block text-xs text-muted-foreground">
            {error.count > 1 ? `${error.count} times` : "Once"}
            {error.device ? ` · seen on ${describeDevice(error.platform, error.device)}` : error.platform ? ` · ${error.platform === "ios" ? "iPhone" : "Android"}` : ""}
            {error.source === "promise" ? " · unhandled promise" : ""}
            {error.fatal ? " · crashed the app" : ""} · last {new Date(error.lastSeenAt).toLocaleTimeString(undefined, { timeStyle: "short" })}
          </span>
        </button>
        <Button variant="ghost" size="icon-sm" aria-label="Dismiss this error" onClick={onDismiss}>
          <X />
        </Button>
      </div>
      {gaveUp ? (
        <p className="mt-1.5 text-xs text-muted-foreground">
          Tried {error.fixAttempts} times and it still happens. {error.fixNote ?? ""} This one needs a different description from you: tell the agent what should happen instead.
        </p>
      ) : (
        <div className="mt-1.5 flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={onFix}>
            <Wrench /> {error.fixAttempts ? "Try fixing again" : "Fix this error"}
          </Button>
          {error.fixNote && <span className="min-w-0 text-xs text-muted-foreground">{error.fixNote}</span>}
        </div>
      )}
      {open && error.stack && <pre className="mt-1.5 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-(--r-sm) bg-muted/60 p-2 font-mono text-xs text-muted-foreground">{error.stack}</pre>}
    </li>
  )
}

/** What went wrong on the phone, listed under the QR code. Renders nothing while the phone hasn't reported anything. */
export function PhoneErrors({ projectId, onFix }: { projectId: string; onFix: (error: DeviceErrorEntry) => void }) {
  const { errors, clear } = useDeviceErrors(projectId)
  if (!errors.length) return null
  return (
    <section aria-label="Errors from your phone" className="min-w-0 rounded-(--r-md) border border-destructive/30 bg-destructive/5 p-3">
      <div className="flex items-center gap-2">
        <AlertTriangle className="size-4 shrink-0 text-destructive" />
        <h3 className="flex-1 text-sm font-medium">
          {errors.length} {errors.length === 1 ? "error" : "errors"} on your phone
        </h3>
        <Button variant="ghost" size="sm" disabled={clear.isPending} onClick={() => clear.mutate(undefined)}>
          Clear all
        </Button>
      </div>
      <ul className="mt-1 max-h-48 divide-y divide-border overflow-y-auto">
        {errors.map((e) => (
          <ErrorRow key={e.id} error={e} onFix={() => onFix(e)} onDismiss={() => clear.mutate(e.id)} />
        ))}
      </ul>
    </section>
  )
}
