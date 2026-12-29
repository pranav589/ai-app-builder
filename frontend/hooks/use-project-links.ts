"use client"

import { useQuery } from "@tanstack/react-query"

import { apiClient } from "@/lib/api-client"

export interface ProjectGithubLink {
  link: { repoOwner: string; repoName: string; lastBranch: string; lastCommitSha?: string | null } | null
  suggestedMessage: string
}

/** The repository this project pushes to, if any. */
export function useProjectGithubLink(projectId: string, enabled: boolean, staleTime?: number) {
  return useQuery({
    queryKey: ["project-github", projectId],
    queryFn: async () => (await apiClient.get<ProjectGithubLink>(`/api/projects/${projectId}/github`)).data,
    enabled,
    staleTime,
  })
}

/** Whether the user's Expo account is connected (account-wide, not per project). */
export function useExpoStatus(enabled: boolean, staleTime?: number) {
  return useQuery({
    queryKey: ["expo-status"],
    queryFn: async () => (await apiClient.get<{ connected: boolean; username?: string | null }>("/api/expo/status")).data,
    enabled,
    staleTime,
  })
}
