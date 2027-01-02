"use client"

import * as React from "react"
import { useQuery } from "@tanstack/react-query"
import { useStopWebDeploy } from "@/hooks/use-stop-web-deploy"
import {
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Code2,
  Copy,
  DatabaseZap,
  Eye,
  GitCompare,
  Globe,
  MoreVertical,
  QrCode,
  RotateCw,
  Square,
} from "lucide-react"
import { cn } from "cn"

import type { AppRole } from "@app/shared/app-runtime/data-model-types"
import type { WebDeploymentRow } from "@app/shared/api-types"
import { apiClient } from "@/lib/api-client"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { ChangesView } from "./changes-view"
import { CodeView } from "./code-view"
import { PREVIEW_MAX_SCALE, PREVIEW_PAD, previewFrameHeight, SCREEN_WIDTH } from "./dummy-data"
import { useDeviceErrors } from "@/hooks/use-device-errors"
import { ExpoQrDialog } from "./expo-qr"
import { AppPreview, useResetAppData } from "./app-preview"
import { PreviewRoles } from "./preview-roles"
import { PreviewReminders, type PreviewNotifications } from "./preview-reminders"
import { PhoneFrame, type DevicePlatform } from "./screen-mock"
import { DevicePicker } from "./device-picker"
import { defaultDevice, devicesFor, profileFromPhone, type DeviceProfile } from "@app/shared/preview/devices"
import { useConnectedPhone } from "@/hooks/use-connected-phone"
import type { FileNode, ScreenNode } from "./types"

// Scales the fixed-size device to whatever room the panel has.
function useFitScale(ref: React.RefObject<HTMLDivElement | null>, w: number, h: number) {
  const [scale, setScale] = React.useState(1)
  React.useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      setScale(Math.max(0.3, Math.min(PREVIEW_MAX_SCALE, (width - PREVIEW_PAD * 2) / w, (height - PREVIEW_PAD * 2) / h)))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref, w, h])
  return scale
}

function DevicePreview({
  screens,
  activeId,
  onActiveChange,
  launch,
  platform,
  device,
  largeText,
  reloadKey,
  appName,
  onNotifications,
}: {
  screens: ScreenNode[]
  activeId: string | null
  onActiveChange: (id: string) => void
  launch: boolean
  platform: DevicePlatform
  device: DeviceProfile
  largeText: boolean
  reloadKey: number
  appName: string
  onNotifications: (notifications: PreviewNotifications | null) => void
}) {
  const stageRef = React.useRef<HTMLDivElement>(null)
  const homeButton = device.platform === "ios" && !device.homeIndicator
  const frameHeight = previewFrameHeight(device, homeButton)
  const scale = useFitScale(stageRef, SCREEN_WIDTH, frameHeight)
  const index = Math.max(0, screens.findIndex((s) => s.id === activeId))
  const screen = screens[index]
  // The screen the running app is on, which moves as the user taps around.
  const [topId, setTopId] = React.useState<string | null>(null)
  const current = screens.find((s) => s.id === topId) ?? screen

  const go = (delta: number) => {
    if (!screens.length) return
    onActiveChange(screens[(index + delta + screens.length) % screens.length].id)
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div ref={stageRef} className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden">
        <div style={{ width: SCREEN_WIDTH * scale, height: frameHeight * scale }}>
          <div className="origin-top-left" style={{ transform: `scale(${scale})`, width: SCREEN_WIDTH, height: frameHeight }}>
            <PhoneFrame platform={platform} homeButton={homeButton} className="size-full">
              {screen ? (
                // A restart, platform or phone switch starts the app fresh.
                <div key={`${reloadKey}-${device.id}-${largeText}`} className="size-full animate-in fade-in-0 duration-300">
                  <AppPreview
                    rootId={screen.id}
                    launch={launch}
                    platform={platform}
                    device={device}
                    largeText={largeText}
                    appName={appName}
                    onTopChange={setTopId}
                    onNotifications={onNotifications}
                  />
                </div>
              ) : (
                <div className="flex size-full flex-col items-center justify-center gap-2 p-8 text-center">
                  <p className="text-sm font-medium">No screens yet</p>
                  <p className="text-xs text-muted-foreground">Approve the plan in chat and your screens will show up here as they&apos;re designed.</p>
                </div>
              )}
            </PhoneFrame>
          </div>
        </div>
      </div>

      {screens.length > 0 && (
        <div className="flex shrink-0 items-center justify-center gap-1 pb-3">
          <Button variant="ghost" size="icon-xs" aria-label="Previous screen" onClick={() => go(-1)}>
            <ChevronLeft />
          </Button>
          <span className="min-w-24 text-center text-xs text-muted-foreground">
            <span className="font-medium text-foreground">{current?.name ?? "Not built yet"}</span> · {index + 1}/{screens.length}
          </span>
          <Button variant="ghost" size="icon-xs" aria-label="Next screen" onClick={() => go(1)}>
            <ChevronRight />
          </Button>
        </div>
      )}
    </div>
  )
}

