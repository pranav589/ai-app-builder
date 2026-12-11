// lottie-react-native for the preview: the SVG-only light build of lottie-web
// behind the few props the platform's animation module uses (animation/index.tsx).
import * as React from "react"
import type { AnimationItem } from "lottie-web/build/player/lottie_light"

type LottieViewProps = {
  source: { uri: string }
  autoPlay?: boolean
  loop?: boolean
  progress?: number
  onAnimationLoaded?: () => void
  onAnimationFailure?: (error: string) => void
  style?: React.CSSProperties
}

export function LottieView({ source, autoPlay, loop, progress, onAnimationLoaded, onAnimationFailure, style }: LottieViewProps) {
  const box = React.useRef<HTMLDivElement>(null)
  // The latest callbacks and flags, read once the file has loaded: they change on every render and must not restart the download.
  const latest = React.useRef({ autoPlay, loop, progress, onAnimationLoaded, onAnimationFailure })
  latest.current = { autoPlay, loop, progress, onAnimationLoaded, onAnimationFailure }
  const uri = source.uri
  React.useEffect(() => {
    const container = box.current
    if (!container) return
    let anim: AnimationItem | undefined
    let cancelled = false
    fetch(uri)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("HTTP " + res.status))))
      .then(async (data: unknown) => {
        // Loaded only now: lottie-web draws on a canvas as it initializes, which the headless render check (it never gets this far, its fetch stays pending) can't do.
        const { default: lottie } = await import("lottie-web/build/player/lottie_light")
        if (cancelled) return
        const now = latest.current
        anim = lottie.loadAnimation({ container, renderer: "svg", loop: now.loop, autoplay: now.autoPlay && now.progress === undefined, animationData: data })
        if (now.progress !== undefined) anim.goToAndStop(now.progress * anim.totalFrames, true)
        now.onAnimationLoaded?.()
      })
      .catch((e: unknown) => {
        if (!cancelled) latest.current.onAnimationFailure?.(e instanceof Error ? e.message : String(e))
      })
    return () => {
      cancelled = true
      anim?.destroy()
    }
  }, [uri])
  return <div ref={box} style={style} />
}
