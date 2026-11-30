import { AppBackendError, type AppEnv } from "../contract"
import { CACHE_CONTROL, parseUpload, typeOfKey } from "../uploads"

// The app's files, in a private Supabase Storage bucket reached with the
// project's service-role key (which never leaves this server).

export const BUCKET = "uploads"

function config(env: AppEnv) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) throw new AppBackendError("The app's Supabase storage isn't ready.", 409)
  return { base: `${env.SUPABASE_URL.replace(/\/+$/, "")}/storage/v1`, key: env.SUPABASE_SERVICE_ROLE_KEY }
}

const headers = (key: string) => ({ apikey: key, authorization: `Bearer ${key}` })
const objectPath = (key: string) => key.split("/").map(encodeURIComponent).join("/")

/** Creates the bucket if it isn't there; safe to run again. */
export async function ensureBucket(env: AppEnv) {
  const { base, key } = config(env)
  const res = await fetch(`${base}/bucket`, {
    method: "POST",
    headers: { ...headers(key), "content-type": "application/json" },
    body: JSON.stringify({ id: BUCKET, name: BUCKET, public: false }),
    signal: AbortSignal.timeout(20_000),
  })
  // An existing bucket answers 400 or 409 "Duplicate".
  if (!res.ok && !/duplicate|already exists/i.test(await res.text())) throw new Error(`Supabase Storage bucket setup failed: ${res.status}`)
}

/** Stores a picked file. `fileUrl` maps the stored key to the URL this server serves it from. */
export async function uploadFile(env: AppEnv, dataUrl: string, fileUrl: (key: string) => string) {
  const { type, body, key } = parseUpload(dataUrl)
  const { base, key: apiKey } = config(env)
  const res = await fetch(`${base}/object/${BUCKET}/${objectPath(key)}`, {
    method: "POST",
    headers: { ...headers(apiKey), "content-type": type, "cache-control": CACHE_CONTROL },
    body: new Uint8Array(body),
    signal: AbortSignal.timeout(30_000),
  })
  if (!res.ok) throw new AppBackendError("That file couldn't be saved. Try again.", 502)
  return { url: fileUrl(key) }
}

/** The bytes of a stored file, for serving from our origin. */
export async function readFile(env: AppEnv, key: string) {
  const type = typeOfKey(key)
  const { base, key: apiKey } = config(env)
  const res = await fetch(`${base}/object/${BUCKET}/${objectPath(key)}`, { headers: headers(apiKey), signal: AbortSignal.timeout(30_000) })
  if (res.status === 404 || res.status === 400) throw new AppBackendError("Not found.", 404)
  if (!res.ok) throw new AppBackendError("The file couldn't be loaded.", 502)
  return { body: new Uint8Array(await res.arrayBuffer()), type }
}
