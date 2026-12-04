"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import type { StoreCredentialInput, StoreCredentialView } from "@app/shared/api-types"
import { apiClient } from "@/lib/api-client"

const KEY = ["store-credentials"]

/** The user's saved App Store Connect and Google Play keys (never their secrets). */
export function useStoreCredentials(enabled = true) {
  return useQuery({
    queryKey: KEY,
    enabled,
    queryFn: async () => (await apiClient.get<{ credentials: StoreCredentialView[] }>("/api/store-credentials")).data.credentials,
  })
}

export function useSaveStoreCredential() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: StoreCredentialInput) => (await apiClient.post<StoreCredentialView>("/api/store-credentials", input)).data,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: KEY }),
  })
}

export function useDeleteStoreCredential() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => (await apiClient.delete(`/api/store-credentials/${id}`)).data,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: KEY }),
  })
}
