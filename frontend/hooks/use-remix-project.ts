"use client"

import { useRouter } from "next/navigation"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useAuth } from "@/components/auth/auth-provider"
import { apiClient, getApiErrorMessage } from "@/lib/api-client"

/** Copies a public app into the signed-in user's own projects and opens it; signed-out visitors sign up first. */
export function useRemixProject() {
  const router = useRouter()
  const queryClient = useQueryClient()
  const { user, openAuthDialog } = useAuth()

  const mutation = useMutation({
    mutationFn: async (slug: string) => (await apiClient.post<{ projectId: string }>(`/api/public/projects/${slug}/remix`)).data.projectId,
    onSuccess: (projectId) => {
      void queryClient.invalidateQueries({ queryKey: ["projects"] })
      router.push(`/workspace/${projectId}`)
    },
  })

  const remix = (slug: string) => {
    if (user) mutation.mutate(slug)
    else openAuthDialog({ mode: "sign-up", onSuccess: () => mutation.mutate(slug) })
  }

  return {
    remix,
    // Stays true through the redirect so the button can't be pressed twice.
    isPending: mutation.isPending || mutation.isSuccess,
    error: mutation.isError ? getApiErrorMessage(mutation.error, "We couldn't remix this app. Please try again.") : null,
  }
}
