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

export const USER_TYPE = `export type AuthUser = { id: string; name: string; email: string; avatar?: string }`
export const SIGN_UP = `{ name?: string; email: string; password: string }`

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

// No backend is connected, so there is no account to check a password against: signing in or up makes this the
// app's one local user, who owns what it creates.
const localUser = (email: string, name?: string): AuthUser => ({ id: ${JSON.stringify(LOCAL_OWNER)}, name: name?.trim() || email.split("@")[0], email })

// The connected backend refuses these, so refusing them here too makes a sign-in screen without a password field
// fail in the preview and its checks, not only once a backend is connected.
const checkPassword = (password: string, isNew: boolean) => {
  if (!password) throw new Error("Enter your password.")
  if (isNew && password.length < 8) throw new Error("Use at least 8 characters for the password.")
}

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
    signIn: async (email: string, password: string) => {
      checkPassword(password, false)
      return sign(localUser(email))
    },
    signUp: async (values: ${SIGN_UP}) => {
      checkPassword(values.password, true)
      return sign(localUser(values.email, values.name))
    },
    signOut: async () => setUser(null),
    // Nothing is stored anywhere but this device, so deleting the account is signing out of it.
    deleteAccount: async () => setUser(null),
  }
}
`
}

export const AUTH_DESCRIPTION = `- import { useAuth } from "@/hooks/useAuth": useAuth() -> { user: AuthUser | null ({ id, name, email }), isLoading, error, signIn(email, password), signUp({ name?, email, password }), signOut(), deleteAccount() }. Each action returns a promise that rejects with the reason (a wrong password, an email already in use): await it in a try/catch and show the message. An account always has an email and a password (at least 8 characters), so the way in asks for both, with a password field (secureTextEntry), and offers both signing in and creating an account (signUp with the name too); never sign in with only a name or an email. The sign-in and sign-up screens call these and then leave with router.replace("/") from "expo-router", which opens the person's first screen; never go() or push, which keep the form, password and all, behind the app for the back button to show. A screen for signed-in people checks user, and a record is the signed-in user's own when record.ownerId === user?.id. A screen about the person's own things ("My shelf", "My listings", "My requests") filters to them with that check, since a collection many people write to lists everyone's records. Other people's names and emails can't be looked up, so to show who made a record, the create() that makes it also stores user.name in the collection's name field (e.g. ownerName), an update() leaves that field out (the person editing may not be the one who made it), and screens show it; never a placeholder such as "Neighbour" or "Someone". An app with accounts must let people sign out and delete their account (the app stores require it): on its one account screen (the profile or settings, where it has one), "Sign out" awaits signOut() and leaves with router.replace("/"), and "Delete account" asks for confirmation (Alert.alert with a destructive button), then awaits deleteAccount() and leaves the same way; it also removes everything the account owns.`
