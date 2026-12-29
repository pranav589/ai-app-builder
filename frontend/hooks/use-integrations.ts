"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import type { IntegrationsView, LiveIntegrationId } from "@app/shared/api-types"
import { useAuth } from "@/components/auth/auth-provider"
import { apiClient } from "@/lib/api-client"

const KEY = ["integrations"]

/** The account's connections and the projects using each (none fetched while signed out). */
export function useIntegrations() {
  const { user } = useAuth()
  return useQuery({
    queryKey: [...KEY, user?.id],
    queryFn: async () => (await apiClient.get<IntegrationsView>("/api/integrations")).data,
    enabled: Boolean(user),
  })
}

/** Forgets an account link; projects keep what they made with it. */
export function useDisconnectIntegration() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: LiveIntegrationId) => {
      await apiClient.delete(`/api/integrations/${id}`)
    },
    // The workspace's own status queries read the same connections.
    onSuccess: () => Promise.all([KEY, ["expo-status"], ["github-status"]].map((queryKey) => queryClient.invalidateQueries({ queryKey }))),
  })
}
