"use client"

import * as React from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import { AuthDialog } from "@/components/auth/auth-dialog"
import { apiClient, getApiErrorStatus } from "@/lib/api-client"

export type AuthUser = {
  id: string
  name: string | null
  email: string
  credits: number
}

type AuthContextValue = {
  user: AuthUser | null
  isPending: boolean
  openAuthDialog: () => void
  signOut: () => Promise<void>
  /** Re-reads the signed-in user, so the credit balance in the headers is current after a run. */
  refreshUser: () => Promise<void>
}

const AuthContext = React.createContext<AuthContextValue | null>(null)

export function useAuth() {
  const ctx = React.useContext(AuthContext)
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>")
  return ctx
}

type InitResult = { user: AuthUser | null }

// Runs once per page load (shared across React Strict Mode's double effect).
let initPromise: Promise<InitResult> | null = null

async function fetchSession(): Promise<InitResult> {
  try {
    const res = await apiClient.get<{ user?: AuthUser | null }>("/api/auth/session")
    return { user: res.data.user ?? null }
  } catch {
    return { user: null }
  }
}

function initAuth(): Promise<InitResult> {
  initPromise ??= fetchSession()
  return initPromise
}

/**
 * Sends a signed-in visitor to the landing page once their session has ended, checked when a request is
 * refused and when the tab is returned to. A 401 alone is not proof (an expired GitHub link answers one
 * too), and a failed check is not either: only the server saying "no user" counts.
 */
function useLeaveOnExpiry(signedIn: boolean) {
  React.useEffect(() => {
    if (!signedIn) return
    const check = async () => {
      const res = await apiClient.get<{ user?: AuthUser | null }>("/api/auth/session").catch(() => null)
      if (res && !res.data.user) window.location.replace("/")
    }
    const interceptor = apiClient.interceptors.response.use(undefined, (error: unknown) => {
      if (getApiErrorStatus(error) === 401) void check()
      return Promise.reject(error)
    })
    window.addEventListener("focus", check)
    return () => {
      apiClient.interceptors.response.eject(interceptor)
      window.removeEventListener("focus", check)
    }
  }, [signedIn])
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient()
  const [dialogOpen, setDialogOpen] = React.useState(false)

  const sessionQuery = useQuery({
    queryKey: ["auth-session"],
    queryFn: initAuth,
    staleTime: Infinity,
  })

  const user = sessionQuery.data?.user ?? null
  const isPending = sessionQuery.isPending

  const openAuthDialog = React.useCallback(() => setDialogOpen(true), [])
  const closeDialog = React.useCallback(() => setDialogOpen(false), [])

  const signOutMutation = useMutation({
    mutationFn: async () => {
      await apiClient.post("/api/auth/sign-out", {})
    },
  })

  // A full load rather than a route change, so nothing of the signed-in session stays in memory.
  const signOut = React.useCallback(async () => {
    await signOutMutation.mutateAsync().catch(() => undefined)
    window.location.replace("/")
  }, [signOutMutation])

  useLeaveOnExpiry(Boolean(user))

  const refreshUser = React.useCallback(async () => {
    const next = await fetchSession()
    // A failed read comes back as signed-out; keep the current user rather than log them out over a blip.
    if (next.user) queryClient.setQueryData<InitResult>(["auth-session"], next)
  }, [queryClient])

  const value = React.useMemo(
    () => ({ user, isPending, openAuthDialog, signOut, refreshUser }),
    [user, isPending, openAuthDialog, signOut, refreshUser]
  )

  return (
    <AuthContext.Provider value={value}>
      {children}
      <AuthDialog open={dialogOpen} onClose={closeDialog} />
    </AuthContext.Provider>
  )
}
