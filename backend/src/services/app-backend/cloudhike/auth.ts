import { AppBackendError, type AppAuthApi, type AppEnv, type AppUser } from "../contract"

// The app's own end users, on CloudHike Auth (a better-auth style HTTP API).

async function authCall<T>(env: AppEnv, path: string, init: { method?: string; body?: unknown; token?: string } = {}): Promise<T> {
  if (!env.AUTH_URL || !env.AUTH_PUBLISHABLE_KEY) throw new AppBackendError("The app's CloudHike Auth isn't ready.", 409)
  const headers: Record<string, string> = { "x-api-key": env.AUTH_PUBLISHABLE_KEY }
  if (init.body !== undefined) headers["content-type"] = "application/json"
  if (init.token) headers.authorization = `Bearer ${init.token}`
  let res: Response
  try {
    res = await fetch(`${env.AUTH_URL.replace(/\/+$/, "")}${path}`, {
      method: init.method ?? "GET",
      headers,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    })
  } catch {
    throw new AppBackendError("Couldn't reach the sign-in service. Try again.", 503)
  }
  const data = (await res.json().catch(() => null)) as (T & { message?: string }) | null
  if (!res.ok) {
    if (res.status === 503) throw new AppBackendError("The app's backend is waking up. Try again in a moment.", 503)
    throw new AppBackendError(res.status < 500 && data?.message ? data.message : "Something went wrong. Try again.", res.status < 500 ? res.status : 502)
  }
  return data as T
}

const toUser = (u: { id: string; name?: string | null; email: string; image?: string | null }): AppUser => ({
  id: u.id,
  name: u.name || u.email.split("@")[0],
  email: u.email,
  ...(u.image ? { avatar: u.image } : {}),
})

/** `resetRedirect` is where the emailed password-reset link lands. */
export function authApi(env: AppEnv, resetRedirect: string): AppAuthApi {
  type AuthRes = { token: string; user: { id: string; name?: string; email: string; image?: string } }
  return {
    async signUp(input: { name?: string; email: string; password: string }) {
      if (String(input.password ?? "").length < 8) throw new AppBackendError("Use at least 8 characters for the password.")
      const r = await authCall<AuthRes>(env, "/sign-up/email", {
        method: "POST",
        body: { name: input.name?.trim() || input.email.split("@")[0], email: input.email, password: input.password },
      })
      return { token: r.token, user: toUser(r.user) }
    },
    async signIn(input: { email: string; password: string }) {
      const r = await authCall<AuthRes>(env, "/sign-in/email", { method: "POST", body: { email: input.email, password: input.password } })
      return { token: r.token, user: toUser(r.user) }
    },
    async current(token: string) {
      if (!token) return null
      const r = await authCall<{ user?: AuthRes["user"] } | null>(env, "/get-session", { token }).catch((e) => {
        if (e instanceof AppBackendError && e.status === 401) return null
        throw e
      })
      return r?.user ? toUser(r.user) : null
    },
    async signOut(token: string) {
      if (token) await authCall(env, "/sign-out", { method: "POST", body: {}, token }).catch(() => {})
    },
    async deleteAccount(token: string) {
      // better-auth's own endpoint; it only exists when the workspace's auth server has user deletion enabled.
      await authCall(env, "/delete-user", { method: "POST", body: {}, token })
    },
    async resetPassword(email: string) {
      await authCall(env, "/request-password-reset", { method: "POST", body: { email, redirectTo: resetRedirect } })
    },
  }
}
