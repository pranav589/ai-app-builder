"use client"

import { keepPreviousData, useQuery } from "@tanstack/react-query"

import type { TraceSession, TraceSessionDetail, TraceSpanDetail, TraceStats } from "@app/shared/trace-types"
import { apiClient, getApiErrorStatus } from "@/lib/api-client"

/** How often a session with something still running is read again. */
const LIVE_MS = 3_000

/** Whether the server turned this person away: it decides who is an admin. */
export const isForbidden = (error: unknown) => [401, 403].includes(getApiErrorStatus(error) ?? 0)

const get = async <T>(url: string, params?: Record<string, unknown>) => (await apiClient.get<T>(`/api/admin/traces/${url}`, { params })).data

export function useTraceSessions(search: string, page: number) {
  return useQuery({
    queryKey: ["traces", "sessions", search, page],
    queryFn: () => get<{ sessions: TraceSession[]; hasMore: boolean }>("sessions", { q: search || undefined, page }),
    placeholderData: keepPreviousData,
    retry: false,
  })
}

export function useTraceStats(days: number) {
  return useQuery({ queryKey: ["traces", "stats", days], queryFn: () => get<TraceStats>("stats", { days }), placeholderData: keepPreviousData, retry: false })
}

export function useTraceSession(projectId: string) {
  return useQuery({
    queryKey: ["traces", "session", projectId],
    queryFn: () => get<TraceSessionDetail>(`sessions/${encodeURIComponent(projectId)}`),
    refetchInterval: (query) => (query.state.data?.spans.some((s) => s.status === "running") ? LIVE_MS : false),
    retry: false,
  })
}

export function useTraceSpan(spanId: string | null, status: string | undefined) {
  return useQuery({
    // The status is part of the key: a span that has finished since it was opened has more to show.
    queryKey: ["traces", "span", spanId, status],
    queryFn: () => get<TraceSpanDetail>(`spans/${encodeURIComponent(spanId!)}`),
    enabled: !!spanId,
    placeholderData: (previous) => (previous?.span.id === spanId ? previous : undefined),
    retry: false,
  })
}
