"use client"

import * as React from "react"
import { AlertCircle, CheckCircle2, Clock, ExternalLink, Send, XCircle } from "lucide-react"

import type { OtaUpdateRow } from "@app/shared/api-types"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import { useOtaUpdates, usePublishUpdate } from "@/hooks/use-ota-updates"
import { getApiErrorMessage } from "@/lib/api-client"

const STATUS: Record<OtaUpdateRow["status"], { label: string; Icon: typeof Clock; className: string }> = {
  queued: { label: "Queued", Icon: Clock, className: "text-muted-foreground" },
  dispatching: { label: "Starting", Icon: Clock, className: "text-muted-foreground" },
  publishing: { label: "Publishing", Icon: Clock, className: "text-primary" },
  ready: { label: "Live", Icon: CheckCircle2, className: "text-primary" },
  failed: { label: "Failed", Icon: XCircle, className: "text-destructive" },
}

/** The publish dialog's Updates tab: push the current code to installed apps without a new build. */
export function UpdatesPanel({ projectId }: { projectId: string }) {
  const updates = useOtaUpdates(projectId)
  const publish = usePublishUpdate(projectId)
  const [message, setMessage] = React.useState("")
  const inFlight = updates.data?.updates.some((u) => u.status === "queued" || u.status === "dispatching" || u.status === "publishing") ?? false

  if (updates.isPending) {
    return (
      <p className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
        <Spinner /> Loading updates…
      </p>
    )
  }
  if (updates.isError) return <p className="py-8 text-sm text-destructive">{getApiErrorMessage(updates.error, "We couldn't load the updates.")}</p>

  const { build } = updates.data
  return (
    <div className="grid min-h-0 grid-cols-1 gap-6 overflow-y-auto pr-1 lg:grid-cols-2">
      <section className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Send your latest changes straight to installed apps, without a new build or store review. They download it in the background and
          show it the next time they open.
        </p>
        {build ? (
          <p className="text-xs text-muted-foreground">
            Goes to installs of your {build.platform === "ios" ? "iOS" : "Android"} build v{build.version}. A change to packages, permissions, the
            icon or the app name needs a new build instead.
          </p>
        ) : (
          <Alert>
            <AlertCircle />
            <AlertDescription>Build and install the app first: updates only reach builds made since updates were turned on.</AlertDescription>
          </Alert>
        )}

        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault()
            publish.mutate(message, { onSuccess: () => setMessage("") })
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor="update-message">What changed?</Label>
            <Input id="update-message" maxLength={200} placeholder="Fixed the empty list on the home screen" value={message} onChange={(e) => setMessage(e.target.value)} />
          </div>
          {publish.isError && (
            <Alert variant="destructive">
              <AlertCircle />
              <AlertDescription>{getApiErrorMessage(publish.error, "The update couldn't be published.")}</AlertDescription>
            </Alert>
          )}
          <Button type="submit" disabled={!build || inFlight || publish.isPending}>
            {publish.isPending ? <Spinner /> : <Send />} Push update
          </Button>
        </form>
      </section>

      <section className="space-y-2">
        <h3 className="text-sm font-medium">History</h3>
        {updates.data.updates.length === 0 ? (
          <p className="text-sm text-muted-foreground">No updates yet.</p>
        ) : (
          <ul className="divide-y divide-border">
            {updates.data.updates.map((u) => {
              const { label, Icon, className } = STATUS[u.status]
              return (
                <li key={u.id} className="space-y-1 py-2.5">
                  <div className="flex items-center gap-2">
                    <Icon className={`size-4 shrink-0 ${className}`} />
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{u.message}</span>
                    <span className={`text-xs ${className}`}>{label}</span>
                  </div>
                  <div className="flex items-center gap-3 pl-6 text-xs text-muted-foreground">
                    <span>{new Date(u.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</span>
                    {u.workflowRunUrl && (
                      <a href={u.workflowRunUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-foreground">
                        Log <ExternalLink className="size-3" />
                      </a>
                    )}
                  </div>
                  {u.error && <p className="pl-6 text-xs text-destructive">{u.error}</p>}
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}
