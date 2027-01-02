"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import type { PeopleView } from "@app/shared/api-types"
import { apiClient } from "@/lib/api-client"

const key = (projectId: string) => ["people", projectId]
const path = (projectId: string, role: string) => `/api/projects/${projectId}/people/${encodeURIComponent(role)}`

/** The app's roles and who has each, from its backend. */
export function usePeople(projectId: string, enabled: boolean) {
  return useQuery({
    queryKey: key(projectId),
    enabled,
    queryFn: async () => (await apiClient.get<PeopleView>(`/api/projects/${projectId}/people`)).data,
  })
}

export function useGiveRole(projectId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ role, email }: { role: string; email: string }) => (await apiClient.post<PeopleView>(path(projectId, role), { email })).data,
    onSuccess: (view) => queryClient.setQueryData(key(projectId), view),
  })
}

export function useTakeRole(projectId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ role, personId }: { role: string; personId: string }) => (await apiClient.delete<PeopleView>(`${path(projectId, role)}/${encodeURIComponent(personId)}`)).data,
    onSuccess: (view) => queryClient.setQueryData(key(projectId), view),
  })
}
