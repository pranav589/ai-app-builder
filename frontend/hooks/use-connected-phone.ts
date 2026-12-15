"use client"

import { useQuery } from "@tanstack/react-query"

import type { PhoneInfo } from "@app/shared/preview/device-info"
import { apiClient } from "@/lib/api-client"

const POLL_MS = 10_000

/** The phone that has the project open in Expo Go right now (null when none does), so the preview can be that phone. */
export function useConnectedPhone(projectId: string) {
  const query = useQuery({
    queryKey: ["device-phone", projectId],
    queryFn: async () => (await apiClient.get<{ phone: PhoneInfo | null }>(`/api/projects/${projectId}/device-phone`)).data.phone,
    refetchInterval: POLL_MS,
  })
  return query.data ?? null
}
