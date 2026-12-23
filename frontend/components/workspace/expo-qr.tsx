"use client"

import * as React from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import qrcode from "qrcode-generator"
import { Check, Copy, Loader2, Play, QrCode, RotateCw, Smartphone, Square } from "lucide-react"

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

type BuildStatus = "none" | "building" | "ready" | "failed"
type Build = { status: BuildStatus; platform?: BuildPlatform; error?: string | null; stale?: boolean; live?: boolean; manifestUrl?: string | null; /** Set for an app Expo Go can't run: the page an Android phone scans to open it in the Tendril app. */ tendrilAppUrl?: string; /** Added packages with native code no preview app has: the phone runs the app without them. */ storeOnly?: string[]; /** Place in line for a live preview (1 = next). */ queuePosition?: number; /** The live preview made way for another project while this one was idle. */ released?: boolean; /** Phone types whose app the starting live preview is still compiling. */ preparing?: BuildPlatform[] }

/** While the app compiles: the status stream announces it, this covers a missed event. */
const PREPARING_POLL_MS = 3_000

/** While waiting in line: keeps the place (the backend drops a project that stops asking) and the position current. */
const QUEUE_POLL_MS = 10_000

const ordinal = (n: number) => {
  const teens = n % 100 >= 11 && n % 100 <= 13
  return `${n}${(!teens && { 1: "st", 2: "nd", 3: "rd" }[n % 10]) || "th"}`
}

/**
 * Phase 10b's hosted device preview (app/api/projects/[projectId]/device-build): follows
 * build status (pushed over SSE) while the dialog is open, and triggers a build (`expo export` + S3 upload,
 * lib/device/build.ts). The QR encodes the public manifest route
 * (app/api/device/[projectId]/manifest), which Expo Go opens directly -- confirmed on a
 * real phone with no Metro process running (docs/verified-code-plan.md, Phase 10b). An app Expo Go can't
 * run gets the open page instead (tendrilAppUrl), which opens or installs the Tendril app.
 */
