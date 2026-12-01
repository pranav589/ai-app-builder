"use client"

import * as React from "react"
import { cn } from "cn"

export type StageLayer = { id: string; node: React.ReactNode }

function Layer({
  active,
  side,
  instant,
  children,
}: {
  active: boolean
  side: "before" | "after"
  /** Mounted with the stage: no entrance, it's simply there. */
  instant: boolean
  children: React.ReactNode
}) {
  // A layer opened later mounts off to its side for one frame, so it has somewhere to slide in from.
  const [settled, setSettled] = React.useState(instant)
  React.useEffect(() => {
    if (instant) return
    const id = requestAnimationFrame(() => setSettled(true))
    return () => cancelAnimationFrame(id)
  }, [instant])
  const shown = active && settled

  return (
    <div
      inert={!shown}
      className={cn(
        "absolute inset-0 transition-[opacity,translate,visibility] duration-200 ease-(--ease-out) motion-reduce:transition-none",
        shown ? "visible translate-x-0 opacity-100" : cn("invisible opacity-0", side === "before" ? "-translate-x-4" : "translate-x-4")
      )}
    >
      {children}
    </div>
  )
}

const EXIT_MS = 220

/**
 * The workspace stage. Only the open tab is mounted, plus the one just left until
 * its exit finishes, so a tab that isn't on screen costs nothing. Switching slides
 * both across: layers before the active one wait on its left, layers after it on
 * its right.
 */
export function StageLayers({ active, layers }: { active: string; layers: StageLayer[] }) {
  // The tab present when the stage mounts is simply there; any later arrival slides in.
  const [initial, setInitial] = React.useState<string | null>(active)
  const [mounted, setMounted] = React.useState(() => new Set([active]))
  if (!mounted.has(active)) setMounted(new Set(mounted).add(active))
  const activeIndex = layers.findIndex((l) => l.id === active)

  React.useEffect(() => {
    const frame = requestAnimationFrame(() => setInitial(null))
    return () => cancelAnimationFrame(frame)
  }, [])

  React.useEffect(() => {
    const timer = setTimeout(() => setMounted(new Set([active])), EXIT_MS)
    return () => clearTimeout(timer)
  }, [active])

  return (
    <div className="relative h-full overflow-hidden">
      {layers.map((layer, i) =>
        mounted.has(layer.id) ? (
          <Layer key={layer.id} active={i === activeIndex} side={i < activeIndex ? "before" : "after"} instant={layer.id === initial}>
            {layer.node}
          </Layer>
        ) : null
      )}
    </div>
  )
}
