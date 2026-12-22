"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import type { StoreSettingsUpdate, StoreSettingsView } from "@app/shared/api-types"
import { apiClient } from "@/lib/api-client"

const key = (projectId: string) => ["store-settings", projectId]

/** The project's store settings (icon, splash, name, permission texts, bundle ID) and their readiness list. */
export function useStoreSettings(projectId: string, enabled = true) {
  return useQuery({
    queryKey: key(projectId),
    enabled,
    queryFn: async () => (await apiClient.get<StoreSettingsView>(`/api/projects/${projectId}/store-settings`)).data,
  })
}

export function useUpdateStoreSettings(projectId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (update: StoreSettingsUpdate) =>
      (await apiClient.put<StoreSettingsView>(`/api/projects/${projectId}/store-settings`, update)).data,
    onSuccess: (view) => queryClient.setQueryData(key(projectId), view),
  })
}

export function useUploadStoreImage(projectId: string, kind: "icon" | "splash") {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (file: File) => {
      const form = new FormData()
      form.append("file", file)
      return (
        await apiClient.post<{ settings: StoreSettingsView; warning: string | null }>(`/api/projects/${projectId}/store-settings/${kind}`, form, {
          headers: { "Content-Type": "multipart/form-data" },
        })
      ).data
    },
    onSuccess: ({ settings }) => queryClient.setQueryData(key(projectId), settings),
  })
}

/** A push to the creator's own phone running the published app; the error says what to fix. */
export function useTestPush(projectId: string) {
  return useMutation({
    mutationFn: async () => (await apiClient.post<{ sent: number }>(`/api/projects/${projectId}/store-settings/test-push`)).data,
  })
}
