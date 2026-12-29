/** Strings that look like credentials, as people paste them into chat or code. */
const SECRETS = [
  /\b(?:sk|rk)[-_](?:live|test|proj|ant|or)?[-_]?[A-Za-z0-9_-]{16,}/g,
  /\bsb_secret_[A-Za-z0-9_-]{10,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bAIza[A-Za-z0-9_-]{30,}/g,
  /\bAKIA[A-Z0-9]{16}\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  /(?<=\bBearer\s)[A-Za-z0-9._-]{20,}/g,
]

/** Screenshots sent to the reviewers: far bigger than everything else together, and not readable as text. */
const DATA_URL = /data:image\/[a-z+]+;base64,[A-Za-z0-9+/=]+/g

export function maskContent(text: string): string {
  let out = text.replace(DATA_URL, (url) => `[image, ${Math.round((url.length * 0.75) / 1024)} KB]`)
  for (const secret of SECRETS) out = out.replace(secret, "[masked]")
  return out
}
