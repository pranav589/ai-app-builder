"use client"

import * as React from "react"
import { AlertCircle, CheckCircle2, Clock, ExternalLink, Send, XCircle } from "lucide-react"

import type { BuildRow, StoreSubmissionRow } from "@app/shared/api-types"
import { isAscAppId, PLAY_TRACKS, submitBlockers, type PlayTrack } from "@app/shared/app-project/store-readiness"
import { StoreCredentialForm } from "@/components/store/store-credential-form"
import { ReadinessList } from "@/components/workspace/store-settings-panel"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Spinner } from "@/components/ui/spinner"
import { useStoreCredentials } from "@/hooks/use-store-credentials"
import { useStoreSettings } from "@/hooks/use-store-settings"
import { useStoreSubmissions, useSubmitBuild } from "@/hooks/use-store-submissions"
import { getApiErrorMessage } from "@/lib/api-client"

const STATUS: Record<StoreSubmissionRow["status"], { label: string; Icon: typeof Clock; className: string }> = {
  queued: { label: "Queued", Icon: Clock, className: "text-muted-foreground" },
  dispatching: { label: "Starting", Icon: Clock, className: "text-muted-foreground" },
  submitting: { label: "Uploading to the store", Icon: Clock, className: "text-primary" },
  submitted: { label: "Sent to the store", Icon: CheckCircle2, className: "text-primary" },
  failed: { label: "Failed", Icon: XCircle, className: "text-destructive" },
}

const inFlight = (s: StoreSubmissionRow) => s.status === "queued" || s.status === "dispatching" || s.status === "submitting"

/** Sends one finished build to App Store Connect or Google Play: readiness, store key, track or app ID, then status. */
export function StoreSubmitDialog({
  projectId,
  build,
  onOpenChange,
  onOpenStore,
}: {
  projectId: string
  /** The build to submit; null keeps the dialog closed. */
  build: BuildRow | null
  onOpenChange: (open: boolean) => void
  onOpenStore: () => void
}) {
  return (
    <Dialog open={Boolean(build)} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] gap-4 overflow-y-auto sm:max-w-lg">
        {build && <SubmitForm key={build.id} projectId={projectId} build={build} onOpenStore={onOpenStore} />}
      </DialogContent>
    </Dialog>
  )
}

