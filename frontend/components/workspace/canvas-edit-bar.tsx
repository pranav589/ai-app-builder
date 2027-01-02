import { Redo2, Undo2 } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Segmented } from "./element-editor/index"

const MODES = [
  { value: "free", label: "Free", title: "Drag anywhere on the screen" },
  { value: "layout", label: "In layout", title: "Drag to reorder: everything else makes room" },
]
const HINTS = [
  ["Shift + click", "select several"],
  ["Alt + drag", "duplicate"],
  ["Shift + drag", "straight"],
  ["Arrows", "nudge"],
  ["Double-click", "edit text"],
  ["Alt", "measure"],
] as const

type Props = { canUndo: boolean; canRedo: boolean; onUndo: () => void; onRedo: () => void; free: boolean; onFreeChange: (free: boolean) => void }

/** Undo and redo for the screen in Edit Mode, what a drag does in it, and the other gestures it takes. */
export function CanvasEditBar({ canUndo, canRedo, onUndo, onRedo, free, onFreeChange }: Props) {
  return (
    <div data-canvas-ui className="absolute bottom-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 rounded-(--r-md) border border-border bg-background p-1 shadow-lg">
      <Button variant="ghost" size="icon-sm" disabled={!canUndo} onClick={onUndo} aria-label="Undo" title="Undo (Ctrl + Z)">
        <Undo2 />
      </Button>
      <Button variant="ghost" size="icon-sm" disabled={!canRedo} onClick={onRedo} aria-label="Redo" title="Redo (Ctrl + Shift + Z)">
        <Redo2 />
      </Button>
      <Segmented label="What dragging does" className="w-36" value={free ? "free" : "layout"} options={MODES} onChange={(v) => onFreeChange(v === "free")} />
      <ul className="hidden items-center gap-3 border-l border-border py-1 pr-2 pl-3 text-xs whitespace-nowrap text-muted-foreground @min-[78rem]:flex">
        <li>
          <span className="font-medium text-foreground">Ctrl + drag</span> {free ? "reorder" : "place freely"}
        </li>
        {HINTS.map(([key, does]) => (
          <li key={key}>
            <span className="font-medium text-foreground">{key}</span> {does}
          </li>
        ))}
      </ul>
    </div>
  )
}
