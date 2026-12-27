import { z } from "zod"
import { RESERVED_KEY_PREFIXES } from "@app/shared/app-backend/providers"

// The app's server side: what runs in the creator's own backend (its provider's project) rather than on the phone. The AI only
// declares things here; Tendril generates and deploys whatever runs from them, so no AI-written code runs on a server.

/** How the AI names a key: what the server code reads it as. Providers keep some prefixes for themselves (RESERVED_KEY_PREFIXES). */
export const SECRET_NAME = /^[A-Z][A-Z0-9_]{2,39}$/
export const MAX_SECRETS = 8
export const MAX_APIS = 4
export const MAX_ENDPOINTS = 8
/** A sample is what the preview shows before the key is set, and the source of the response's type: a slice, not a dump. */
export const MAX_SAMPLE_BYTES = 16_000

const NAME = /^[a-z][a-zA-Z0-9]{1,30}$/
const PARAM = /^[A-Za-z_][A-Za-z0-9_.-]{0,40}$/
// Headers the platform sets itself, or that would let a call pass for someone else.
const RESERVED_HEADERS = new Set(["host", "content-length", "content-type", "cookie", "connection", "transfer-encoding", "origin", "referer"])

const secret = z
  .object({
    /** What the creator sees, e.g. "OpenWeather API key". */
    label: z.string().min(1).max(60),
    /** Where to get it, one sentence. */
    help: z.string().max(200).optional(),
    /** The page where the key is made. */
    url: z.string().url().startsWith("https://").max(300).optional(),
  })
  .strict()

const endpoint = z
  .object({
    /** Appended to the API's base URL. `{name}` parts are filled from the call's params, e.g. "/movie/{id}". */
    path: z.string().regex(/^\/[A-Za-z0-9\-._~/{}]*$/, "a path like /data/2.5/weather, with {name} for a part the call fills in").max(200),
    method: z.enum(["GET", "POST"]).default("GET"),
    /** Query parameters the app may send; nothing else is passed on. */
    params: z.array(z.string().regex(PARAM)).max(12).default([]),
    /** A realistic response, trimmed: the preview shows it until the key is set, and the app's types come from it. */
    sample: z.unknown().refine((v) => v !== undefined, "add a sample response"),
  })
  .strict()

const api = z
  .object({
    label: z.string().min(1).max(60),
    /** https only, no query: every endpoint's path is appended to it. */
    baseUrl: z.string().url().startsWith("https://").max(200),
    /** The `server.secrets` name holding the key. */
    key: z.string(),
    /** Where the key goes on each request. */
    auth: z.discriminatedUnion("in", [
      z.object({ in: z.literal("header"), name: z.string().regex(/^[A-Za-z][A-Za-z0-9-]{0,40}$/), prefix: z.string().max(20).optional() }).strict(),
      z.object({ in: z.literal("query"), name: z.string().regex(PARAM) }).strict(),
    ]),
    endpoints: z.record(z.string(), endpoint),
  })
  .strict()

export const serverSchema = z
  .object({
    /** Keys the creator types into the Integrations panel; they go straight to the backend's own secret store. */
    secrets: z.record(z.string(), secret).default({}),
    /** APIs called through the app's own Edge Function, which adds the key: it never reaches the phone. */
    apis: z.record(z.string(), api).default({}),
  })
  .strict()

export type ServerConfig = z.infer<typeof serverSchema>
export type ServerApi = ServerConfig["apis"][string]
export type ServerEndpoint = ServerApi["endpoints"][string]

/** The `{name}` parts of an endpoint path. */
export const pathParams = (path: string) => [...path.matchAll(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g)].map((m) => m[1])

function baseUrlProblem(raw: string): string | null {
  const url = new URL(raw)
  if (url.search || url.hash || url.username || url.password) return "must be a plain https address with no query, fragment or login in it."
  const host = url.hostname
  if (!host.includes(".") || /^[\d.]+$/.test(host) || host.includes(":") || /(^|\.)(localhost|local|internal)$/.test(host)) return "must be a public domain name, not an IP address or local host."
  return null
}

/** What's wrong with the server section, as messages the AI can fix. */
export function serverProblems(server: ServerConfig): { path: string; message: string }[] {
  const out: { path: string; message: string }[] = []
  const add = (path: string, message: string) => out.push({ path, message })

  const names = Object.keys(server.secrets)
  if (names.length > MAX_SECRETS) add("/server/secrets", `Declare at most ${MAX_SECRETS} keys, not ${names.length}.`)
  for (const name of names) {
    const at = `/server/secrets/${name}`
    if (!SECRET_NAME.test(name)) add(at, `"${name}" must be UPPER_SNAKE_CASE: a capital letter, then 2-39 capitals, digits or underscores.`)
    else {
      const reserved = RESERVED_KEY_PREFIXES.find((p) => name.startsWith(p))
      if (reserved) add(at, `"${name}" starts with ${reserved}, which the app's backend keeps for itself. Pick another name.`)
    }
  }

  const apis = Object.entries(server.apis)
  if (apis.length > MAX_APIS) add("/server/apis", `Declare at most ${MAX_APIS} APIs, not ${apis.length}.`)
  for (const [id, a] of apis) {
    const at = `/server/apis/${id}`
    if (!NAME.test(id)) add(at, `"${id}" must be a short camelCase name, like "weather" or "movieDb".`)
    if (!server.secrets[a.key]) add(`${at}/key`, `"${a.key}" isn't in server.secrets. Declare it there with a label and where to get it. Keys: ${names.join(", ") || "none"}.`)
    const base = baseUrlProblem(a.baseUrl)
    if (base) add(`${at}/baseUrl`, `"${a.baseUrl}" ${base}`)
    if (a.auth.in === "header" && RESERVED_HEADERS.has(a.auth.name.toLowerCase())) add(`${at}/auth/name`, `The key can't go in the "${a.auth.name}" header.`)
    const endpoints = Object.entries(a.endpoints)
    if (!endpoints.length) add(`${at}/endpoints`, "Declare at least one endpoint.")
    if (endpoints.length > MAX_ENDPOINTS) add(`${at}/endpoints`, `Declare at most ${MAX_ENDPOINTS} endpoints, not ${endpoints.length}.`)
    for (const [name, e] of endpoints) {
      const ep = `${at}/endpoints/${name}`
      if (!NAME.test(name)) add(ep, `"${name}" must be a short camelCase name, like "current" or "search".`)
      if (e.path.includes("..") || e.path.includes("//")) add(`${ep}/path`, `"${e.path}" can't contain ".." or "//".`)
      for (const p of pathParams(e.path)) if (e.params.includes(p)) add(`${ep}/params`, `"${p}" is already a {${p}} part of the path; leave it out of params.`)
      if (a.auth.in === "query" && e.params.includes(a.auth.name)) add(`${ep}/params`, `"${a.auth.name}" carries the key, so the app can't send it.`)
      if (JSON.stringify(e.sample).length > MAX_SAMPLE_BYTES) add(`${ep}/sample`, `The sample is over ${MAX_SAMPLE_BYTES / 1000} KB: keep a few items and the fields the screens use.`)
    }
  }
  return out
}
