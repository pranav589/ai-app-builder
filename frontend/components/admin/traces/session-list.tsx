"use client"

import Link from "next/link"
import { useState } from "react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { isForbidden, useTraceSessions } from "@/hooks/use-traces"
import { formatCost, formatTime, formatTokens } from "./format"

/** Every project with traces, latest first. */
export function SessionList() {
  const [search, setSearch] = useState("")
  const [page, setPage] = useState(1)
  const { data, isLoading, error, refetch, isFetching } = useTraceSessions(search.trim(), page)

  if (isForbidden(error)) return <p className="text-sm text-muted-foreground">This page is for Tendril admins.</p>

  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        <Input
          aria-label="Search sessions"
          placeholder="Search by project name, owner email or project id"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value)
            setPage(1)
          }}
          className="max-w-md"
        />
        <Button variant="outline" onClick={() => refetch()} disabled={isFetching}>
          Refresh
        </Button>
      </div>
      {error && <p className="text-sm text-destructive">Couldn&apos;t load the sessions.</p>}
      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading...</p>
      ) : !data?.sessions.length ? (
        <p className="text-sm text-muted-foreground">No traces yet.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Project</TableHead>
                <TableHead>Owner</TableHead>
                <TableHead className="text-right">Turns</TableHead>
                <TableHead className="text-right">Model calls</TableHead>
                <TableHead className="text-right">Tokens in / out</TableHead>
                <TableHead className="text-right">Cost</TableHead>
                <TableHead className="text-right">Failed turns</TableHead>
                <TableHead className="text-right">Last activity</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.sessions.map((s) => (
                <TableRow key={s.projectId}>
                  <TableCell className="max-w-64 truncate">
                    <Link href={`/admin/traces/${s.projectId}`} className="font-medium underline-offset-4 hover:underline">
                      {s.projectName ?? s.projectId}
                    </Link>
                  </TableCell>
                  <TableCell className="max-w-56 truncate text-muted-foreground">{s.ownerEmail ?? "–"}</TableCell>
                  <TableCell className="text-right tabular-nums">{s.turns}</TableCell>
                  <TableCell className="text-right tabular-nums">{s.calls}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatTokens(s.inputTokens)} / {formatTokens(s.outputTokens)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{formatCost(s.costInr)}</TableCell>
                  <TableCell className="text-right">{s.errors ? <Badge variant="destructive">{s.errors}</Badge> : "0"}</TableCell>
                  <TableCell className="text-right text-muted-foreground">{formatTime(s.lastAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {(page > 1 || data?.hasMore) && (
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>
            Newer
          </Button>
          <Button size="sm" variant="outline" disabled={!data?.hasMore} onClick={() => setPage(page + 1)}>
            Older
          </Button>
          <span className="text-xs text-muted-foreground">Page {page}</span>
        </div>
      )}
    </div>
  )
}
