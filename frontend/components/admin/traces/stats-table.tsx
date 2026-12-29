"use client"

import { useState } from "react"

import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { isForbidden, useTraceStats } from "@/hooks/use-traces"
import { formatCost, formatMs, formatPercent, formatTokens, shortModel } from "./format"

const PERIODS = [1, 7, 30] as const

/** Model calls by agent and model: where the time and money go. */
export function StatsTable() {
  const [days, setDays] = useState<number>(7)
  const { data, isLoading, error } = useTraceStats(days)

  if (isForbidden(error)) return <p className="text-sm text-muted-foreground">This page is for Tendril admins.</p>
  if (error) return <p className="text-sm text-destructive">Couldn&apos;t load the statistics.</p>

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {PERIODS.map((d) => (
          <Button key={d} size="sm" variant={days === d ? "default" : "outline"} onClick={() => setDays(d)}>
            {d === 1 ? "24 hours" : `${d} days`}
          </Button>
        ))}
        {data && (
          <span className="ml-auto text-xs text-muted-foreground">
            Trace queue: {data.queue.waiting} waiting, {data.queue.dropped} dropped since the server started
          </span>
        )}
      </div>
      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading...</p>
      ) : !data?.rows.length ? (
        <p className="text-sm text-muted-foreground">No model calls in this period.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Agent</TableHead>
                <TableHead>Model</TableHead>
                <TableHead className="text-right">Calls</TableHead>
                <TableHead className="text-right">Failed</TableHead>
                <TableHead className="text-right">p50</TableHead>
                <TableHead className="text-right">p95</TableHead>
                <TableHead className="text-right">Tokens in / out</TableHead>
                <TableHead className="text-right">Cached input</TableHead>
                <TableHead className="text-right">Cost</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.rows.map((r) => (
                <TableRow key={`${r.agent} ${r.model}`}>
                  <TableCell className="font-medium">{r.agent}</TableCell>
                  <TableCell className="text-muted-foreground">{shortModel(r.model) || "–"}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.calls}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.failures}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatMs(r.p50Ms)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatMs(r.p95Ms)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatTokens(r.inputTokens)} / {formatTokens(r.outputTokens)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{formatPercent(r.cachedTokens, r.inputTokens)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatCost(r.costInr)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  )
}
