"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import type { AppAiSettings, AppAiView } from "@app/shared/api-types"
import { apiClient } from "@/lib/api-client"

const key = (projectId: string) => ["app-ai", projectId]
const path = (projectId: string) => `/api/projects/${projectId}/ai`

/** Which AI the app's server side uses for its AI features. Keys never come back. */
export function useAppAi(projectId: string, enabled: boolean) {
  return useQuery({ queryKey: key(projectId), enabled, queryFn: async () => (await apiClient.get<AppAiView>(path(projectId))).data })
}

export function useSetAppAi(projectId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (settings: AppAiSettings) => (await apiClient.put<AppAiView>(path(projectId), settings)).data,
    onSuccess: (view) => queryClient.setQueryData(key(projectId), view),
  })
}

export function useClearAppAi(projectId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async () => (await apiClient.delete<AppAiView>(path(projectId))).data,
    onSuccess: (view) => queryClient.setQueryData(key(projectId), view),
  })
}
