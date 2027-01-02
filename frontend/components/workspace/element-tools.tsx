import * as React from "react"
import { cn } from "cn"

import type { SelectedElement } from "@app/shared/preview/protocol"
import type { InlineEditing } from "./canvas-panel"
import { ElementEditor } from "./element-editor"
import { useElementDraft, type TabId } from "./element-editor/index"
import { ElementToolbar } from "./element-toolbar"
import type { ElementPlace } from "./floating-toolbar"

/** How much of the canvas the docked panel takes. */
export const TOOLS_PANEL_WIDTH = 340

type Props = {
  element: SelectedElement
  screenName: string
  inline: InlineEditing
  place: ElementPlace
  /** Something is being dragged. */
  hidden: boolean
  /** Whether the full panel is open, in place of the toolbar. */
  open: boolean
  onOpenChange: (open: boolean) => void
  isMobile: boolean
}

/** What can be done to the selected element: the few usual things in a toolbar beside it, or everything in a panel. */
export function ElementTools(props: Props) {
  // The values are read again after each change made on the screen; the person stays on the tab they had open.
  const opened = React.useRef<{ eid: string; tab: TabId } | null>(null)
  const [positioning, setPositioning] = React.useState<string | null>(null)
  const { eid } = props.element
  const position = { open: positioning === eid, onOpenChange: (open: boolean) => setPositioning(open ? eid : null) }
  return <Tools key={props.inline.elementKey} {...props} opened={opened} position={position} />
}

function Tools({ element, screenName, inline, place, hidden, open, onOpenChange, isMobile, opened, position }: Props & { position: { open: boolean; onOpenChange: (open: boolean) => void }; opened: React.RefObject<{ eid: string; tab: TabId } | null> }) {
  const draft = useElementDraft(element, inline.onChange)
  if (!open) return <ElementToolbar draft={draft} place={place} hidden={hidden} position={position} onUnplace={inline.onUnplace} onAlign={inline.onAlign} onPin={inline.onPin} onMore={() => onOpenChange(true)} onViewCode={inline.onViewCode} onAskAI={inline.onAskAI} disabledAI={inline.aiDisabled} />
  return (
    <div
      data-canvas-ui
      className={cn(
        "absolute z-20 flex flex-col overflow-hidden border-border bg-background",
        isMobile ? "inset-x-0 bottom-0 max-h-[60dvh] rounded-t-(--r-lg) border-t shadow-2xl transition-opacity" : "inset-y-0 right-0 border-l",
        isMobile && hidden && "pointer-events-none opacity-40"
      )}
      style={isMobile ? undefined : { width: TOOLS_PANEL_WIDTH }}
    >
      <ElementEditor
        draft={draft}
        screenName={screenName}
        onSelectParent={inline.onSelectParent}
        advanced={inline.advanced}
        onAdvancedChange={inline.onAdvancedChange}
        onClose={() => onOpenChange(false)}
        onViewCode={inline.onViewCode}
        onAskAI={inline.onAskAI}
        disabledAI={inline.aiDisabled}
        initialTab={opened.current?.eid === element.eid ? opened.current.tab : undefined}
        onTabChange={(tab) => (opened.current = { eid: element.eid, tab })}
      />
    </div>
  )
}
