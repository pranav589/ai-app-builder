import { randomUUID } from "node:crypto"

import { AppBackendError } from "./contract"

// Rules for the files an app's users upload, the same on every provider: which
// types, how big, and what a stored key looks like. Providers only move bytes.

export const MAX_UPLOAD = 8 * 1024 * 1024
const EXTENSIONS: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/heic": "heic", "application/pdf": "pdf" }
const FILE_KEY = /^uploads\/\d{4}-\d{2}\/[0-9a-f-]{36}\.([a-z]{2,5})$/

export const UPLOAD_TYPES = Object.keys(EXTENSIONS)

export const CACHE_CONTROL = "public, max-age=31536000, immutable"

/** Checks a picked file (a base64 data URL) and names where to store it. Throws a 400 AppBackendError. */
export function parseUpload(dataUrl: string) {
  const m = /^data:([\w/+.-]+);base64,(.*)$/s.exec(dataUrl)
  if (!m) throw new AppBackendError("That file couldn't be read.")
  const type = m[1].toLowerCase()
  const ext = EXTENSIONS[type]
  if (!ext) throw new AppBackendError("That file type isn't supported.")
  const body = Buffer.from(m[2], "base64")
  if (body.length > MAX_UPLOAD) throw new AppBackendError("That file is too large (8 MB max).")
  return { type, body, key: `uploads/${new Date().toISOString().slice(0, 7)}/${randomUUID()}.${ext}` }
}

/** The content type of a stored key we could have issued; a 404 AppBackendError for anything else. */
export function typeOfKey(key: string) {
  const m = FILE_KEY.exec(key)
  if (!m) throw new AppBackendError("Not found.", 404)
  return Object.entries(EXTENSIONS).find(([, ext]) => ext === m[1])?.[0] ?? "application/octet-stream"
}
