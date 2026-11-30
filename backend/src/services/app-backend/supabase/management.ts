import { SUPABASE_API, type RegionGroup } from "./config"

// A thin client for the parts of Supabase's Management API provisioning needs.

/** Supabase rejected the token: the creator revoked the app. */
export class SupabaseRevokedError extends Error {}

/** A failure the creator can act on (limits, rate limit, a failed project). */
export class SupabaseApiError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message)
  }
}

async function call<T>(token: string, path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`${SUPABASE_API}${path}`, {
    method: init.method ?? "GET",
    headers: { authorization: `Bearer ${token}`, ...(init.body !== undefined ? { "content-type": "application/json" } : {}) },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(30_000),
  })
  if (res.status === 401) throw new SupabaseRevokedError()
  if (res.status === 429) throw new SupabaseApiError("Supabase is rate limiting requests. Try again in a minute.", 429)
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    const detail = typeof data?.message === "string" ? data.message : `HTTP ${res.status}`
    throw new SupabaseApiError(res.status === 402 || res.status === 403 ? `Supabase wouldn't create the project: ${detail}` : `Supabase answered: ${detail}`, res.status)
  }
  return data as T
}

export type SupabaseProject = { ref: string; name: string; status: string }

export const listOrganizations = (token: string) => call<{ slug: string; name: string }[]>(token, "/organizations")

// Supabase wants exactly one of `region` (deprecated) or `region_selection`.
export const createProject = (token: string, body: { name: string; organization_slug: string; db_pass: string; region: RegionGroup }) =>
  call<SupabaseProject>(token, "/projects", {
    method: "POST",
    body: { name: body.name, organization_slug: body.organization_slug, db_pass: body.db_pass, region_selection: { type: "smartGroup", code: body.region } },
  })

export const getProject = (token: string, ref: string) => call<SupabaseProject>(token, `/projects/${encodeURIComponent(ref)}`)

type ApiKey = { name: string; api_key: string | null; type?: string | null }

/** The project's legacy `anon` and `service_role` keys (JWTs that work against Auth and Storage). */
export async function getApiKeys(token: string, ref: string) {
  const keys = await call<ApiKey[]>(token, `/projects/${encodeURIComponent(ref)}/api-keys?reveal=true`)
  const pick = (name: string) => keys.find((k) => k.name === name && k.api_key)?.api_key ?? null
  return { anon: pick("anon"), serviceRole: pick("service_role") }
}

type PoolerConfig = { db_user: string; db_host: string; db_port: number; db_name: string; database_type?: string }

/** The shared pooler's host and user. It is reachable over IPv4, unlike the project's direct host. */
export async function getPooler(token: string, ref: string) {
  const configs = await call<PoolerConfig[]>(token, `/projects/${encodeURIComponent(ref)}/config/database/pooler`)
  return configs.find((c) => c.database_type !== "READ_REPLICA") ?? configs[0] ?? null
}

/** Lets the app's end users sign up and in at once, without a confirmation email step (our sign-up call returns a session). */
export const enableAutoconfirm = (token: string, ref: string) =>
  call<unknown>(token, `/projects/${encodeURIComponent(ref)}/config/auth`, { method: "PATCH", body: { mailer_autoconfirm: true } })