function RunOnDeviceButton({ onOpen, errorCount }: { onOpen: () => void; errorCount: number }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group mx-3 mb-3 flex shrink-0 items-center gap-3 rounded-(--r-md) bg-(--stone) p-2.5 pr-3.5 text-left text-(--stone-ink) shadow-[0_16px_32px_-16px_rgba(0,0,0,0.6)] transition-[transform,background-color] duration-150 hover:-translate-y-px hover:bg-[#d4d1c7] active:scale-[0.97] @3xl:absolute @3xl:top-4 @3xl:right-4 @3xl:m-0"
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-(--r-sm) bg-(--stone-ink) text-primary">
        <QrCode className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">Open on your phone</span>
        <span className="block truncate text-xs text-[#2f2e2c]">{errorCount ? `${errorCount} ${errorCount === 1 ? "error" : "errors"} on your phone` : "Scan with Expo Go"}</span>
      </span>
      <ArrowRight className="size-4 shrink-0 text-[#2f2e2c] transition-transform duration-200 group-hover:translate-x-0.5" />
    </button>
  )
}

export type PreviewTab = "preview" | "code" | "changes"

export function PreviewPanel({
  projectId,
  appName,
  screens,
  activeId,
  onActiveChange,
  launch,
  files,
  jumpTo,
  tab,
  onTabChange,
  showTabs,
  onFixDeviceError,
  viewableRoles,
}: {
  projectId: string
  appName: string
  screens: ScreenNode[]
  activeId: string | null
  onActiveChange: (id: string) => void
  /** Nothing is picked: run the app from its launch route rather than opening activeId directly. */
  launch: boolean
  files: FileNode[]
  /** Where the Code tab opens (set by the canvas editor's "View in Code tab"). */
  jumpTo: { path: string; line: number; nonce: number } | null
  tab: PreviewTab
  onTabChange: (tab: PreviewTab) => void
  /** Whether this panel draws its own tab list (small screens); on desktop the header owns the tabs. */
  showTabs: boolean
  /** "Fix this error" on one of the phone's reported errors. */
  onFixDeviceError: (errorId: number, message: string) => void
  /** The roles to switch between, for an app that can't give them to people yet. */
  viewableRoles?: Record<string, AppRole>
}) {
  const resetData = useResetAppData()
  const [platform, setPlatform] = React.useState<DevicePlatform>("ios")
  const [deviceId, setDeviceId] = React.useState<string | null>(null)
  const [largeText, setLargeText] = React.useState(false)
  // Switching between iPhone and Android falls back to that platform's usual phone.
  const connected = useConnectedPhone(projectId)
  const phone = connected && connected.platform === platform ? profileFromPhone(connected) : null
  const device = [...(phone ? [phone] : []), ...devicesFor(platform)].find((d) => d.id === deviceId) ?? defaultDevice(platform)
  const [reloadKey, setReloadKey] = React.useState(0)
  const [qrOpen, setQrOpen] = React.useState(false)
  const [notifications, setNotifications] = React.useState<PreviewNotifications | null>(null)
  const { errors: phoneErrors } = useDeviceErrors(projectId)
  const [copiedUrl, setCopiedUrl] = React.useState(false)

  const webDeployQuery = useQuery({
    queryKey: ["project-web-deploy", projectId],
    queryFn: async () =>
      (
        await apiClient.get<{ deployment: WebDeploymentRow | null }>(
          `/api/projects/${projectId}/publish/web`
        )
      ).data,
    // Kept current by the workspace's status stream, so it never needs a refetch of its own.
    staleTime: Infinity,
  })
  const stopWebDeploy = useStopWebDeploy(projectId)
  const deployStatus = webDeployQuery.data?.deployment?.status

  const handleCopyUrl = (e: React.MouseEvent, url: string) => {
    e.preventDefault()
    e.stopPropagation()
    navigator.clipboard.writeText(url)
    setCopiedUrl(true)
    setTimeout(() => setCopiedUrl(false), 1500)
  }

  return (
    <Tabs value={tab} onValueChange={(v) => onTabChange(v as PreviewTab)} className="@container h-full min-h-0 gap-0 bg-background">
      {showTabs && (
        <div className="flex h-11 shrink-0 items-center border-b border-border px-1.5">
          <TabsList variant="line" className="h-8">
            <TabsTrigger value="preview" aria-label="Preview" className="px-1.5 @sm:px-2.5">
              <Eye /> <span className="hidden @sm:inline">Preview</span>
            </TabsTrigger>
            <TabsTrigger value="code" aria-label="Code" className="px-1.5 @sm:px-2.5">
              <Code2 /> <span className="hidden @sm:inline">Code</span>
            </TabsTrigger>
            <TabsTrigger value="changes" aria-label="Changes" className="px-1.5 @sm:px-2.5">
              <GitCompare /> <span className="hidden @sm:inline">Changes</span>
            </TabsTrigger>
          </TabsList>
        </div>
      )}

      <TabsContent value="preview" className="relative isolate flex min-h-0 flex-col overflow-hidden bg-[radial-gradient(ellipse_60%_50%_at_50%_0%,color-mix(in_oklch,var(--action),transparent_70%),transparent_70%)]">
        <div aria-hidden className="glow pointer-events-none absolute top-1/2 left-1/2 -z-10 size-180 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(circle,color-mix(in_oklch,var(--action),transparent_45%),transparent_68%)]" />
        <DevicePreview
          screens={screens}
          activeId={activeId}
          onActiveChange={onActiveChange}
          launch={launch}
          platform={platform}
          device={device}
          largeText={largeText}
          reloadKey={reloadKey}
          appName={appName}
          onNotifications={setNotifications}
        />
        <div className="flex shrink-0 justify-center px-3 pb-3">
            <div className="flex flex-wrap items-center justify-center gap-1">
              {(() => {
                const deployment = webDeployQuery.data?.deployment
                if (!deployment) return null
                const status = deployment.status

                if (
                  status === "queued" ||
                  status === "dispatching" ||
                  status === "building" ||
                  status === "deploying"
                ) {
                  const label =
                    status === "deploying"
                      ? "Deploying…"
                      : status === "building"
                      ? "Building…"
                      : "Preparing…"
                  return (
                    <div className="flex items-center gap-1.5 rounded-full border border-border bg-muted/60 px-2.5 py-0.5 text-xs text-muted-foreground">
                      <Spinner className="size-3 text-primary" />
                      <span className="font-medium text-[11px]">{label}</span>
                      <button
                        type="button"
                        title="Stop deployment"
                        aria-label="Stop deployment"
                        disabled={stopWebDeploy.isPending}
                        onClick={() => stopWebDeploy.mutate()}
                        className="rounded-full p-0.5 hover:bg-foreground/10 disabled:opacity-50"
                      >
                        <Square className="size-3" />
                      </button>
                    </div>
                  )
                }

                if (status === "ready" && deployment.url) {
                  let host = deployment.url
                  try {
                    host = new URL(deployment.url).host
                  } catch {}

                  return (
                    <div className="flex items-center rounded-full border border-border bg-muted/40 pl-2 pr-1 py-0.5 text-xs text-muted-foreground transition-colors hover:border-foreground/30 hover:bg-muted">
                      <a
                        href={deployment.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-1.5 font-mono text-[11px] text-foreground hover:underline"
                        title={deployment.url}
                      >
                        <Globe className="size-3 text-emerald-500" />
                        <span className="max-w-[110px] truncate @sm:max-w-[160px]">{host}</span>
                      </a>
                      <button
                        type="button"
                        onClick={(e) => handleCopyUrl(e, deployment.url!)}
                        className="flex size-5 items-center justify-center rounded-full text-muted-foreground hover:text-foreground hover:bg-background/80 transition-colors ml-0.5"
                        title={copiedUrl ? "Copied!" : "Copy Link"}
                        aria-label="Copy Link"
                      >
                        {copiedUrl ? <Check className="size-3 text-emerald-500" /> : <Copy className="size-3" />}
                      </button>
                    </div>
                  )
                }

                return null
              })()}

              <div role="radiogroup" aria-label="Device" className="grid grid-cols-2 items-center rounded-(--r-sm) border border-border p-[3px]">
                {(["ios", "android"] as const).map((p) => (
                  <button
                    key={p}
                    type="button"
                    role="radio"
                    aria-checked={platform === p}
                    aria-label={p === "ios" ? "iPhone" : "Android"}
                    onClick={() => setPlatform(p)}
                    className={cn(
                      "h-6 min-w-16 rounded-[7px] px-3 text-center text-xs font-medium transition-colors",
                      platform === p ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {p === "ios" ? "iPhone" : "Android"}
                  </button>
                ))}
              </div>
              <DevicePicker device={device} phone={phone} largeText={largeText} onDevice={setDeviceId} onLargeText={setLargeText} />
              {viewableRoles && <PreviewRoles roles={viewableRoles} />}
              {notifications && <PreviewReminders {...notifications} />}
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button variant="ghost" size="icon-sm" aria-label="More preview actions" title="More actions">
                      <MoreVertical />
                    </Button>
                  }
                />
                <DropdownMenuContent align="end" className="w-52">
                  <DropdownMenuItem onClick={() => setReloadKey((k) => k + 1)}>
                    <RotateCw /> Restart app
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => {
                      void resetData().then(() => setReloadKey((k) => k + 1))
                    }}
                  >
                    <DatabaseZap /> Reset app data
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => setQrOpen(true)}>
                    <QrCode /> Open on device
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
        </div>
        <RunOnDeviceButton onOpen={() => setQrOpen(true)} errorCount={phoneErrors.length} />
      </TabsContent>

      <TabsContent value="code" className="min-h-0">
        <CodeView tree={files} jumpTo={jumpTo} />
      </TabsContent>

      <TabsContent value="changes" className="min-h-0">
        <ChangesView projectId={projectId} />
      </TabsContent>

      <ExpoQrDialog open={qrOpen} onOpenChange={setQrOpen} projectId={projectId} onFix={onFixDeviceError} />
    </Tabs>
  )
}
