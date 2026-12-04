"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import type { StoreSubmissionRow, SubmitBuildRequest } from "@app/shared/api-types"
import { apiClient } from "@/lib/api-client"

const key = (projectId: string) => ["project-submissions", projectId]

/** The project's store submissions. Kept fresh by the workspace's status stream (store_submissions events). */
export function useStoreSubmissions(projectId: string, enabled = true) {
  return useQuery({
    queryKey: key(projectId),
    enabled,
    staleTime: Infinity,
    queryFn: async () => (await apiClient.get<{ submissions: StoreSubmissionRow[] }>(`/api/projects/${projectId}/submissions`)).data.submissions,
  })
}

export function useSubmitBuild(projectId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ buildId, ...body }: SubmitBuildRequest & { buildId: string }) =>
      (await apiClient.post<{ ok: true; submissionId: string }>(`/api/projects/${projectId}/builds/${buildId}/submit`, body)).data,
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: key(projectId) })
      // The submission remembers the App Store Connect app ID in the store settings.
      void queryClient.invalidateQueries({ queryKey: ["store-settings", projectId] })
    },
  })
}