function SubmitForm({ projectId, build, onOpenStore }: { projectId: string; build: BuildRow; onOpenStore: () => void }) {
  const ios = build.platform === "ios"
  const kind = ios ? "apple_asc_key" : "google_play_sa"
  const settings = useStoreSettings(projectId)
  const credentials = useStoreCredentials()
  const submissions = useStoreSubmissions(projectId)
  const submit = useSubmitBuild(projectId)

  const keys = credentials.data?.filter((c) => c.kind === kind) ?? []
  const [credentialId, setCredentialId] = React.useState("")
  const [adding, setAdding] = React.useState(false)
  const [track, setTrack] = React.useState<PlayTrack>("internal")
  const [ascAppId, setAscAppId] = React.useState<string | null>(null)

  const chosenKey = keys.some((k) => k.id === credentialId) ? credentialId : (keys[0]?.id ?? "")
  const appId = (ascAppId ?? settings.data?.ascAppId ?? "").trim()
  const blockers = settings.data ? submitBlockers(settings.data.readiness) : []
  const history = submissions.data?.filter((s) => s.buildId === build.id) ?? []
  const busy = history.some(inFlight)
  const canSubmit = Boolean(settings.data) && !blockers.length && Boolean(chosenKey) && (!ios || isAscAppId(appId)) && !busy && !submit.isPending

  return (
    <>
      <DialogHeader>
        <DialogTitle>{ios ? "Send to App Store Connect" : "Send to Google Play"}</DialogTitle>
        <DialogDescription>
          {ios ? "iOS" : "Android"} build v{build.version}.{" "}
          {ios
            ? "It goes to TestFlight; you then submit it for review in App Store Connect."
            : "It's uploaded to the track you choose; you roll it out from Play Console."}
        </DialogDescription>
      </DialogHeader>

      {settings.isPending ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner /> Checking the app…
        </p>
      ) : blockers.length > 0 ? (
        <section className="space-y-2">
          <p className="text-sm font-medium">Fix these first</p>
          <ReadinessList items={blockers} />
          <p className="text-xs text-muted-foreground">
            The icon and bundle ID are fixed into the build, so changing them means a new build.{" "}
            <button type="button" onClick={onOpenStore} className="font-medium text-primary underline-offset-4 hover:underline">
              Open Store settings
            </button>
          </p>
        </section>
      ) : null}

      <section className="space-y-2">
        <Label htmlFor="submit-key">{ios ? "App Store Connect key" : "Google Play service account"}</Label>
        {credentials.isPending ? (
          <Spinner />
        ) : keys.length > 0 && !adding ? (
          <div className="flex items-center gap-2">
            <NativeSelect id="submit-key" value={chosenKey} onChange={(e) => setCredentialId(e.target.value)} className="flex-1">
              {keys.map((k) => (
                <NativeSelectOption key={k.id} value={k.id}>
                  {k.label} ({k.publicId})
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <Button type="button" variant="outline" size="sm" onClick={() => setAdding(true)}>
              Add another
            </Button>
          </div>
        ) : (
          <div className="rounded-(--r-md) border p-3">
            <StoreCredentialForm
              kind={kind}
              onSaved={(c) => {
                setCredentialId(c.id)
                setAdding(false)
              }}
            />
          </div>
        )}
      </section>

      {ios ? (
        <section className="grid gap-1.5">
          <Label htmlFor="submit-asc-app-id">App Store Connect app ID</Label>
          <Input id="submit-asc-app-id" inputMode="numeric" placeholder="1234567890" value={appId} onChange={(e) => setAscAppId(e.target.value)} />
          <p className="text-xs text-muted-foreground">
            Create the app in App Store Connect with the bundle ID <span className="font-mono">{settings.data?.bundleId}</span>, then copy its Apple
            ID from App Information.
          </p>
        </section>
      ) : (
        <section className="grid gap-1.5">
          <Label htmlFor="submit-track">Track</Label>
          <NativeSelect id="submit-track" value={track} onChange={(e) => setTrack(e.target.value as PlayTrack)}>
            {PLAY_TRACKS.map((t) => (
              <NativeSelectOption key={t.id} value={t.id}>
                {t.label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <p className="text-xs text-muted-foreground">
            Create the app in Play Console with the package name <span className="font-mono">{settings.data?.bundleId}</span> first. If Google
            Play refuses the very first upload, upload this build&apos;s .aab once by hand in Play Console, then submit from here.
          </p>
        </section>
      )}

      {submit.isError && (
        <Alert variant="destructive">
          <AlertCircle />
          <AlertDescription>{getApiErrorMessage(submit.error, "We couldn't start the submission.")}</AlertDescription>
        </Alert>
      )}

      <Button
        disabled={!canSubmit}
        onClick={() => submit.mutate({ buildId: build.id, credentialId: chosenKey, ...(ios ? { ascAppId: appId } : { track }) })}
      >
        {submit.isPending || busy ? <Spinner className="mr-1 size-3.5" /> : <Send className="mr-1 size-3.5" />}
        {busy ? "Submitting…" : ios ? "Send to App Store Connect" : "Send to Google Play"}
      </Button>

      {history.length > 0 && (
        <section className="space-y-2 border-t pt-3">
          <p className="text-sm font-medium">Submissions of this build</p>
          <ul className="space-y-2">
            {history.map((s) => {
              const { label, Icon, className } = STATUS[s.status]
              return (
                <li key={s.id} className="space-y-1 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className={`flex items-center gap-1.5 font-medium ${className}`}>
                      {inFlight(s) ? <Spinner className="size-3" /> : <Icon className="size-3.5" />}
                      {label}
                      {s.track && <span className="font-normal text-muted-foreground">· {PLAY_TRACKS.find((t) => t.id === s.track)?.label ?? s.track}</span>}
                    </span>
                    <span className="flex items-center gap-2 text-muted-foreground">
                      {new Date(s.createdAt).toLocaleString()}
                      {s.workflowRunUrl && (
                        <a href={s.workflowRunUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 hover:text-foreground">
                          Log <ExternalLink className="size-3" />
                        </a>
                      )}
                    </span>
                  </div>
                  {s.error && <pre className="max-h-32 overflow-auto whitespace-pre-wrap rounded-(--r-sm) bg-destructive/10 p-2 font-mono text-destructive">{s.error}</pre>}
                </li>
              )
            })}
          </ul>
        </section>
      )}
    </>
  )
}
