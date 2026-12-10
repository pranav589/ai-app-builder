import { createHash, randomBytes } from "node:crypto"
import type { Request, Response, NextFunction } from "express"
import { identity, IdentityError } from "../services/identity"
import { extractToken } from "../middleware/requireUser"
import { SESSION_COOKIE, SESSION_COOKIE_CLEAR_OPTIONS, SESSION_COOKIE_OPTIONS } from "../services/session"
import { DisposableEmailError, ensureUser, SignupLimitError } from "../services/users"
import { forgetSession } from "../services/current-user"
import { validateCredentials, validateEmail, validatePassword } from "@app/shared/auth-validation"
import { overLimit } from "../services/app-backend/rate-limit"
import { FRONTEND_URL } from "../services/frontend-url"
import type { IdentitySession, OAuthProvider } from "../services/identity/types"

// Each new account gets free credits, so one network gets only a few an hour. Counted in this
// process's memory (fine for a first brake; a second server instance would count on its own).
const SIGNUPS_PER_IP_PER_HOUR = 5
const SIGNUP_WINDOW_MS = 60 * 60 * 1000
const DISPOSABLE_EMAIL_MESSAGE = "Temporary email addresses can't be used. Sign in with an account that uses a permanent email."
const SIGNUP_LIMIT_MESSAGE = "Too many accounts created from your network. Try again in an hour."

/** 4xx from the provider is the person's to fix; anything else upstream is our 502 (503 stays "try again"). */
function sendIdentityError(res: Response, err: IdentityError) {
  res.status(err.status === 503 ? 503 : err.status < 500 ? err.status : 502).json({ error: err.message, code: err.code })
}

export async function getSession(req: Request, res: Response, next: NextFunction) {
  const token = extractToken(req)
  if (!token) {
    res.json({ user: null })
    return
  }

  try {
    const authUser = await identity.getSessionUser(token)
    if (!authUser) {
      res.clearCookie(SESSION_COOKIE, SESSION_COOKIE_CLEAR_OPTIONS)
      res.json({ user: null })
      return
    }
    const user = await ensureUser(authUser)
    res.json({ user })
  } catch (err) {
    // A throwaway address that never got an account is just not signed in here.
    if (err instanceof DisposableEmailError) {
      res.json({ user: null })
      return
    }
    console.error("session lookup failed", err)
    res.status(503).json({ user: null })
  }
}

/** The shared end of every way in: make sure the user row exists (first sign-in grants the free credits, within the per-network limit on new accounts), set our cookie. */
async function finishSignIn(req: Request, res: Response, { token, user: authUser }: IdentitySession) {
  const user = await ensureUser(authUser, () => !overLimit(`new-account:${req.ip}`, SIGNUPS_PER_IP_PER_HOUR, SIGNUP_WINDOW_MS))
  res.cookie(SESSION_COOKIE, token, SESSION_COOKIE_OPTIONS)
  res.json({ user })
}

function failSignIn(res: Response, err: unknown, what: string) {
  if (err instanceof SignupLimitError) {
    res.status(429).json({ error: SIGNUP_LIMIT_MESSAGE })
    return
  }
  if (err instanceof DisposableEmailError) {
    res.status(403).json({ error: DISPOSABLE_EMAIL_MESSAGE })
    return
  }
  if (err instanceof IdentityError) return sendIdentityError(res, err)
  console.error(`${what} failed`, err)
  res.status(500).json({ error: "Something went wrong. Try again." })
}

