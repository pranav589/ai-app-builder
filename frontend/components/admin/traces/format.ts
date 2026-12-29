import type { TraceSpan } from "@app/shared/trace-types"

export function formatMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "–"
  if (ms < 1000) return `${Math.round(ms)} ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`
  const s = Math.round(ms / 1000)
  return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`
}

export function formatTokens(n: number | null | undefined): string {
  if (n === null || n === undefined) return "–"
  if (n < 1000) return String(n)
  return n < 1_000_000 ? `${(n / 1000).toFixed(1)}k` : `${(n / 1_000_000).toFixed(2)}M`
}

export const formatCost = (inr: number | null | undefined) => (inr === null || inr === undefined ? "–" : `₹${inr < 10 ? inr.toFixed(2) : Math.round(inr)}`)

export const formatPercent = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : "–")

export const formatTime = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" })

export const shortModel = (model: string | null) => model?.split("/").pop() ?? ""

export type Totals = { calls: number; inputTokens: number; outputTokens: number; cachedTokens: number; costInr: number }

export function totalsOf(spans: TraceSpan[]): Totals {
  const totals = { calls: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0, costInr: 0 }
  for (const s of spans) {
    // Photos cost money too, but only model calls have tokens.
    totals.costInr += s.costInr ?? 0
    if (s.kind !== "llm") continue
    totals.calls++
    totals.inputTokens += s.inputTokens ?? 0
    totals.outputTokens += s.outputTokens ?? 0
    totals.cachedTokens += s.cachedTokens ?? 0
  }
  return totals
}
