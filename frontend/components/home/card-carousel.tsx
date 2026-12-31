"use client"

import * as React from "react"

import { cn } from "@/lib/utils"

/**
 * Cards in a grid, or on phones a swipeable row with the current card centred.
 * Swiping is native scrolling and the depth effect is a CSS scroll-driven animation (globals.css),
 * so it stays smooth while a card's live preview is mounting on the main thread.
 */
export function CardCarousel({ children, showPosition = true }: { children: React.ReactNode; showPosition?: boolean }) {
  const [current, setCurrent] = React.useState(0)
  const slides = React.Children.toArray(children)
  const many = slides.length > 1
  const active = Math.min(current, slides.length - 1)

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const [first, second] = Array.from(e.currentTarget.children) as HTMLElement[]
    if (second) setCurrent(Math.max(0, Math.round(e.currentTarget.scrollLeft / (second.offsetLeft - first.offsetLeft))))
  }

  return (
    <div>
      <div
        onScroll={handleScroll}
        className={cn(
          "sm:grid sm:grid-cols-2 sm:gap-6 lg:grid-cols-3",
          many &&
            "max-sm:-mx-6 max-sm:flex max-sm:snap-x max-sm:snap-mandatory max-sm:gap-3 max-sm:overflow-x-auto max-sm:overscroll-x-contain max-sm:px-10 max-sm:py-1 max-sm:scrollbar-none"
        )}
      >
        {slides.map((slide, i) => (
          <div key={React.isValidElement(slide) ? slide.key : i} className={cn("min-w-0", many && "carousel-slide max-sm:w-full max-sm:shrink-0 max-sm:snap-center")}>
            {slide}
          </div>
        ))}
      </div>

      {many && showPosition && (
        <div className="mt-5 flex items-center justify-center gap-3 sm:hidden">
          <div aria-hidden className="h-1 w-28 overflow-hidden rounded-full bg-foreground/10">
            <div
              className="h-full rounded-full bg-primary transition-transform duration-500 ease-(--ease-out) motion-reduce:transition-none"
              style={{ width: `${100 / slides.length}%`, transform: `translateX(${active * 100}%)` }}
            />
          </div>
          <p className="font-mono text-xs text-muted-foreground tabular-nums">
            {active + 1} of {slides.length}
          </p>
        </div>
      )}
    </div>
  )
}
