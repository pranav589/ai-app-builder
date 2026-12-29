"use client"

import { BotIcon, CheckCheckIcon, ChevronDownIcon, ChevronRightIcon, DatabaseIcon, GlobeIcon, ImageIcon, LayersIcon, SmartphoneIcon, WorkflowIcon } from "lucide-react"
import { useState } from "react"

import type { SpanKind, TraceSpan } from "@app/shared/trace-types"
import { TraceDescription, TraceIcon, TraceLine, TraceTitle } from "@/components/ui/trace"
import { cn } from "@/lib/utils"
import { formatMs, formatTokens } from "./format"

const ICONS: Record<SpanKind, typeof BotIcon> = { turn: WorkflowIcon, step: LayersIcon, screen: SmartphoneIcon, llm: BotIcon, check: CheckCheckIcon, browser: GlobeIcon, db: DatabaseIcon, image: ImageIcon }

/** Kinds that can be hidden. A turn, its steps and its screens always show: they hold the rest together. */
const FILTERS: { kind: SpanKind; label: string }[] = [
  { kind: "llm", label: "Model calls" },
  { kind: "check", label: "Checks" },
  { kind: "browser", label: "Chromium" },
  { kind: "db", label: "Database" },
  { kind: "image", label: "Photos" },
]

type Node = { span: TraceSpan; depth: number; children: number }

/** The turn's spans in tree order, leaving out what is under a collapsed one. What is under a hidden kind moves up a level. */
function rowsOf(spans: TraceSpan[], rootId: string, collapsed: Set<string>, hidden: Set<SpanKind>): Node[] {
  const children = new Map<string, TraceSpan[]>()
  const ids = new Set(spans.map((s) => s.id))
  for (const s of spans) {
    if (s.id === rootId) continue
    // A span whose parent was dropped from the queue still shows, under the turn.
    const parent = s.parentId && ids.has(s.parentId) ? s.parentId : rootId
    children.set(parent, [...(children.get(parent) ?? []), s])
  }
  const rows: Node[] = []
  const walk = (span: TraceSpan, depth: number) => {
    const below = children.get(span.id) ?? []
    if (hidden.has(span.kind)) return below.forEach((c) => walk(c, depth))
    rows.push({ span, depth, children: below.length })
    if (!collapsed.has(span.id)) below.forEach((c) => walk(c, depth + 1))
  }
  const root = spans.find((s) => s.id === rootId)
  if (root) walk(root, 0)
  else (children.get(rootId) ?? []).forEach((c) => walk(c, 0))
  return rows
}

/** One turn as a tree, each line with a bar showing when it ran within the turn. */
export function SpanTree({ spans, turnId, selected, onSelect }: { spans: TraceSpan[]; turnId: string; selected: string | null; onSelect: (id: string) => void }) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [hidden, setHidden] = useState<Set<SpanKind>>(new Set())
  const startOf = (s: TraceSpan) => new Date(s.startedAt).getTime()
  const from = Math.min(...spans.map(startOf))
  const total = Math.max(1, Math.max(...spans.map((s) => startOf(s) + (s.durationMs ?? 0))) - from)
  const toggled = <T,>(current: Set<T>, value: T) => {
    const next = new Set(current)
    if (!next.delete(value)) next.add(value)
    return next
  }
  const filters = FILTERS.map((f) => ({ ...f, count: spans.filter((s) => s.kind === f.kind).length })).filter((f) => f.count)

  return (
    <div className="space-y-2">
      <div role="group" aria-label="Kinds of step to show" className="flex flex-wrap gap-1.5">
        {filters.map(({ kind, label, count }) => (
          <button
            key={kind}
            type="button"
            aria-pressed={!hidden.has(kind)}
            onClick={() => setHidden((current) => toggled(current, kind))}
            className={cn("rounded-md border px-2 py-0.5 text-xs tabular-nums", hidden.has(kind) ? "text-muted-foreground line-through" : "bg-muted")}
          >
            {label} {count}
          </button>
        ))}
      </div>
      <ul className="space-y-px">
        {rowsOf(spans, turnId, collapsed, hidden).map(({ span, depth, children }) => {
          const Icon = ICONS[span.kind]
          const left = ((startOf(span) - from) / total) * 100
          const width = Math.max(0.5, ((span.durationMs ?? 0) / total) * 100)
          const Chevron = collapsed.has(span.id) ? ChevronRightIcon : ChevronDownIcon
          return (
            <li key={span.id} className={cn("flex items-center rounded-md", selected === span.id ? "bg-muted" : "hover:bg-muted/50")}>
              <div className="flex w-[60%] min-w-0 items-center" style={{ paddingLeft: depth * 16 }}>
                {children ? (
                  <button type="button" aria-label={`${collapsed.has(span.id) ? "Expand" : "Collapse"} ${span.name}`} onClick={() => setCollapsed((current) => toggled(current, span.id))} className="flex size-6 shrink-0 items-center justify-center text-muted-foreground">
                    <Chevron className="size-3.5" />
                  </button>
                ) : (
                  <span className="size-6 shrink-0" />
                )}
                <button type="button" title={span.name} onClick={() => onSelect(span.id)} className="min-w-0 flex-1 py-1 text-left">
                  <TraceLine status={span.status === "ok" ? undefined : span.status}>
                    <TraceIcon>
                      <Icon />
                    </TraceIcon>
                    <TraceTitle>{span.name}</TraceTitle>
                    <TraceDescription className="text-xs">
                      {formatMs(span.durationMs)}
                      {(span.queueMs ?? 0) >= 100 && ` · waited ${formatMs(span.queueMs)}`}
                      {span.kind === "llm" && span.inputTokens !== null && ` · ${formatTokens(span.inputTokens)}/${formatTokens(span.outputTokens)}`}
                    </TraceDescription>
                  </TraceLine>
                </button>
              </div>
              <div className="relative mx-2 h-2 flex-1" aria-hidden="true">
                <div
                  className={cn("absolute h-2 rounded-sm", span.status === "error" ? "bg-destructive" : span.kind === "llm" ? "bg-primary" : "bg-muted-foreground/40")}
                  style={{ left: `${Math.min(left, 99.5)}%`, width: `${Math.min(width, 100 - Math.min(left, 99.5))}%` }}
                />
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
