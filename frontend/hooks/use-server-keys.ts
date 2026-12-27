"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import type { ServerKeysView } from "@app/shared/api-types"
import { apiClient } from "@/lib/api-client"

const key = (projectId: string) => ["server-keys", projectId]
const path = (projectId: string, name: string) => `/api/projects/${projectId}/server-keys/${encodeURIComponent(name)}`

/** The keys the app's server side declares and whether each is set in its Supabase project. Values never come back. */
export function useServerKeys(projectId: string, enabled: boolean) {
  return useQuery({
    queryKey: key(projectId),
    enabled,
    queryFn: async () => (await apiClient.get<ServerKeysView>(`/api/projects/${projectId}/server-keys`)).data,
  })
}

export function useSetServerKey(projectId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ name, value }: { name: string; value: string }) => (await apiClient.put<ServerKeysView>(path(projectId, name), { value })).data,
    onSuccess: (view) => queryClient.setQueryData(key(projectId), view),
  })
}

export function useClearServerKey(projectId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (name: string) => (await apiClient.delete<ServerKeysView>(path(projectId, name))).data,
    onSuccess: (view) => queryClient.setQueryData(key(projectId), view),
  })
}
