"use client"

import { Check } from "lucide-react"

import { cn } from "cn"
import { Skeleton } from "@/components/ui/skeleton"
import { useDesignPresets, type PresetOption } from "@/hooks/use-design-presets"

/** The ten design presets as a selectable list; `selectedId` marks the one in use. */
export function PresetList({
  selectedId,
  disabled,
  onSelect,
  className,
}: {
  selectedId?: string
  disabled?: boolean
  onSelect: (preset: PresetOption) => void
  className?: string
}) {
  const { data: presets } = useDesignPresets()

  if (!presets) return <Skeleton className={cn("h-48 w-full", className)} />

  return (
    <ul className={cn("grid gap-1.5 sm:grid-cols-2", className)}>
      {presets.map((preset) => {
        const selected = preset.id === selectedId
        return (
          <li key={preset.id}>
            <button
              type="button"
              disabled={disabled}
              aria-pressed={selected}
              onClick={() => onSelect(preset)}
              className={cn(
                "flex w-full items-start gap-2.5 rounded-(--r-sm) border border-border p-2 text-left transition-colors hover:bg-muted disabled:opacity-50",
                selected && "border-primary bg-muted"
              )}
            >
              <span className="mt-0.5 flex shrink-0 overflow-hidden rounded-full border border-border" aria-hidden>
                {preset.swatches.map((color, i) => (
                  <span key={i} className="size-4" style={{ backgroundColor: color }} />
                ))}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5 text-sm font-medium">
                  {preset.name}
                  {selected && <Check className="size-3.5 text-primary" />}
                </span>
                <span className="line-clamp-2 text-xs text-muted-foreground">{preset.bestFor}</span>
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}
