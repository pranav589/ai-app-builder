import { AppBackendError, type AppAuthApi, type AppEnv, type AppUser } from "../contract"

// The app's own end users, on the project's Supabase Auth (GoTrue) REST API.

type GoTrueUser = { id: string; email?: string; user_metadata?: { name?: string; avatar_url?: string } }
type GoTrueSession = { access_token?: string; user?: GoTrueUser }

function config(env: AppEnv) {
  if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) throw new AppBackendError("The app's Supabase Auth isn't ready.", 409)
  return { url: env.SUPABASE_URL.replace(/\/+$/, ""), key: env.SUPABASE_ANON_KEY }
}

async function authCall<T>(env: AppEnv, path: string, init: { method?: string; body?: unknown; token?: string; admin?: boolean } = {}): Promise<T> {
  const { url, key } = config(env)
  // The admin API (deleting a user) takes the project's service-role key, which only this server holds.
  const secret = init.admin ? env.SUPABASE_SERVICE_ROLE_KEY : undefined
  if (init.admin && !secret) throw new AppBackendError("The app's Supabase Auth isn't ready.", 409)
  const headers: Record<string, string> = { apikey: secret ?? key, authorization: `Bearer ${secret ?? init.token ?? key}` }
  if (init.body !== undefined) headers["content-type"] = "application/json"
  let res: Response
  try {
    res = await fetch(`${url}/auth/v1${path}`, {
      method: init.method ?? "GET",
      headers,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    })
  } catch {
    throw new AppBackendError("Couldn't reach the sign-in service. Try again.", 503)
  }
  const data = (await res.json().catch(() => null)) as (T & { msg?: string; message?: string; error_description?: string }) | null
  if (!res.ok) {
    if (res.status === 503) throw new AppBackendError("The app's backend is waking up. Try again in a moment.", 503)
    const detail = data?.msg ?? data?.message ?? data?.error_description
    throw new AppBackendError(res.status < 500 && detail ? detail : "Something went wrong. Try again.", res.status < 500 ? res.status : 502)
  }
  return data as T
}

const toUser = (u: GoTrueUser): AppUser => ({
  id: u.id,
  name: u.user_metadata?.name || (u.email ?? "").split("@")[0],
  email: u.email ?? "",
  ...(u.user_metadata?.avatar_url ? { avatar: u.user_metadata.avatar_url } : {}),
})

function session(r: GoTrueSession) {
  if (!r.access_token || !r.user) throw new AppBackendError("Check your email to confirm your account, then sign in.")
  return { token: r.access_token, user: toUser(r.user) }
}

/** `resetRedirect` is where the emailed password-reset link lands. */
export function authApi(env: AppEnv, resetRedirect: string): AppAuthApi {
  return {
    async signUp(input) {
      if (String(input.password ?? "").length < 8) throw new AppBackendError("Use at least 8 characters for the password.")
      const name = input.name?.trim() || input.email.split("@")[0]
      return session(await authCall<GoTrueSession>(env, "/signup", { method: "POST", body: { email: input.email, password: input.password, data: { name } } }))
    },
    async signIn(input) {
      return session(await authCall<GoTrueSession>(env, "/token?grant_type=password", { method: "POST", body: { email: input.email, password: input.password } }))
    },
    async current(token) {
      if (!token) return null
      const u = await authCall<GoTrueUser>(env, "/user", { token }).catch((e) => {
        // An expired or invalid token is a signed-out visitor, not a failure.
        if (e instanceof AppBackendError && (e.status === 401 || e.status === 403)) return null
        throw e
      })
      return u?.id ? toUser(u) : null
    },
    async signOut(token) {
      if (token) await authCall(env, "/logout", { method: "POST", body: {}, token }).catch(() => {})
    },
    async deleteAccount(token) {
      const user = await authCall<GoTrueUser>(env, "/user", { token })
      if (!user?.id) throw new AppBackendError("Sign in to delete your account.", 401)
      await authCall(env, `/admin/users/${encodeURIComponent(user.id)}`, { method: "DELETE", body: { should_soft_delete: false }, admin: true })
    },
    async resetPassword(email) {
      await authCall(env, `/recover?redirect_to=${encodeURIComponent(resetRedirect)}`, { method: "POST", body: { email } })
    },
  }
}
