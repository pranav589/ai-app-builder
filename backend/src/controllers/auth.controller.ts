import { createHash, randomBytes } from "node:crypto"
import type { Request, Response, NextFunction } from "express"
import { identity, IdentityError } from "../services/identity"
import { extractToken } from "../middleware/requireUser"
import { SESSION_COOKIE, SESSION_COOKIE_OPTIONS } from "../services/session"
import { ensureUser } from "../services/users"
import { forgetSession } from "../services/current-user"
import { validateCredentials } from "@app/shared/auth-validation"
import { overLimit } from "../services/app-backend/rate-limit"
import { FRONTEND_URL } from "../services/frontend-url"
import type { IdentitySession, OAuthProvider } from "../services/identity/types"

// Each sign-up can mean a fresh set of free credits, so one network gets only a few an hour. Counted in this
// process's memory (fine for a first brake; a second server instance would count on its own).
const SIGNUPS_PER_IP_PER_HOUR = 5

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
      res.clearCookie(SESSION_COOKIE, { path: "/" })
      res.json({ user: null })
      return
    }
    const user = await ensureUser(authUser)
    res.json({ user })
  } catch (err) {
    console.error("session lookup failed", err)
    res.status(503).json({ user: null })
  }
}

/** The shared end of every way in: make sure the user row exists (first sign-in grants the free credits), set our cookie. */
async function finishSignIn(res: Response, { token, user: authUser }: IdentitySession) {
  const user = await ensureUser(authUser)
  res.cookie(SESSION_COOKIE, token, SESSION_COOKIE_OPTIONS)
  res.json({ user })
}

function failSignIn(res: Response, err: unknown, what: string) {
  if (err instanceof IdentityError) return sendIdentityError(res, err)
  console.error(`${what} failed`, err)
  res.status(500).json({ error: "Something went wrong. Try again." })
}

// The PKCE verifier of a sign-in in progress lives in this cookie, which only the browser that started it holds, so a
// code from a link someone else made (login CSRF) can't be redeemed in a victim's browser.
const OAUTH_VERIFIER_COOKIE = "oauth_verifier"
const OAUTH_VERIFIER_OPTIONS = { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/api/auth" }
const OAUTH_VERIFIER_MAX_AGE_MS = 10 * 60 * 1000

/** Sends the browser to the provider (through Supabase); it returns to the app's /auth/callback with a one-time code in the query. */
export const oauthStart = (provider: OAuthProvider) => (_req: Request, res: Response) => {
  const verifier = randomBytes(32).toString("base64url")
  const challenge = createHash("sha256").update(verifier).digest("base64url")
  res.cookie(OAUTH_VERIFIER_COOKIE, verifier, { ...OAUTH_VERIFIER_OPTIONS, maxAge: OAUTH_VERIFIER_MAX_AGE_MS })
  res.redirect(302, identity.oauthUrl(provider, `${FRONTEND_URL}/auth/callback`, challenge))
}

/** The callback page posts the code it found in the query here; with this browser's verifier it becomes our own session. */
export async function oauthSignIn(req: Request, res: Response) {
  const code = String(req.body?.code || "")
  const verifier = String(req.cookies?.[OAUTH_VERIFIER_COOKIE] || "")
  // One attempt per verifier, whatever the outcome.
  res.clearCookie(OAUTH_VERIFIER_COOKIE, OAUTH_VERIFIER_OPTIONS)
  if (!code || code.length > 512 || !verifier) {
    res.status(400).json({ error: "Sign-in didn't complete. Try again." })
    return
  }
  try {
    await finishSignIn(res, await identity.signInWithCode(code, verifier))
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
    await finishSignIn(res, await identity.signIn(input))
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

  if (overLimit(`signup:${req.ip}`, SIGNUPS_PER_IP_PER_HOUR, 60 * 60 * 1000)) {
    res.status(429).json({ error: "Too many accounts created from your network. Try again in an hour." })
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

export async function signOut(req: Request, res: Response, next: NextFunction) {
  const token = extractToken(req)
  if (token) {
    forgetSession(token)
    await identity.signOut(token).catch(() => undefined)
  }
  res.clearCookie(SESSION_COOKIE, { path: "/" })
  res.json({ ok: true })
}
