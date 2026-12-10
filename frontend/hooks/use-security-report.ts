"use client"

import { useQuery } from "@tanstack/react-query"

import type { SecurityReport } from "@app/shared/app-runtime/security-report"
import { apiClient } from "@/lib/api-client"

/** What the connected app's access rules expose; empty for an app that isn't connected. */
export function useSecurityReport(projectId: string, enabled = true) {
  return useQuery({
    queryKey: ["security-report", projectId],
    enabled,
    queryFn: async () => (await apiClient.get<SecurityReport>(`/api/projects/${projectId}/security-report`)).data,
  })
}
