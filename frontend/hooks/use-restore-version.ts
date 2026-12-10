"use client"

import { useMutation } from "@tanstack/react-query"

import { apiClient } from "@/lib/api-client"

/** Restores an earlier version on top of the current one, then reloads so every panel shows it. */
export function useRestoreVersion(projectId: string) {
  return useMutation({
    mutationFn: async (version: number) => void (await apiClient.post(`/api/projects/${projectId}/versions/${version}/restore`)),
    onSuccess: () => window.location.reload(),
  })
}
