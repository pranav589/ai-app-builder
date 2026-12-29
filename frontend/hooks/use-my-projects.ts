"use client"

import { useQuery } from "@tanstack/react-query"

import { useAuth } from "@/components/auth/auth-provider"
import type { MyProject } from "@/components/home/types"
import { apiClient } from "@/lib/api-client"

/** The signed-in user's projects (none fetched while signed out). */
export function useMyProjects() {
  const { user } = useAuth()
  return useQuery({
    queryKey: ["projects", user?.id],
    queryFn: async () => (await apiClient.get<{ projects: MyProject[] }>("/api/projects")).data.projects,
    enabled: Boolean(user),
  })
}
