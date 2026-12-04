"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import { apiClient } from "@/lib/api-client"

export type GithubStatus = { configured: boolean; connected: boolean; login?: string }

export type GithubRepo = {
  id: number
  name: string
  full_name: string
  owner: { login: string }
  private: boolean
  default_branch?: string
  html_url: string
}

/** Whether GitHub is set up on this server and the signed-in user has connected their account. */
export function useGithubStatus(enabled: boolean) {
  return useQuery({
    queryKey: ["github-status"],
    queryFn: async () => (await apiClient.get<GithubStatus>("/api/github/status")).data,
    enabled,
  })
}

/** The repositories the connected account can use. */
export function useGithubRepos(enabled: boolean) {
  return useQuery({
    queryKey: ["github-repos"],
    queryFn: async () => (await apiClient.get<{ repos: GithubRepo[] }>("/api/github/repos")).data,
    enabled,
  })
}

/** Creates a project from a repository Tendril exported. */
export function useImportFromGithub() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: { repo: string; branch?: string }) => (await apiClient.post<{ projectId: string }>("/api/projects/import/github", input)).data.projectId,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["projects"] }),
  })
}
