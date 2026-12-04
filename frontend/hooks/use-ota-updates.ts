"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import type { OtaUpdatesView } from "@app/shared/api-types"
import { apiClient } from "@/lib/api-client"

const key = (projectId: string) => ["project-updates", projectId]

/** Update history and the build it reaches. Kept fresh by the workspace's status stream (ota_updates events). */
export function useOtaUpdates(projectId: string, enabled = true) {
  return useQuery({
    queryKey: key(projectId),
    enabled,
    staleTime: Infinity,
    queryFn: async () => (await apiClient.get<OtaUpdatesView>(`/api/projects/${projectId}/updates`)).data,
  })
}

export function usePublishUpdate(projectId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (message: string) => (await apiClient.post<{ ok: true; updateId: string }>(`/api/projects/${projectId}/updates`, { message })).data,
    onSettled: () => queryClient.invalidateQueries({ queryKey: key(projectId) }),
  })
}
