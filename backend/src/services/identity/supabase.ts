import { endSession, endUserSessions, findSessionUser, startSession } from "./sessions"
import { IdentityError, type IdentityProvider, type IdentitySession, type IdentityUser } from "./types"

// Supabase Auth (SUPABASE_URL + SUPABASE_PUBLISHABLE_KEY) checks the email and password; the
// builder's own session (identity/sessions.ts) is what the cookie holds. Supabase's access
// tokens expire in about an hour and its refresh tokens rotate, which doesn't fit a 30-day
// cookie that server-rendered pages can read but not update.

type SupabaseUser = { id: string; email?: string; user_metadata?: { name?: string; full_name?: string; user_name?: string } }
type SupabaseSession = { access_token?: string; user?: SupabaseUser }

async function call<T>(path: string, init: { method?: "GET" | "POST" | "PUT"; body?: unknown; token?: string } = {}): Promise<T> {
  const headers: Record<string, string> = {
    apikey: process.env.SUPABASE_PUBLISHABLE_KEY!,
    "content-type": "application/json",
  }
  if (init.token) headers.authorization = `Bearer ${init.token}`

  let res: Response
  try {
    res = await fetch(`${process.env.SUPABASE_URL}/auth/v1${path}`, {
      method: init.method ?? "POST",
      headers,
      body: init.method === "GET" ? undefined : JSON.stringify(init.body ?? {}),
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    })
  } catch {
    throw new IdentityError("Couldn't reach the sign-in service. Try again.", 503)
  }

  const text = await res.text()
  let data: unknown = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    // non-JSON body
  }

  if (!res.ok) {
    const err = (data ?? {}) as { msg?: string; message?: string; error_code?: string }
    // Only 4xx messages are meant for people; hide anything from a 5xx.
    const message = (res.status < 500 && (err.msg ?? err.message)) || "Something went wrong. Try again."
    throw new IdentityError(message, res.status, err.error_code)
  }
  return data as T
}

/** Supabase opens a session of its own on every sign-in; we never use it, so close it. */
function closeSupabaseSession(token: string) {
  void call("/logout?scope=local", { token }).catch(() => undefined)
}

async function openSession(data: SupabaseSession): Promise<IdentitySession> {
  const { access_token: accessToken, user } = data
  if (accessToken && user && !user.email) {
    // GitHub gives no address when the account has no verified one; we need it to tell accounts apart and to reach people.
    closeSupabaseSession(accessToken)
    throw new IdentityError("Your account has no verified email address. Verify one with the provider, or sign in another way.", 400, "no_email")
  }
  if (!accessToken || !user?.email) {
    throw new IdentityError("Something went wrong. Try again.", 502, "no_session")
  }
  closeSupabaseSession(accessToken)
  // Email sign-up stores `name`; Google sends `full_name`; GitHub often has no real name, only `user_name`.
  const meta = user.user_metadata
  const identityUser: IdentityUser = { id: user.id, email: user.email, name: meta?.name ?? meta?.full_name ?? meta?.user_name ?? null }
  return { token: await startSession(identityUser), user: identityUser }
}

export const supabaseIdentity: IdentityProvider = {
  async signUp({ name, email, password }) {
    const data = await call<SupabaseSession>("/signup", { body: { email, password, data: { name } } })
    // With "Confirm email" on, Supabase answers with the new user and no session: signing the person in anyway
    // would skip the check, so they are told to confirm instead. Confirmed or not, nobody gets credits until
    // they first sign in (ensureUser), so an unconfirmed address never costs anything.
    if (!data.access_token) return { confirmationSent: true }
    return openSession(data)
  },
  async signIn({ email, password }) {
    return openSession(await call<SupabaseSession>("/token?grant_type=password", { body: { email, password } }))
  },
  async sendPasswordReset(email, redirectTo, codeChallenge) {
    // PKCE like the social sign-ins: the emailed link carries only a code that the starting browser's verifier can redeem.
    await call(`/recover?redirect_to=${encodeURIComponent(redirectTo)}`, {
      body: { email, code_challenge: codeChallenge, code_challenge_method: "s256" },
    })
  },
  async resetPassword(code, codeVerifier, password) {
    const data = await call<SupabaseSession>("/token?grant_type=pkce", { body: { auth_code: code, code_verifier: codeVerifier } })
    if (!data.access_token || !data.user) throw new IdentityError("Something went wrong. Try again.", 502, "no_session")
    // Must finish before openSession, which closes this Supabase session.
    await call("/user", { method: "PUT", token: data.access_token, body: { password } })
    await endUserSessions(data.user.id)
    return openSession(data)
  },
  oauthUrl(provider, redirectTo, codeChallenge) {
    const url = new URL(`${process.env.SUPABASE_URL}/auth/v1/authorize`)
    url.searchParams.set("provider", provider)
    url.searchParams.set("redirect_to", redirectTo)
    // PKCE: Supabase answers with a one-time ?code=, not a token, and redeems it only for the matching verifier.
    url.searchParams.set("code_challenge", codeChallenge)
    url.searchParams.set("code_challenge_method", "s256")
    return url.toString()
  },
  async signInWithCode(code, codeVerifier) {
    // Whatever the browser sends is only a code: Supabase rejects one that is forged, expired, used, or paired with another flow's verifier.
    return openSession(await call<SupabaseSession>("/token?grant_type=pkce", { body: { auth_code: code, code_verifier: codeVerifier } }))
  },
  getSessionUser: findSessionUser,
  signOut: endSession,
}
