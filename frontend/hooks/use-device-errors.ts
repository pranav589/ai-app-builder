"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import type { DeviceErrorEntry } from "@app/shared/api-types"
import { apiClient } from "@/lib/api-client"

const POLL_MS = 30_000

/** The errors the project's phone preview has reported, refreshed now and then so a new one shows without reopening anything. */
export function useDeviceErrors(projectId: string) {
  const queryClient = useQueryClient()
  const key = ["device-errors", projectId]
  const query = useQuery({
    queryKey: key,
    queryFn: async () => (await apiClient.get<{ errors: DeviceErrorEntry[] }>(`/api/projects/${projectId}/device-errors`)).data.errors,
    refetchInterval: POLL_MS,
  })
  /** One error when given its id, otherwise all of them. */
  const clear = useMutation({
    mutationFn: async (id?: number) => void (await apiClient.delete(`/api/projects/${projectId}/device-errors`, { params: { id } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key }),
  })
  return { errors: query.data ?? [], clear }
}
