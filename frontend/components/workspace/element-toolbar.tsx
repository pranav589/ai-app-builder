import * as React from "react"
import { AlignCenter, AlignLeft, AlignRight, Bold, Code2, ImageIcon, Magnet, SlidersHorizontal, Sparkles, SquareDashed, SwatchBook } from "lucide-react"
import { cn } from "cn"

import { Button } from "@/components/ui/button"
import { elementKind, elementName } from "@app/shared/preview/element-names"
import { AskAI, BorderSection, ChoicesSection, ColorButton, NumberBox, Segmented, Toggle, ToolPopover, type ElementDraft } from "./element-editor/index"

/** Where the element is in the canvas, and the top and bottom of the phone screen it's on. */
export type ElementPlace = { centerX: number; top: number; bottom: number; screenTop: number; screenBottom: number }

const HEIGHT = 46
const EDGE = 8
const GAP = 14
/** Clears the size label, which is under the element, or above one that reaches the bottom of the screen. */
const LABEL = 26
/** Clears the theme menu at the top of the canvas. */
const TOP_BAR = 60
/** Clears the undo bar at the bottom. */
const BOTTOM_BAR = 62

const InkColor = ({ draft }: { draft: ElementDraft }) => <ColorButton label={draft.element.text === null ? "Color" : "Text color"} hex={draft.vals.color} token={draft.tokens.color} onPick={(c) => draft.setColor("color", c)} />

const TextTools = ({ draft }: { draft: ElementDraft }) => {
  const { vals, set, setPx, n } = draft
  const bold = Number(vals.fontWeight) >= 600
  return (
    <>
      <InkColor draft={draft} />
      <NumberBox label="Font size" className="w-[68px]" value={n("fontSize")} min={8} max={96} suffix="px" onChange={(v) => setPx("fontSize", v)} />
      <Toggle pressed={bold} label="Bold" icon={Bold} onClick={() => set({ fontWeight: bold ? "400" : "700" })} />
      <Segmented
        label="Text alignment"
        className="w-24"
        value={vals.textAlign}
        options={[{ value: "left", icon: AlignLeft, title: "Left" }, { value: "center", icon: AlignCenter, title: "Center" }, { value: "right", icon: AlignRight, title: "Right" }]}
        onChange={(v) => set({ textAlign: v })}
      />
    </>
  )
}

const BoxTools = ({ draft }: { draft: ElementDraft }) => (
  <>
    <ColorButton label="Fill" hex={draft.vals.backgroundColor} token={draft.tokens.backgroundColor} allowNone onPick={(c) => draft.setColor("backgroundColor", c)} />
    <ToolPopover label="Corners and border" trigger={<SquareDashed />}>
      <BorderSection draft={draft} />
    </ToolPopover>
  </>
)

/** The usual changes to the selected element, in one row beside it. Everything else is in the panel More opens. */
export function ElementToolbar({
  draft,
  place,
  hidden,
  onUnplace,
  onMore,
  onViewCode,
  onAskAI,
  disabledAI,
}: {
  draft: ElementDraft
  place: ElementPlace
  hidden: boolean
  onUnplace: () => void
  onMore: () => void
  onViewCode: () => void
  onAskAI: (instruction: string) => void
  disabledAI: boolean
}) {
  const { element } = draft
  const kind = elementKind(element.tag)
  const ref = React.useRef<HTMLDivElement>(null)
  const [width, setWidth] = React.useState(0)
  React.useLayoutEffect(() => setWidth(ref.current?.offsetWidth ?? 0), [])
  const [ask, setAsk] = React.useState("")

  const minTop = Math.max(TOP_BAR, place.screenTop)
  const above = place.top - GAP - HEIGHT - (place.bottom + LABEL > place.screenBottom ? LABEL : 0)
  const offScreen = place.bottom < place.screenTop || place.top > place.screenBottom
  const isImage = !element.kit && (kind === "image" || !!element.imageSrc)
  const choices = Object.keys(element.props).length > 0
  const hasMore = draft.canStyle || choices || element.text !== null

  return (
    <div
      ref={ref}
      data-canvas-ui
      role="toolbar"
      aria-label={`${elementName(element.tag)} tools`}
      // Keeps the keyboard with the screen, so its shortcuts still work after a click here.
      onMouseDown={(e) => !(e.target as HTMLElement).closest("input, textarea, label") && e.preventDefault()}
      className={cn(
        "absolute z-20 flex w-max items-center gap-0.5 rounded-(--r-md) border border-border bg-background p-1 shadow-lg transition-opacity duration-150",
        (hidden || offScreen) && "pointer-events-none opacity-0"
      )}
      style={{
        height: HEIGHT,
        left: `clamp(${EDGE}px, ${place.centerX - width / 2}px, calc(100% - ${width + EDGE}px))`,
        top: above >= minTop ? `min(${above}px, calc(100% - ${HEIGHT + BOTTOM_BAR}px))` : `max(${minTop}px, min(${place.bottom + GAP + LABEL}px, calc(100% - ${HEIGHT + BOTTOM_BAR}px)))`,
      }}
    >
      {choices && (
        <ToolPopover label="Style" trigger={<SwatchBook />}>
          <ChoicesSection draft={draft} />
        </ToolPopover>
      )}
      {draft.canStyle && (
        <>
          {element.kit && kind !== "text" && draft.hasText && <InkColor draft={draft} />}
          {isImage ? <Toggle pressed={false} label="Replace image" icon={ImageIcon} onClick={onMore} /> : kind === "text" ? <TextTools draft={draft} /> : kind !== "icon" && <BoxTools draft={draft} />}
          <span className="mx-0.5 h-5 w-px bg-border" />
        </>
      )}
      {element.placed && <Toggle pressed={false} label="Put back in the layout" icon={Magnet} onClick={onUnplace} />}
      <ToolPopover label="Ask AI to change this" trigger={<Sparkles className="text-primary" />}>
        <AskAI value={ask} onChange={setAsk} onSend={() => onAskAI(ask.trim())} disabled={disabledAI} />
      </ToolPopover>
      <Toggle pressed={false} label="View in Code tab" icon={Code2} onClick={onViewCode} />
      {hasMore && (
        <Button type="button" variant="ghost" size="sm" aria-label="More properties" title="Every property" onClick={onMore}>
          <SlidersHorizontal /> More
        </Button>
      )}
    </div>
  )
}
