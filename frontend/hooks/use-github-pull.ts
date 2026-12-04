"use client"

import { useMutation, useQueryClient } from "@tanstack/react-query"

import type { GithubPullResult } from "@app/shared/api-types"
import { apiClient } from "@/lib/api-client"

/** Pulls the linked repo's changes to the app's source back into the project as a new version. */
export function useGithubPull(projectId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async () => (await apiClient.post<GithubPullResult>(`/api/projects/${projectId}/github/pull`)).data,
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ["project-github", projectId] })
      // The workspace holds the app's files in memory, so a new version needs a reload, as restoring one does.
      if (result.status === "pulled") window.location.reload()
    },
  })
}
