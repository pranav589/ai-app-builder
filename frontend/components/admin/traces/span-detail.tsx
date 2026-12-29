"use client"

import type { TraceSpan } from "@app/shared/trace-types"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useTraceSpan } from "@/hooks/use-traces"
import { describeSpan } from "./descriptions"
import { formatCost, formatMs, formatPercent, formatTime, formatTokens, type Totals } from "./format"
import { Block, InputContent, OutputContent } from "./span-content"

const Metric = ({ label, value }: { label: string; value: string }) => (
  <div>
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className="truncate text-sm tabular-nums" title={value}>
      {value}
    </dd>
  </div>
)

/** One span: what it does, its numbers, and what it sent and received. `totals` covers it and everything under it. */
export function SpanDetail({ span, totals }: { span: TraceSpan; totals: Totals }) {
  const { data, isLoading, error } = useTraceSpan(span.id, span.status)
  const isModel = span.kind === "llm"

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-base font-medium">{span.name}</h3>
          <Badge variant={span.status === "error" ? "destructive" : "outline"}>{span.status}</Badge>
          <span className="text-xs text-muted-foreground">{formatTime(span.startedAt)}</span>
        </div>
        <p className="text-sm text-muted-foreground">{describeSpan(span)}</p>
        {span.error && <p className="text-sm break-words text-destructive">{span.error}</p>}
      </div>

      <dl className="grid grid-cols-2 gap-3 rounded-lg border p-3 sm:grid-cols-4">
        <Metric label="Duration" value={formatMs(span.durationMs)} />
        {span.queueMs !== null && <Metric label="Waited for a slot" value={formatMs(span.queueMs)} />}
        {isModel ? (
          <>
            <Metric label="Model" value={span.model ?? "–"} />
            <Metric label="First token" value={formatMs(span.firstTokenMs)} />
            <Metric label="Input tokens" value={formatTokens(span.inputTokens)} />
            <Metric label="Cached input" value={`${formatTokens(span.cachedTokens)} (${formatPercent(span.cachedTokens ?? 0, span.inputTokens ?? 0)})`} />
            <Metric label="Output tokens" value={formatTokens(span.outputTokens)} />
            <Metric label="Reasoning tokens" value={formatTokens(span.reasoningTokens)} />
            <Metric label="Cost" value={formatCost(span.costInr)} />
            <Metric label="Stop reason" value={span.finishReason ?? "–"} />
          </>
        ) : (
          <>
            <Metric label="Model calls" value={String(totals.calls)} />
            <Metric label="Tokens in / out" value={`${formatTokens(totals.inputTokens)} / ${formatTokens(totals.outputTokens)}`} />
            <Metric label="Cost" value={formatCost(totals.costInr)} />
          </>
        )}
      </dl>

      {error ? (
        <p className="text-sm text-destructive">Couldn&apos;t load what this span sent and received.</p>
      ) : isLoading || !data ? (
        <p className="text-sm text-muted-foreground">Loading...</p>
      ) : (
        <Tabs key={span.id} defaultValue="output">
          <TabsList>
            <TabsTrigger value="output">Output</TabsTrigger>
            <TabsTrigger value="input">Input{isModel && ` (${data.input.length})`}</TabsTrigger>
            {data.tools && <TabsTrigger value="tools">Tools</TabsTrigger>}
            <TabsTrigger value="details">Details</TabsTrigger>
          </TabsList>
          <TabsContent value="output">
            <OutputContent output={data.output} model={isModel} />
          </TabsContent>
          <TabsContent value="input">
            <InputContent input={data.input} />
          </TabsContent>
          {data.tools && (
            <TabsContent value="tools">
              <Block title="Tools offered" text={JSON.stringify(JSON.parse(data.tools), null, 2)} />
            </TabsContent>
          )}
          <TabsContent value="details">
            <Block title="Details" text={JSON.stringify(data.attrs, null, 2)} />
          </TabsContent>
        </Tabs>
      )}
    </div>
  )
}