function useDeviceBuild(projectId: string, active: boolean) {
  const endpoint = `/api/projects/${projectId}/device-build`
  const queryClient = useQueryClient()
  const [customError, setCustomError] = React.useState<string | null>(null)

  const buildQuery = useQuery({
    queryKey: ["device-build", projectId],
    queryFn: async () => (await apiClient.get<Build>(endpoint)).data,
    enabled: active,
    refetchInterval: (query) => (query.state.data?.preparing ? PREPARING_POLL_MS : query.state.data?.queuePosition ? QUEUE_POLL_MS : false),
    // People switch tabs while they wait; that mustn't cost them their place.
    refetchIntervalInBackground: true,
  })

  const startMutation = useMutation({
    mutationFn: async (platform: BuildPlatform) => (await apiClient.post<Build>(endpoint, { platform })).data,
    onSuccess: (data) => {
      if (data) queryClient.setQueryData(["device-build", projectId], data)
    },
    onError: (err) => setCustomError(getApiErrorMessage(err)),
  })

  const resumeMutation = useMutation({
    mutationFn: async () => (await apiClient.post<Build>(`${endpoint}/live`)).data,
    onSuccess: (data) => queryClient.setQueryData(["device-build", projectId], data),
    onError: (err) => setCustomError(getApiErrorMessage(err, "Couldn't start the live preview.")),
  })

  const stopMutation = useMutation({
    mutationFn: async () => (await apiClient.delete<Build>(endpoint)).data,
    onSuccess: (data) => {
      if (data) queryClient.setQueryData(["device-build", projectId], data)
    },
    onError: (err) => setCustomError(getApiErrorMessage(err, "Couldn't stop the build.")),
  })

  const build = buildQuery.data ?? { status: "none" as const }

  return {
    build,
    loaded: buildQuery.isSuccess,
    busy: startMutation.isPending,
    stopping: stopMutation.isPending,
    resuming: resumeMutation.isPending,
    resume: () => {
      setCustomError(null)
      resumeMutation.mutate()
    },
    stop: () => {
      setCustomError(null)
      stopMutation.mutate()
    },
    error: customError,
    start: (platform: BuildPlatform) => {
      setCustomError(null)
      startMutation.mutate(platform)
    },
  }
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
  const { build, loaded, busy, stopping, stop, resuming, resume, error, start } = useDeviceBuild(projectId, open)
  const building = build.status === "building"
  // A build holds one platform only, so a phone of the other kind needs its own build.
  const [platform, setPlatform] = React.useState<BuildPlatform>("android")
  // A live preview serves either platform; a finished build holds only the one it was made for.
  // Scanning before the app is compiled leaves the phone on a blank screen, so there is no QR until it is.
  const preparing = Boolean(build.preparing?.includes(platform))
  const ready = !preparing && build.manifestUrl && (build.live || (build.status === "ready" && build.platform === platform))
  const tendrilApp = platform === "android" && Boolean(build.tendrilAppUrl)
  const url = ready ? (tendrilApp ? build.tendrilAppUrl : build.manifestUrl) : null
  const previewApp = tendrilApp ? "the Tendril app" : "Expo Go"
  // No live preview for now: the last build is shown instead, so nobody has to wait to see their app.
  const waiting = !build.live && Boolean(build.queuePosition || build.released)
  const [copied, setCopied] = React.useState(false)

  // Opening the dialog is the request for a QR: show the phone's existing build, or start one,
  // instead of waiting for a button press. A failed build isn't retried on its own (it would fail the same way).
  const checked = React.useRef(false)
  React.useEffect(() => {
    if (!open) checked.current = false
    if (!open || !loaded || checked.current) return
    checked.current = true
    if (build.released) resume()
    if (build.platform) setPlatform(build.platform)
    if (build.status === "none" || (build.status === "ready" && build.stale)) start(build.platform ?? platform)
  }, [open, loaded, build, platform, start, resume])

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
  const steps = url
    ? [
        ...openSteps,
        build.live
          ? "Made changes? They show up on your phone by themselves."
          : waiting
            ? "Made changes? A message on your phone tells you when they're ready. Then close the app and open it again."
            : `Made changes? If your phone doesn't update by itself, it tells you when they are ready. Then close it and reopen it from ${previewApp}.`,
      ]
    : [
        preparing
          ? "Getting your app ready for your phone. The QR code appears here as soon as it is; the first time can take a few minutes."
          : building
          ? "Your phone build is starting now. The first one takes a little while."
          : "Press \"Build for phone\" to make a QR code. The first build takes a little while.",
        ...openSteps,
      ]
  const otherPlatformBuilt = build.status === "ready" && build.platform !== platform
  const overlay = preparing ? "Preparing your preview..." : building ? "Building..." : otherPlatformBuilt ? "Not built for this phone" : build.status === "failed" ? "Couldn't build" : "Not built yet"
  const problem = error ?? (build.status === "failed" ? build.error : null)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[80vh] min-w-0 flex-col gap-5 overflow-hidden p-5 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Test on your phone</DialogTitle>
          <DialogDescription>Build this app and open it in {previewApp} on a real device.</DialogDescription>
        </DialogHeader>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-5 overflow-y-auto">
        <div className="flex gap-1 self-start rounded-(--r-md) border border-border p-0.5" role="group" aria-label="Phone type">
          {(["android", "ios"] as const).map((p) => (
            <Button
              key={p}
              size="sm"
              variant={platform === p ? "default" : "ghost"}
              aria-pressed={platform === p}
              disabled={building}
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

        {build.storeOnly?.length ? (
          <p className="rounded-(--r-md) border border-border bg-muted/50 p-3 text-xs text-muted-foreground" role="status">
            <span className="font-medium text-foreground">{build.storeOnly.join(", ")} won&apos;t work in this preview.</span> It needs native code that neither
            Expo Go nor the Tendril app has, so the app runs here without it. It works in a store build, which Publish makes.
          </p>
        ) : null}

        {build.tendrilAppUrl && (
          <p className="text-xs text-muted-foreground">
            {tendrilApp
              ? "This app uses features Expo Go can't run, so it opens in the Tendril app, a free preview app you install once."
              : "Some features of this app don't work in Expo Go. Test them on an Android phone, with the Tendril app."}
          </p>
        )}

        {build.live && (
          <p className="rounded-(--r-md) border border-border bg-muted/50 p-3 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">Keep this project&apos;s page open.</span> You can close this popup, but changes stop showing up on
            your phone if you go back, or close the tab or browser.
          </p>
        )}
        {waiting && (
          <div className="flex min-w-0 items-center gap-3 rounded-(--r-md) border border-border bg-muted/50 p-3 text-xs text-muted-foreground" role="status">
            <p className="min-w-0 flex-1">
              {build.queuePosition
                ? `Instant updates are busy right now, and you're ${ordinal(build.queuePosition)} in line. You can use your app meanwhile. Keep this popup open, and scan again when this message goes away.`
                : "Instant updates paused because you hadn't made changes for a while and someone else was waiting."}
            </p>
            {build.released && (
              <Button size="sm" variant="outline" className="shrink-0" disabled={resuming} onClick={resume}>
                {resuming ? <Loader2 className="animate-spin" /> : <Play />} Resume
              </Button>
            )}
          </div>
        )}

        <div className="flex min-w-0 w-full items-center gap-2 rounded-(--r-md) border border-border bg-muted/50 p-1 pl-3">
          <Smartphone className="size-4 shrink-0 text-muted-foreground" />
          <code
            className="block min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground"
            title={url ?? undefined}
          >
            {url ?? (preparing ? "Preparing your preview..." : "Not built yet")}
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

        <div className="flex min-w-0 w-full shrink-0 items-center justify-end gap-2">
          {build.stale && !building && url && (
            <span className="min-w-0 flex-1 text-xs text-muted-foreground">Rebuild to include your latest changes.</span>
          )}
          {building && (
            <Button size="sm" variant="outline" className="shrink-0" disabled={stopping} onClick={stop}>
              {stopping ? <Loader2 className="animate-spin" /> : <Square />} Stop
            </Button>
          )}
          <Button size="sm" className="shrink-0" disabled={busy || building || preparing} onClick={() => start(platform)}>
            {busy || building || preparing ? <Loader2 className="animate-spin" /> : url ? <RotateCw /> : <Play />}{" "}
            {url ? "Rebuild" : "Build for phone"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
