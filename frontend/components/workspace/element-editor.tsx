"use client"

import * as React from "react"
import {
  ArrowUp,
  Code2,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react"
import { cn } from "cn"

import { Button } from "@/components/ui/button"
import { elementKind, elementName } from "@app/shared/preview/element-names"

import {
  AskAI,
  BorderSection,
  ChoicesSection,
  ColorsSection,
  EffectsSection,
  ImageSection,
  KIND_ICON,
  LayoutSection,
  Section,
  SpacingSection,
  TABS,
  TextSection,
  type ElementEditorProps,
  type TabId,
} from "./element-editor/index"

/**
 * Every property of the selected element, opened with More on its toolbar: Colors, Spacing, Layout, Border and Effects
 * (plus Text for text), one tab at a time, or every section in one list in
 * Advanced. Every change shows in the screen immediately (`onChange`); the
 * workspace saves them when Edit Mode is closed with Done.
 */
export function ElementEditor({
  draft,
  screenName,
  advanced,
  onAdvancedChange,
  onClose,
  onSelectParent,
  onViewCode,
  onAskAI,
  disabledAI,
  initialTab,
  onTabChange,
}: ElementEditorProps) {
  const { element } = draft
  const kind = elementKind(element.tag)
  const isImage = kind === "image" || Boolean(element.imageSrc)
  const canEditText = element.text !== null
  const { canStyle, hasText } = draft
  const isFlex = element.styles.display === "flex"

  const tabs = TABS.filter((t) => (t.id === "image" ? isImage : t.id === "choices" ? Object.keys(element.props).length > 0 : t.id === "text" ? canEditText || (canStyle && hasText) : canStyle))
  const [tab, setTab] = React.useState<TabId>(() => initialTab ?? (isImage ? "image" : canEditText ? "text" : "colors"))
  const [aiOpen, setAiOpen] = React.useState(false)
  const [aiText, setAiText] = React.useState("")

  const sendAI = () => {
    const t = aiText.trim()
    if (!t || disabledAI) return
    onAskAI(t)
    setAiText("")
  }

  const sectionBody: Record<TabId, React.ReactNode> = {
    image: <ImageSection currentImage={draft.currentImage} origImage={draft.origImage} onApplyImageSrc={draft.applyImageSrc} onRevertImage={draft.revertImage} />,
    choices: <ChoicesSection draft={draft} />,
    text: <TextSection text={canEditText ? draft.text : null} onChangeText={draft.changeText} canEditStyle={canStyle} vals={draft.vals} onSet={draft.set} onSetPx={draft.setPx} n={draft.n} />,
    colors: <ColorsSection hasText={hasText} draft={draft} />,
    spacing: <SpacingSection vals={draft.vals} n={draft.n} onSetPx={draft.setPx} />,
    layout: <LayoutSection sizeMode={draft.sizeMode} onSetSize={draft.setSize} vals={draft.vals} n={draft.n} onSetPx={draft.setPx} onSet={draft.set} isFlex={isFlex} />,
    border: <BorderSection draft={draft} />,
    effects: <EffectsSection vals={draft.vals} shadow={draft.shadow} onSet={draft.set} onApplyShadow={draft.applyShadow} />,
  }

  const activeTab = tabs.some((t) => t.id === tab) ? tab : (tabs[0]?.id ?? (isImage ? "image" : "colors"))

  const KindIcon = KIND_ICON[kind]
  const title = elementName(element.tag)

  return (
    <div
      role="dialog"
      aria-label={`Edit ${title}`}
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background text-foreground"
    >
      {/* Header */}
      <div className="flex shrink-0 items-center gap-2.5 px-3 pt-3 pb-2.5">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-(--r-md) bg-primary/10 text-primary">
          <KindIcon className="size-[18px]" />
        </span>
        <div className="min-w-0 flex-1 leading-tight">
          <p className="truncate text-sm font-semibold" title={element.text ?? title}>{title}</p>
          <p className="flex items-center gap-1 truncate text-xs text-muted-foreground" aria-live="polite">
            <span className="truncate">{screenName ?? "Screen"}</span>
          </p>
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="Select parent" title={element.parent ? `Select parent (${elementName(element.parent)})` : "No parent to select"} disabled={!element.parent} onClick={onSelectParent}>
          <ArrowUp />
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label="Reset changes" title="Reset changes to this element" disabled={!draft.dirty} onClick={draft.reset}>
          <RotateCcw />
        </Button>
        <Button
          variant={advanced ? "secondary" : "ghost"}
          size="icon-sm"
          aria-pressed={advanced}
          aria-label={advanced ? "Switch to quick edit" : "Switch to advanced edit"}
          title={advanced ? "Quick edit" : "Advanced edit: every property"}
          onClick={() => onAdvancedChange(!advanced)}
        >
          <SlidersHorizontal />
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label="Close editor" title="Close: back to the toolbar" onClick={onClose}>
          <X />
        </Button>
      </div>

      {/* Tabs (quick edit) */}
      {!advanced && !aiOpen && tabs.length > 1 && (
        <div role="tablist" aria-label="Properties" className="flex shrink-0 gap-1 border-b border-border px-2 pb-2">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={activeTab === t.id}
              onClick={() => {
                setTab(t.id)
                onTabChange?.(t.id)
              }}
              className={cn(
                "flex min-w-0 flex-1 flex-col items-center gap-1 rounded-(--r-md) py-1.5 text-[11px] font-medium transition-colors",
                activeTab === t.id ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground"
              )}
            >
              <t.icon className="size-[18px]" />
              {t.label}
            </button>
          ))}
        </div>
      )}
      {(advanced || aiOpen || tabs.length <= 1) && <div className="shrink-0 border-b border-border" />}

      {/* Body */}
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {aiOpen ? (
          <AskAI value={aiText} onChange={setAiText} onSend={() => { sendAI(); setAiOpen(false) }} disabled={disabledAI} />
        ) : !tabs.length ? (
          <p className="text-xs text-muted-foreground">This part draws itself from your app. Use Edit with AI to change how it looks.</p>
        ) : advanced ? (
          <>
            {tabs.map((t) => (
              <Section key={t.id} icon={t.icon} title={t.id === "text" ? "Text" : t.label}>
                {sectionBody[t.id]}
              </Section>
            ))}
          </>
        ) : (
          sectionBody[activeTab]
        )}
      </div>

      {/* Footer */}
      <div className="flex shrink-0 items-center gap-2 border-t border-border p-2.5">
        <Button variant="ghost" size="icon" aria-label="View in Code tab" title="View in Code tab" onClick={onViewCode} className="size-10 shrink-0">
          <Code2 />
        </Button>
        <button
          type="button"
          aria-pressed={aiOpen}
          onClick={() => setAiOpen((o) => !o)}
          className="flex h-10 flex-1 items-center justify-center gap-2 rounded-(--r-md) bg-linear-to-r from-primary to-violet-500 text-sm font-medium text-primary-foreground shadow-sm transition-[filter,box-shadow] hover:brightness-110 focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none"
        >
          <Sparkles className="size-4" />
          {aiOpen ? "Back to properties" : "Edit with AI"}
        </button>
      </div>
    </div>
  )
}
