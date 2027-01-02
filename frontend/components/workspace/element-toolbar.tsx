import * as React from "react"
import { AlignCenter, AlignLeft, AlignRight, Bold, Code2, ImageIcon, Magnet, SlidersHorizontal, Sparkles, SquareDashed, SwatchBook } from "lucide-react"

import { Button } from "@/components/ui/button"
import type { Align, Pin } from "@app/shared/preview/protocol"
import { elementKind, elementName } from "@app/shared/preview/element-names"
import { AskAI, BorderSection, ChoicesSection, ColorButton, NumberBox, Segmented, Toggle, ToolPopover, type ElementDraft } from "./element-editor/index"
import { FloatingToolbar, type ElementPlace } from "./floating-toolbar"
import { PositionTools } from "./position-tools"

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
  position,
  onUnplace,
  onAlign,
  onPin,
  onMore,
  onViewCode,
  onAskAI,
  disabledAI,
}: {
  draft: ElementDraft
  place: ElementPlace
  hidden: boolean
  /** Whether the position tools are open: they stay so from one change to the next. */
  position: { open: boolean; onOpenChange: (open: boolean) => void }
  onUnplace: () => void
  onAlign: (how: Align) => void
  onPin: (axis: "x" | "y", to: Pin) => void
  onMore: () => void
  onViewCode: () => void
  onAskAI: (instruction: string) => void
  disabledAI: boolean
}) {
  const { element } = draft
  const kind = elementKind(element.tag)
  const [ask, setAsk] = React.useState("")

  const isImage = !element.kit && (kind === "image" || !!element.imageSrc)
  const choices = Object.keys(element.props).length > 0
  const hasMore = draft.canStyle || choices || element.text !== null

  return (
    <FloatingToolbar label={`${elementName(element.tag)} tools`} place={place} hidden={hidden}>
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
      {element.parent !== null && <PositionTools {...position} pins={element.pins} onAlign={onAlign} onPin={onPin} />}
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
    </FloatingToolbar>
  )
}
