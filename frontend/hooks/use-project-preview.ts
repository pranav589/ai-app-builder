"use client"

import { useQuery } from "@tanstack/react-query"

import type { MyProject } from "@/components/home/types"
import { apiClient } from "@/lib/api-client"

/** The app doc a project's card renders. Keyed by updatedAt, so it is fetched again only after the project changed. */
export function useProjectPreview({ id, updatedAt }: Pick<MyProject, "id" | "updatedAt">) {
  return useQuery({
    queryKey: ["project-preview", id, updatedAt],
    queryFn: async () => (await apiClient.get<{ previewScreens: unknown }>(`/api/projects/${id}/preview`)).data,
    staleTime: Infinity,
    gcTime: 30 * 60_000,
  })
}
