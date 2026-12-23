"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import type { NativePackageRequestEntry } from "@app/shared/api-types"
import { apiClient, isApiError } from "@/lib/api-client"

const KEY = ["native-releases"]

/** The native-package queue for an admin; `forbidden` for anyone else (the server decides who is one). */
export function useNativeReleases() {
  const queryClient = useQueryClient()
  const refresh = () => queryClient.invalidateQueries({ queryKey: KEY })
  const query = useQuery({
    queryKey: KEY,
    queryFn: async () => (await apiClient.get<{ requests: NativePackageRequestEntry[] }>("/api/native-releases")).data.requests,
    retry: false,
  })
  const decide = useMutation({
    mutationFn: async (input: { name: string; decision: "approved" | "rejected" }) => void (await apiClient.post("/api/native-releases/decision", input)),
    onSuccess: refresh,
  })
  const dispatch = useMutation({
    mutationFn: async () => (await apiClient.post<{ started: boolean }>("/api/native-releases/dispatch")).data.started,
    onSuccess: refresh,
  })
  return {
    requests: query.data ?? [],
    loading: query.isLoading,
    forbidden: isApiError(query.error) && [401, 403].includes(query.error.response?.status ?? 0),
    decide,
    dispatch,
  }
}