// The PKCE verifier of a flow in progress (social sign-in, password reset) lives in a cookie only the browser that
// started it holds, so a code from a link someone else made (login CSRF) can't be redeemed in a victim's browser.
const OAUTH_VERIFIER_COOKIE = "oauth_verifier"
const RESET_VERIFIER_COOKIE = "reset_verifier"
const VERIFIER_COOKIE_OPTIONS = { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/api/auth" }
const OAUTH_VERIFIER_MAX_AGE_MS = 10 * 60 * 1000
// As long as Supabase keeps a recovery link valid by default (an hour).
const RESET_VERIFIER_MAX_AGE_MS = 60 * 60 * 1000

/** Makes a fresh verifier and returns its S256 challenge for the provider; `keep()` stores the verifier in `cookie`. */
function startPkce(res: Response, cookie: string, maxAge: number) {
  const verifier = randomBytes(32).toString("base64url")
  return {
    challenge: createHash("sha256").update(verifier).digest("base64url"),
    keep: () => void res.cookie(cookie, verifier, { ...VERIFIER_COOKIE_OPTIONS, maxAge }),
  }
}

/** Sends the browser to the provider (through Supabase); it returns to the app's /auth/callback with a one-time code in the query. */
export const oauthStart = (provider: OAuthProvider) => (_req: Request, res: Response) => {
  const pkce = startPkce(res, OAUTH_VERIFIER_COOKIE, OAUTH_VERIFIER_MAX_AGE_MS)
  pkce.keep()
  res.redirect(302, identity.oauthUrl(provider, `${FRONTEND_URL}/auth/callback`, pkce.challenge))
}

/** The callback page posts the code it found in the query here; with this browser's verifier it becomes our own session. */
export async function oauthSignIn(req: Request, res: Response) {
  const code = String(req.body?.code || "")
  const verifier = String(req.cookies?.[OAUTH_VERIFIER_COOKIE] || "")
  // One attempt per verifier, whatever the outcome.
  res.clearCookie(OAUTH_VERIFIER_COOKIE, VERIFIER_COOKIE_OPTIONS)
  if (!code || code.length > 512 || !verifier) {
    res.status(400).json({ error: "Sign-in didn't complete. Try again." })
    return
  }
  try {
    await finishSignIn(req, res, await identity.signInWithCode(code, verifier))
  } catch (err) {
    failSignIn(res, err, "oauth sign-in")
  }
}

export async function signIn(req: Request, res: Response, next: NextFunction) {
  const body = req.body || {}
  const input = {
    email: String(body.email || "").trim().toLowerCase(),
    password: String(body.password || ""),
  }
  const fieldErrors = validateCredentials("sign-in", input)
  if (Object.keys(fieldErrors).length) {
    res.status(400).json({ error: "Check the highlighted fields", fieldErrors })
    return
  }

  try {
    await finishSignIn(req, res, await identity.signIn(input))
  } catch (err) {
    failSignIn(res, err, "sign-in")
  }
}

export async function signUp(req: Request, res: Response, next: NextFunction) {
  const body = req.body || {}
  const input = {
    name: String(body.name || "").trim(),
    email: String(body.email || "").trim().toLowerCase(),
    password: String(body.password || ""),
  }
  const fieldErrors = validateCredentials("sign-up", input)
  if (Object.keys(fieldErrors).length) {
    res.status(400).json({ error: "Check the highlighted fields", fieldErrors })
    return
  }

  if (overLimit(`signup:${req.ip}`, SIGNUPS_PER_IP_PER_HOUR, SIGNUP_WINDOW_MS)) {
    res.status(429).json({ error: SIGNUP_LIMIT_MESSAGE })
    return
  }

  try {
    const signedUp = await identity.signUp(input)
    if ("confirmationSent" in signedUp) {
      res.status(202).json({ confirmationSent: true })
      return
    }
    const { token, user: authUser } = signedUp
    let user
    try {
      user = await ensureUser(authUser)
    } catch (e) {
      console.error("sign-up: account created but user record failed", e)
      res.status(500).json({
        error: "Your account was created, but we couldn't finish setting it up. Please sign in.",
      })
      return
    }
    res.cookie(SESSION_COOKIE, token, SESSION_COOKIE_OPTIONS)
    res.json({ user })
  } catch (err) {
    if (err instanceof IdentityError) {
      sendIdentityError(res, err)
      return
    }
    console.error("sign-up failed", err)
    res.status(500).json({ error: "Something went wrong. Try again." })
  }
}

const FORGOTS_PER_IP_PER_HOUR = 10
const FORGOTS_PER_EMAIL_PER_HOUR = 3

/** Always answers 200 for a well-formed address, so the response never says whether an account exists. */
export async function forgotPassword(req: Request, res: Response) {
  const email = String(req.body?.email || "").trim().toLowerCase()
  const emailError = validateEmail(email)
  if (emailError) {
    res.status(400).json({ error: "Check the highlighted fields", fieldErrors: { email: emailError } })
    return
  }
  if (overLimit(`forgot-ip:${req.ip}`, FORGOTS_PER_IP_PER_HOUR, 60 * 60 * 1000)) {
    res.status(429).json({ error: "Too many reset requests from your network. Try again in an hour." })
    return
  }
  // Per address, so nobody can fill a stranger's inbox; skipped quietly for the same reason as above.
  if (overLimit(`forgot:${email}`, FORGOTS_PER_EMAIL_PER_HOUR, 60 * 60 * 1000)) {
    res.json({ ok: true })
    return
  }

  try {
    const pkce = startPkce(res, RESET_VERIFIER_COOKIE, RESET_VERIFIER_MAX_AGE_MS)
    await identity.sendPasswordReset(email, `${FRONTEND_URL}/auth/reset`, pkce.challenge)
    // Only once the provider accepted it: a refused or throttled request sent no email, and replacing the verifier now would break the link from the last one that did go out.
    pkce.keep()
  } catch (err) {
    // A 4xx from the provider can depend on the address (unknown, unconfirmed, throttled): don't pass it on.
    if (!(err instanceof IdentityError && err.status < 500)) return failSignIn(res, err, "password reset request")
  }
  res.json({ ok: true })
}

/** The reset page posts the code from the emailed link and the new password; with this browser's verifier that sets the password and signs the person in. */
export async function resetPassword(req: Request, res: Response) {
  const code = String(req.body?.code || "")
  const password = String(req.body?.password || "")
  const passwordError = validatePassword(password, "sign-up")
  if (passwordError) {
    // Before the verifier is spent, so they can correct it and submit again.
    res.status(400).json({ error: "Check the highlighted fields", fieldErrors: { password: passwordError } })
    return
  }
  const verifier = String(req.cookies?.[RESET_VERIFIER_COOKIE] || "")
  // One attempt per verifier, whatever the outcome.
  res.clearCookie(RESET_VERIFIER_COOKIE, VERIFIER_COOKIE_OPTIONS)
  if (!code || code.length > 512 || !verifier) {
    res.status(400).json({ error: "This reset link can't be used here. Request a new one from the browser you will use to open it." })
    return
  }
  try {
    await finishSignIn(req, res, await identity.resetPassword(code, verifier, password))
  } catch (err) {
    failSignIn(res, err, "password reset")
  }
}

export async function signOut(req: Request, res: Response, next: NextFunction) {
  const token = extractToken(req)
  if (token) {
    forgetSession(token)
    await identity.signOut(token).catch(() => undefined)
  }
  res.clearCookie(SESSION_COOKIE, SESSION_COOKIE_CLEAR_OPTIONS)
  res.json({ ok: true })
}
