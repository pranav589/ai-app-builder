"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { useMutation } from "@tanstack/react-query"

import { useAuth } from "@/components/auth/auth-provider"
import { Spinner } from "@/components/ui/spinner"
import { apiClient, getApiErrorMessage } from "@/lib/api-client"
import { takeAuthReturnPath } from "@/lib/auth-return"

/** Where Google sign-in lands: Supabase puts the token in the URL fragment, so only the browser can see it. */
export default function AuthCallbackPage() {
  const router = useRouter()
  const { refreshUser } = useAuth()
  const [error, setError] = React.useState<string | null>(null)

  const signIn = useMutation({
    mutationFn: async (accessToken: string) => {
      await apiClient.post("/api/auth/oauth", { accessToken })
    },
    onSuccess: async () => {
      await refreshUser()
      router.replace(takeAuthReturnPath())
    },
    onError: (err) => setError(getApiErrorMessage(err, "Sign-in didn't complete. Try again.")),
  })

  const started = React.useRef(false)
  React.useEffect(() => {
    if (started.current) return
    started.current = true
    const params = new URLSearchParams(window.location.hash.slice(1))
    // Don't leave the token in the address bar or the browser history.
    window.history.replaceState(null, "", window.location.pathname)
    const accessToken = params.get("access_token")
    if (!accessToken) {
      setError(params.get("error_description")?.replace(/\+/g, " ") ?? "Sign-in didn't complete. Try again.")
      return
    }
    signIn.mutate(accessToken)
  }, [signIn])

  return (
    <main className="flex min-h-svh items-center justify-center p-6">
      {error ? (
        <div className="max-w-sm text-center">
          <p className="text-base">{error}</p>
          <a href="/" className="mt-3 inline-block text-sm font-medium text-primary underline-offset-4 hover:underline">
            Back to home
          </a>
        </div>
      ) : (
        <p className="flex items-center gap-2 text-muted-foreground">
          <Spinner /> Signing you in…
        </p>
      )}
    </main>
  )
}
