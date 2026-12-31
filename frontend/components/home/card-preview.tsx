"use client"

import * as React from "react"
import { Sparkles } from "lucide-react"

import { AppRuntimeProvider } from "@/components/workspace/app-runtime"
import { ScreenView } from "@/components/workspace/screen-mock"
import { plannedRoutesFromScreens, projectFilesFromDoc, readAppDoc } from "@app/shared/app-runtime/app-doc"
import { activeThemeOf } from "@app/shared/app-runtime/theme"

// Cards flying past during a scroll must not mount a runtime (fonts, images,
// data calls); only ones that stay visible this long do.
const MOUNT_DWELL_MS = 250

/** True while the element has been in view for MOUNT_DWELL_MS; false again once it leaves. */
function useInView<T extends HTMLElement>() {
  const ref = React.useRef<T>(null)
  const [inView, setInView] = React.useState(false)
  React.useEffect(() => {
    const el = ref.current
    if (!el) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const io = new IntersectionObserver(
      ([entry]) => {
        clearTimeout(timer)
        if (entry.isIntersecting) timer = setTimeout(() => setInView(true), MOUNT_DWELL_MS)
        else setInView(false)
      },
      { rootMargin: "100px" }
    )
    io.observe(el)
    return () => {
      clearTimeout(timer)
      io.disconnect()
    }
  }, [])
  return { ref, inView }
}

export function PlaceholderPreview() {
  return (
    <div className="space-y-3 p-5">
      <div className="flex items-center gap-2.5">
        <span className="flex size-8 items-center justify-center rounded-(--r-sm) bg-primary text-primary-foreground">
          <Sparkles className="size-4" />
        </span>
        <div className="space-y-1.5">
          <div className="h-1.5 w-16 rounded-full bg-[#1c1c1c]/20" />
          <div className="h-1.5 w-10 rounded-full bg-[#1c1c1c]/10" />
        </div>
      </div>
      <div className="h-14 rounded-(--r-md) bg-[#1c1c1c]/10" />
      <div className="h-2 w-full rounded-full bg-[#1c1c1c]/10" />
      <div className="h-2 w-2/3 rounded-full bg-[#1c1c1c]/10" />
    </div>
  )
}

/** The lit panel and app window of a card. Its children mount only while the card is in view (and unmount when it scrolls away). */
export function CardPreviewFrame({ children }: { children: React.ReactNode }) {
  const { ref, inView } = useInView<HTMLDivElement>()
  return (
    <div ref={ref} className="relative flex h-72 items-end justify-center overflow-hidden" style={{ background: "var(--lit)" }}>
      <div className="zoom h-60 w-64 max-w-[86%] overflow-hidden rounded-t-[26px] bg-[#f1f1ef] text-[#1c1c1c] shadow-[0_-10px_40px_-10px_rgba(0,0,0,0.35)]">
        {inView ? children : <PlaceholderPreview />}
      </div>
    </div>
  )
}

/**
 * A live mini render of a project's first screen, for inside a CardPreviewFrame. Always reflects the latest generated screens
 * (no captured/stale screenshot) by reusing the same sandboxed runtime the
 * workspace preview and canvas use.
 */
export function CardPreview({
  projectId,
  name,
  previewScreens,
}: {
  projectId: string
  name: string
  previewScreens: unknown
}) {
  const doc = React.useMemo(() => readAppDoc(previewScreens), [previewScreens])
  const screen = doc.screens.find((s) => s.state === "ready") ?? doc.screens[0] ?? null
  const files = React.useMemo(() => projectFilesFromDoc(doc), [doc])
  const theme = activeThemeOf(doc.themes)

  if (!screen) return <PlaceholderPreview />
  return (
    <AppRuntimeProvider
      appId={projectId}
      theme={theme}
      themes={doc.themes?.themes ?? (theme ? [theme] : [])}
      dataModel={doc.data ?? null}
      backendConfig={{ provider: "local" }}
      files={files}
      planned={plannedRoutesFromScreens(doc.screens)}
      active
    >
      {/* ScreenView scales the whole 390x844 device to fit its parent. A full-height box makes it fill the width, and the crop shows just the top of the app. */}
      <div className="aspect-[390/844] w-full">
        <ScreenView id={screen.id} name={screen.name} state={screen.state} code={screen.code} error={screen.error} appName={name} />
      </div>
    </AppRuntimeProvider>
  )
}
