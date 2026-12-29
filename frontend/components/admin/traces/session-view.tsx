"use client"

import Link from "next/link"
import { useMemo, useState } from "react"

import type { TraceSpan } from "@app/shared/trace-types"
import { isForbidden, useTraceSession } from "@/hooks/use-traces"
import { cn } from "@/lib/utils"
import { formatCost, formatMs, formatTime, formatTokens, totalsOf } from "./format"
import { SpanDetail } from "./span-detail"
import { SpanTree } from "./span-tree"

type Turn = { id: string; root: TraceSpan; spans: TraceSpan[] }

/** Newest first. A turn whose own span was lost is listed under its earliest one. */
function turnsOf(spans: TraceSpan[]): Turn[] {
  const byTurn = new Map<string, TraceSpan[]>()
  for (const s of spans) byTurn.set(s.turnId, [...(byTurn.get(s.turnId) ?? []), s])
  return [...byTurn].map(([id, own]) => ({ id, spans: own, root: own.find((s) => s.id === id) ?? own[0] })).sort((a, b) => b.root.startedAt.localeCompare(a.root.startedAt))
}

/** The span and everything under it. */
function subtree(spans: TraceSpan[], id: string): TraceSpan[] {
  const found = spans.filter((s) => s.id === id)
  for (let i = 0; i < found.length; i++) found.push(...spans.filter((s) => s.parentId === found[i].id))
  return found
}

function TurnSummary({ turn }: { turn: Turn }) {
  const totals = totalsOf(turn.spans)
  const slowest = turn.spans.filter((s) => s.parentId === turn.id).sort((a, b) => (b.durationMs ?? 0) - (a.durationMs ?? 0))[0]
  const failed = turn.spans.filter((s) => s.status === "error").length
  return (
    <p className="text-sm text-muted-foreground tabular-nums">
      {formatMs(turn.root.durationMs)} · {turn.spans.length} steps{failed > 0 && ` (${failed} failed)`} · {totals.calls} model calls · {formatTokens(totals.inputTokens)} in ({formatTokens(totals.cachedTokens)} cached) · {formatTokens(totals.outputTokens)} out ·{" "}
      {formatCost(totals.costInr)}
      {slowest && ` · slowest: ${slowest.name} (${formatMs(slowest.durationMs)})`}
    </p>
  )
}

/** One project's turns, the chosen turn's steps, and the chosen step's content. */
export function SessionView({ projectId }: { projectId: string }) {
  const { data, isLoading, error } = useTraceSession(projectId)
  const turns = useMemo(() => turnsOf(data?.spans ?? []), [data])
  const [turnId, setTurnId] = useState<string | null>(null)
  const [spanId, setSpanId] = useState<string | null>(null)

  if (isForbidden(error)) return <p className="text-sm text-muted-foreground">This page is for Tendril admins.</p>
  if (isLoading) return <p className="text-sm text-muted-foreground">Loading...</p>
  if (!data) return <p className="text-sm text-muted-foreground">No traces for this project.</p>

  const turn = turns.find((t) => t.id === turnId) ?? turns[0]
  const span = turn.spans.find((s) => s.id === spanId) ?? turn.root
  const total = totalsOf(data.spans)

  return (
    <div className="space-y-4">
      <header className="space-y-1">
        <Link href="/admin/traces" className="text-sm text-muted-foreground underline-offset-4 hover:underline">
          All sessions
        </Link>
        <h1 className="text-2xl font-medium tracking-tight">{data.projectName ?? data.projectId}</h1>
        <p className="text-sm text-muted-foreground tabular-nums">
          {data.ownerEmail ?? "Unknown owner"} · {turns.length} turns{data.truncated && " (latest shown)"} · {total.calls} model calls · {formatTokens(total.inputTokens)} in · {formatTokens(total.outputTokens)} out ·{" "}
          {formatCost(total.costInr)}
        </p>
      </header>

      <div className="grid items-start gap-4 lg:grid-cols-[16rem_minmax(0,1fr)_minmax(0,1fr)]">
        <ul aria-label="Turns" className="max-h-[75vh] divide-y overflow-y-auto rounded-lg border">
          {turns.map((t) => (
            <li key={t.id}>
              <button
                type="button"
                onClick={() => {
                  setTurnId(t.id)
                  setSpanId(null)
                }}
                className={cn("w-full space-y-0.5 px-3 py-2 text-left", t.id === turn.id ? "bg-muted" : "hover:bg-muted/50")}
              >
                <span className="flex justify-between gap-2 text-sm font-medium">
                  <span className={cn("truncate", t.root.status === "error" && "text-destructive")}>{t.root.name}</span>
                  <span className="shrink-0 text-muted-foreground tabular-nums">{t.root.status === "running" ? "running" : formatMs(t.root.durationMs)}</span>
                </span>
                {t.root.preview && <span className="line-clamp-2 text-xs break-words text-muted-foreground">{t.root.preview}</span>}
                <span className="block text-xs text-muted-foreground tabular-nums">
                  {formatTime(t.root.startedAt)} · {formatCost(totalsOf(t.spans).costInr)}
                </span>
              </button>
            </li>
          ))}
        </ul>

        <section className="max-h-[75vh] min-w-0 space-y-2 overflow-y-auto rounded-lg border p-3">
          <TurnSummary turn={turn} />
          <SpanTree key={turn.id} spans={turn.spans} turnId={turn.id} selected={span.id} onSelect={setSpanId} />
        </section>

        <section className="max-h-[75vh] min-w-0 overflow-y-auto rounded-lg border p-3">
          <SpanDetail span={span} totals={totalsOf(subtree(turn.spans, span.id))} />
        </section>
      </div>
    </div>
  )
}
