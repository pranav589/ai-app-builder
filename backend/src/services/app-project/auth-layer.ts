// The data layer's account hook: hooks/useAuth.ts gives screens the signed-in user and sign-in, sign-up and
// sign-out and delete-account, the same shape before and after a backend is connected, so the sign-in screens are written once
// and connecting swaps only this file (data-layer.ts swaps it with the collection hooks).
//
// Locally there is no server to check a password against, so signing in or up just makes this the app's one
// local user. Its id is the owner the local stores stamp on what it creates, which is what makes
// `record.ownerId === user?.id` mean "mine" in both modes.

import type { DataModel } from "@app/shared/app-runtime/data-model"

export const LOCAL_OWNER = "local-user"
export const AUTH_HOOK = "hooks/useAuth.ts"
export const AUTH_STORE = "stores/useAuthStore.ts"

/** Apps with a sign-in screen are the ones whose collections carry access rules (generation strips them otherwise). */
export const hasAccounts = (data: DataModel) => data.collections.some((c) => c.access)

const USER_TYPE = `export type AuthUser = { id: string; name: string; email: string; avatar?: string }`
const SIGN_UP = `{ name?: string; email: string; password: string }`

export function localAuthStore(appSlug: string): string {
  return `import AsyncStorage from "@react-native-async-storage/async-storage"
import { create } from "zustand"
import { createJSONStorage, persist } from "zustand/middleware"
import type { AuthUser } from "@/hooks/useAuth"

type State = {
  user: AuthUser | null
  setUser: (user: AuthUser | null) => void
}

export const useAuthStore = create<State>()(
  persist(
    (set) => ({
      user: null,
      setUser: (user) => set({ user }),
    }),
    { name: ${JSON.stringify(`${appSlug}:auth`)}, storage: createJSONStorage(() => AsyncStorage) }
  )
)
`
}

export function localAuthHook(): string {
  return `import { useAuthStore } from "@/stores/useAuthStore"

${USER_TYPE}

// No backend is connected, so there is nothing to check a password against: signing in or up makes this the app's
// one local user, who owns what it creates.
const localUser = (email: string, name?: string): AuthUser => ({ id: ${JSON.stringify(LOCAL_OWNER)}, name: name?.trim() || email.split("@")[0], email })

export function useAuth() {
  const user = useAuthStore((s) => s.user)
  const setUser = useAuthStore((s) => s.setUser)
  const sign = async (next: AuthUser) => {
    setUser(next)
    return next
  }
  return {
    user,
    isLoading: false,
    error: null as Error | null,
    signIn: (email: string, _password: string) => sign(localUser(email)),
    signUp: (values: ${SIGN_UP}) => sign(localUser(values.email, values.name)),
    signOut: async () => setUser(null),
    // Nothing is stored anywhere but this device, so deleting the account is signing out of it.
    deleteAccount: async () => setUser(null),
  }
}
`
}

export function connectedAuthHook(): string {
  return `import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { api } from "@/lib/api"

${USER_TYPE}

type Session = { token: string; user: AuthUser }

const KEY = ["auth"] as const

export function useAuth() {
  const qc = useQueryClient()
  const me = useQuery({ queryKey: KEY, queryFn: () => api.get<AuthUser | null>("/auth/me").then((r) => r.data ?? null) })
  // Who is signed in changes what every other query returns (their own records, "liked"), so all of it refetches.
  const settle = (user: AuthUser | null) => {
    qc.setQueryData(KEY, user)
    void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== KEY[0] })
  }
  const signIn = useMutation({
    mutationFn: (v: { email: string; password: string }) => api.post<Session>("/auth/sign-in", v).then((r) => r.data.user),
    onSuccess: settle,
  })
  const signUp = useMutation({
    mutationFn: (v: ${SIGN_UP}) => api.post<Session>("/auth/sign-up", v).then((r) => r.data.user),
    onSuccess: settle,
  })
  const signOut = useMutation({ mutationFn: () => api.post("/auth/sign-out").then(() => undefined), onSuccess: () => settle(null) })
  // Removes the account and everything it owns on the server, then signs out here.
  const deleteAccount = useMutation({ mutationFn: () => api.delete("/auth/me").then(() => undefined), onSuccess: () => settle(null) })
  return {
    user: me.data ?? null,
    isLoading: me.isLoading,
    error: signIn.error ?? signUp.error ?? deleteAccount.error ?? null,
    signIn: (email: string, password: string) => signIn.mutateAsync({ email, password }),
    signUp: (values: ${SIGN_UP}) => signUp.mutateAsync(values),
    signOut: () => signOut.mutateAsync(),
    deleteAccount: () => deleteAccount.mutateAsync(),
  }
}
`
}

export const AUTH_DESCRIPTION = `- import { useAuth } from "@/hooks/useAuth": useAuth() -> { user: AuthUser | null ({ id, name, email }), isLoading, error, signIn(email, password), signUp({ name?, email, password }), signOut(), deleteAccount() }. Each action returns a promise that rejects with the reason (a wrong password, an email already in use): await it in a try/catch and show the message. The sign-in and sign-up screens call these, a screen for signed-in people checks user, and a record is the signed-in user's own when record.ownerId === user?.id. An app with accounts must let people delete theirs (the app stores require it): put a "Delete account" action on the profile or settings screen that asks for confirmation (Alert.alert with a destructive button), then awaits deleteAccount() and returns to the sign-in screen; it also removes everything the account owns.`
