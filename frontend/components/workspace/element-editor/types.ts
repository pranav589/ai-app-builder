import type * as React from "react"
import type { EditableProps } from "@app/shared/preview/kit-props"
import type { ElementDraft } from "./use-element-draft"

/** Every style value is held as the CSS string it was read as / will be sent as. */
export type Vals = Record<string, string>

export type Shadow = { y: number; blur: number; opacity: number }

export type Option = {
  value: string
  label?: string
  icon?: React.ComponentType<{ className?: string }>
  title?: string
}

export type TabId = "image" | "choices" | "text" | "colors" | "spacing" | "layout" | "border" | "effects"

export type PendingEdit = { props?: EditableProps; text?: string; style?: Record<string, string>; imageSrc?: string }

export type SizeMode = "auto" | "fill" | "fixed"

export interface ElementEditorProps {
  /** The tab to open on; by default the one for the kind of element. */
  initialTab?: TabId
  onTabChange?: (tab: TabId) => void
  draft: ElementDraft
  screenName?: string
  advanced: boolean
  onAdvancedChange: (advanced: boolean) => void
  onClose: () => void
  onSelectParent: () => void
  onViewCode: () => void
  /** Sends an instruction about this element to the AI (through the chat). */
  onAskAI: (instruction: string) => void
  disabledAI?: boolean
}
