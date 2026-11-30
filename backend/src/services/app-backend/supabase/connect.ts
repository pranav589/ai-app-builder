import { createHash } from "node:crypto"

import { sign } from "@/lib/crypto/secret-box"
import { forgetConnection as forget, getConnection, hasConnection as has, markRevoked as revoke, saveConnection } from "../connections"
import { ConnectError } from "../types"
import { connectConfig, SUPABASE_API } from "./config"

// Supabase OAuth: authorize URL, code exchange and token refresh. Access tokens
// last an hour, so unlike CloudHike the refresh token matters. The signed state
// that pins a flow to one user and app is ../connect-state.ts.

// PKCE without storing anything: the verifier is a keyed hash of the state, so
// the callback can recompute it, and nobody without our secret key can.
const codeVerifier = (state: string) => sign(`pkce:${state}`).split(".").pop()!
const codeChallenge = (state: string) => createHash("sha256").update(codeVerifier(state)).digest("base64url")

export function authorizeUrl(state: string) {
  const { clientId, redirectUri } = connectConfig()
  const url = new URL(`${SUPABASE_API}/oauth/authorize`)
  url.searchParams.set("client_id", clientId)
  url.searchParams.set("redirect_uri", redirectUri)
  url.searchParams.set("response_type", "code")
  url.searchParams.set("state", state)
  url.searchParams.set("code_challenge", codeChallenge(state))
  url.searchParams.set("code_challenge_method", "S256")
  return url.toString()
}

type TokenResponse = { access_token?: string; refresh_token?: string; expires_in?: number; error?: string; message?: string }

async function requestToken(params: Record<string, string>): Promise<TokenResponse & { ok: boolean; status: number }> {
  const { clientId, clientSecret } = connectConfig()
  let res: Response
  try {
    res = await fetch(`${SUPABASE_API}/oauth/token`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
      },
      body: new URLSearchParams(params),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    })
  } catch {
    throw new ConnectError("Couldn't reach Supabase.", "unreachable")
  }
  const data = (await res.json().catch(() => ({}))) as TokenResponse
  return { ...data, ok: res.ok, status: res.status }
}

const expiry = (expiresIn: number | undefined) => new Date(Date.now() + (expiresIn ?? 3600) * 1000)

// Supabase reports failures as { message }, not OAuth's { error }: a bad or used code is a 404,
// a wrong client id or secret a 422 or 403. Map them to the codes the callback understands.
function failureCode(r: TokenResponse & { status: number }) {
  if (r.error) return r.error
  if (r.status === 404 || r.status === 400) return "invalid_grant"
  if (r.status === 403 || r.status === 422) return "invalid_client"
  return `http_${r.status}`
}

/** Exchanges the authorization code for the user's tokens and stores them encrypted. */
export async function completeConnect(userId: string, code: string, state: string) {
  const { redirectUri } = connectConfig()
  const data = await requestToken({ grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: codeVerifier(state) })
  if (!data.ok || !data.access_token) throw new ConnectError(`Supabase token exchange failed: ${data.status} ${data.message ?? data.error ?? ""}`, failureCode(data))
  await saveConnection(userId, "supabase", { accessToken: data.access_token, refreshToken: data.refresh_token, expiresAt: expiry(data.expires_in) })
}

/** A usable access token for the user, refreshed when about to expire; null when they haven't connected or the link was revoked. */
export async function getAccessToken(userId: string): Promise<string | null> {
  const c = await getConnection(userId, "supabase")
  if (!c) return null
  if (!c.expiresAt || c.expiresAt.getTime() - Date.now() > 60_000) return c.accessToken
  if (!c.refreshToken) return null
  const data = await requestToken({ grant_type: "refresh_token", refresh_token: c.refreshToken })
  if (!data.ok || !data.access_token) {
    // A rejected refresh token means the person revoked the app; anything else (a 5xx) may pass.
    if (data.status === 400 || data.status === 401) await revoke(userId, "supabase")
    return null
  }
  await saveConnection(userId, "supabase", {
    accessToken: data.access_token,
    // Supabase rotates refresh tokens; keep the old one if it didn't send a new one.
    refreshToken: data.refresh_token ?? c.refreshToken,
    expiresAt: expiry(data.expires_in),
  })
  return data.access_token
}

export const hasConnection = (userId: string) => has(userId, "supabase")
export const markRevoked = (userId: string) => revoke(userId, "supabase")
export const forgetConnection = (userId: string) => forget(userId, "supabase")
