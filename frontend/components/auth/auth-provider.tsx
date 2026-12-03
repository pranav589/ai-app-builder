"use client"

import * as React from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import { AuthDialog } from "@/components/auth/auth-dialog"
import { apiClient } from "@/lib/api-client"

export type AuthUser = {
  id: string
  name: string | null
  email: string
  credits: number
}

export type AuthMode = "sign-in" | "sign-up"

type OpenOptions = {
  mode?: AuthMode
  /** Runs once, after a successful sign-in or sign-up from this dialog. */
  onSuccess?: (user: AuthUser) => void
}

type AuthContextValue = {
  user: AuthUser | null
  isPending: boolean
  openAuthDialog: (options?: OpenOptions) => void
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

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient()
  const [dialog, setDialog] = React.useState<{ open: boolean; mode: AuthMode }>({ open: false, mode: "sign-in" })
  const onSuccessRef = React.useRef<OpenOptions["onSuccess"]>(undefined)

  const sessionQuery = useQuery({
    queryKey: ["auth-session"],
    queryFn: initAuth,
    staleTime: Infinity,
  })

  const user = sessionQuery.data?.user ?? null
  const isPending = sessionQuery.isPending

  const openAuthDialog = React.useCallback((options: OpenOptions = {}) => {
    onSuccessRef.current = options.onSuccess
    setDialog({ open: true, mode: options.mode ?? "sign-in" })
  }, [])

  const closeDialog = React.useCallback(() => {
    onSuccessRef.current = undefined
    setDialog((d) => ({ ...d, open: false }))
  }, [])

  const handleSuccess = React.useCallback(
    (next: AuthUser) => {
      const callback = onSuccessRef.current
      onSuccessRef.current = undefined
      queryClient.setQueryData<InitResult>(["auth-session"], { user: next })
      setDialog((d) => ({ ...d, open: false }))
      // Let the signed-in UI render before resuming whatever the user was doing.
      if (callback) setTimeout(() => callback(next), 0)
    },
    [queryClient]
  )

  const signOutMutation = useMutation({
    mutationFn: async () => {
      await apiClient.post("/api/auth/sign-out", {})
    },
    onSuccess: () => {
      queryClient.setQueryData<InitResult>(["auth-session"], { user: null })
    },
  })

  const signOut = React.useCallback(async () => {
    await signOutMutation.mutateAsync().catch(() => undefined)
    queryClient.setQueryData<InitResult>(["auth-session"], { user: null })
  }, [signOutMutation, queryClient])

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
      <AuthDialog
        open={dialog.open}
        mode={dialog.mode}
        onModeChange={(mode) => setDialog((d) => ({ ...d, mode }))}
        onClose={closeDialog}
        onSuccess={handleSuccess}
      />
    </AuthContext.Provider>
  )
}
