"use client"

import * as React from "react"
import { useQuery } from "@tanstack/react-query"
import qrcode from "qrcode-generator"
import { Check, Copy, QrCode, Smartphone } from "lucide-react"

import { Button } from "@/components/ui/button"
import { PhoneErrors } from "./phone-errors"
import { apiClient, getApiErrorMessage } from "@/lib/api-client"
import type { BuildPlatform } from "@app/shared/api-types"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

/** A real, scannable QR code (Phase 10) of `text`, drawn as plain SVG rects so it matches the rest of this dialog's styling. */
export function QrPattern({ text, className }: { text: string; className?: string }) {
  const cells = React.useMemo(() => {
    const qr = qrcode(0, "M")
    qr.addData(text)
    qr.make()
    const n = qr.getModuleCount()
    return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => qr.isDark(r, c)))
  }, [text])
  const size = cells.length

  return (
    <svg viewBox={`-2 -2 ${size + 4} ${size + 4}`} className={className} role="img" aria-label="Expo QR code">
      <rect x={-2} y={-2} width={size + 4} height={size + 4} fill="#ffffff" />
      {cells.flatMap((row, r) => row.map((on, c) => (on ? <rect key={`${r}-${c}`} x={c} y={r} width={1.02} height={1.02} fill="#111111" /> : null)))}
    </svg>
  )
}

/** What GET /api/projects/:id/device-preview answers: the QR's link, or why there is none yet. */
type DevicePreview = {
  manifestUrl: string | null
  reason?: "no_screens" | "no_runtime"
  /** Set for an app Expo Go can't run: the page an Android phone scans to open it in the Tendril app. */
  tendrilAppUrl?: string
  /** Added packages with native code no preview app has: the phone runs the app without them. */
  storeOnly?: string[]
}

/** Until the first screen is built there is nothing to run; the dialog checks again on its own. */
const NO_SCREENS_POLL_MS = 5_000

/**
 * The phone preview: the QR opens the project on the shared phone runtime (backend services/device/runtime), in Expo
 * Go or, for an app Expo Go can't run, the Tendril app (tendrilAppUrl opens or installs it). Edits reach an open app by
 * themselves.
 */
function useDevicePreview(projectId: string, active: boolean) {
  return useQuery({
    queryKey: ["device-preview", projectId],
    queryFn: async () => (await apiClient.get<DevicePreview>(`/api/projects/${projectId}/device-preview`)).data,
    enabled: active,
    refetchInterval: (query) => (query.state.data?.reason === "no_screens" ? NO_SCREENS_POLL_MS : false),
  })
}

