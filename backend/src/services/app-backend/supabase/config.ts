import { hasSecretKey } from "@/lib/crypto/secret-box"

// Supabase's OAuth app for this builder (Supabase dashboard -> Organization
// settings -> OAuth Apps). It lets a creator authorize us to create projects in
// their organization through the Management API. Not to be confused with the
// SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY the platform itself signs users in with.

export const SUPABASE_API = "https://api.supabase.com/v1"

const REGION_GROUPS = ["americas", "emea", "apac"] as const
export type RegionGroup = (typeof REGION_GROUPS)[number]

/** Where new projects are created (Supabase picks a region inside the group). Closest to the builder's server is best. */
export function regionGroup(): RegionGroup {
  const v = process.env.SUPABASE_PROJECT_REGION_GROUP?.trim().toLowerCase()
  return REGION_GROUPS.find((g) => g === v) ?? "apac"
}

export class SupabaseConfigError extends Error {}

export function connectConfig() {
  const clientId = process.env.SUPABASE_OAUTH_CLIENT_ID?.trim()
  const clientSecret = process.env.SUPABASE_OAUTH_CLIENT_SECRET?.trim()
  if (!clientId || !clientSecret) throw new SupabaseConfigError("SUPABASE_OAUTH_CLIENT_ID and SUPABASE_OAUTH_CLIENT_SECRET must be set.")
  if (!hasSecretKey()) throw new SupabaseConfigError("SECRETS_ENCRYPTION_KEY must be set.")
  const base = (process.env.NEXT_PUBLIC_APP_URL || "").replace(/\/+$/, "")
  // Must match a redirect URL registered on the OAuth app exactly.
  const redirectUri = process.env.SUPABASE_OAUTH_REDIRECT_URI?.trim() || `${base}/api/backend-providers/supabase/callback`
  if (!/^https?:\/\//.test(redirectUri)) throw new SupabaseConfigError("Set SUPABASE_OAUTH_REDIRECT_URI or NEXT_PUBLIC_APP_URL.")
  return { clientId, clientSecret, redirectUri }
}

export function isConnectConfigured() {
  try {
    connectConfig()
    return true
  } catch {
    return false
  }
}