export function ExpoQrDialog({
  open,
  onOpenChange,
  projectId,
  onFix,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  projectId: string
  /** Starts "Fix this error" for one reported error; the outcome is posted in the chat. */
  onFix: (errorId: number, message: string) => void
}) {
  const query = useDevicePreview(projectId, open)
  const preview = query.data
  const [platform, setPlatform] = React.useState<BuildPlatform>("android")
  // There is no Tendril app for iPhone yet: Expo Go there runs what it can.
  const tendrilApp = platform === "android" && Boolean(preview?.tendrilAppUrl)
  const url = preview?.manifestUrl ? (tendrilApp ? preview.tendrilAppUrl : preview.manifestUrl) : null
  const previewApp = tendrilApp ? "the Tendril app" : "Expo Go"
  const [copied, setCopied] = React.useState(false)

  React.useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(t)
  }, [copied])

  const openSteps = tendrilApp
    ? [
        `Point your phone's camera at the QR code${url ? "" : " once it's ready"} and open the link.`,
        'The first time, tap "Get the Tendril app" and install it. Then tap "Open in Tendril".',
      ]
    : ["Install Expo Go from the App Store or Google Play.", `Open Expo Go, tap "Enter URL manually", and paste the link ${url ? "below" : "once it's ready"}.`]
  const steps = [...openSteps, "Made changes? They show up on your phone by themselves."]
  const overlay = !preview
    ? "Loading..."
    : preview.reason === "no_screens"
      ? "Waiting for your first screen"
      : "Phone preview unavailable"
  const problem = query.error
    ? getApiErrorMessage(query.error)
    : preview?.reason === "no_runtime"
      ? "The phone preview isn't set up on this server yet."
      : null

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[80vh] min-w-0 flex-col gap-5 overflow-hidden p-5 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Test on your phone</DialogTitle>
          <DialogDescription>Open this app in {previewApp} on a real device.</DialogDescription>
        </DialogHeader>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-5 overflow-y-auto">
        <div className="flex gap-1 self-start rounded-(--r-md) border border-border p-0.5" role="group" aria-label="Phone type">
          {(["android", "ios"] as const).map((p) => (
            <Button
              key={p}
              size="sm"
              variant={platform === p ? "default" : "ghost"}
              aria-pressed={platform === p}
              onClick={() => setPlatform(p)}
            >
              {p === "ios" ? "iPhone" : "Android"}
            </Button>
          ))}
        </div>

        <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start min-w-0">
          <div className="relative shrink-0 rounded-(--r-md) border border-border bg-white p-2">
            {url ? (
              <QrPattern text={url} className="size-40" />
            ) : (
              <>
                <QrPattern text={`exp://device-preview-not-built/${projectId}`} className="size-40 opacity-25 blur-[1.5px]" />
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 text-center">
                  <span className="flex size-9 items-center justify-center rounded-full bg-background shadow-sm">
                    <QrCode className="size-4" />
                  </span>
                  <span className="px-4 text-xs font-medium text-foreground">{overlay}</span>
                </div>
              </>
            )}
          </div>
          <ol className="min-w-0 flex-1 space-y-3 text-sm">
            {steps.map((s, i) => (
              <li key={s} className="flex gap-2.5">
                <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium">
                  {i + 1}
                </span>
                <span className="text-muted-foreground">{s}</span>
              </li>
            ))}
          </ol>
        </div>

        {preview?.storeOnly?.length ? (
          <p className="rounded-(--r-md) border border-border bg-muted/50 p-3 text-xs text-muted-foreground" role="status">
            <span className="font-medium text-foreground">{preview.storeOnly.join(", ")} won&apos;t work in this preview.</span> It needs native code that neither
            Expo Go nor the Tendril app has, so the app runs here without it. It works in a store build, which Publish makes.
          </p>
        ) : null}

        {preview?.tendrilAppUrl && (
          <p className="text-xs text-muted-foreground">
            {tendrilApp
              ? "This app uses features Expo Go can't run, so it opens in the Tendril app, a free preview app you install once."
              : "Some features of this app don't work in Expo Go. Test them on an Android phone, with the Tendril app."}
          </p>
        )}

        <div className="flex min-w-0 w-full items-center gap-2 rounded-(--r-md) border border-border bg-muted/50 p-1 pl-3">
          <Smartphone className="size-4 shrink-0 text-muted-foreground" />
          <code
            className="block min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground"
            title={url ?? undefined}
          >
            {url ?? overlay}
          </code>
          <Button
            variant="ghost"
            size="sm"
            className="shrink-0"
            disabled={!url}
            onClick={() => {
              if (!url) return
              navigator.clipboard
                .writeText(url)
                .then(() => setCopied(true))
                .catch(() => {})
            }}
          >
            {copied ? <Check /> : <Copy />} Copy
          </Button>
        </div>

        <PhoneErrors
          projectId={projectId}
          onFix={(error) => {
            // The agent's answer arrives in the chat, so get the dialog out of the way.
            onOpenChange(false)
            onFix(error.id, error.message)
          }}
        />

        {problem && (
          <pre className="max-h-40 min-w-0 max-w-full overflow-auto whitespace-pre-wrap break-all rounded-(--r-md) border border-destructive/40 bg-destructive/5 p-2 font-mono text-xs text-destructive">
            {problem}
          </pre>
        )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
