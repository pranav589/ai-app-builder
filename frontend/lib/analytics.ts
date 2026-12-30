const PRIVATE_PATH = /^\/(workspace|admin|auth|credits|integrations)(\/|$)/

/**
 * The address to report for a page visit, or null to report nothing. Signed-in pages carry project ids, and OAuth and
 * reset links carry one-time codes in the query or hash, so only campaign tags are kept from either.
 */
export function publicPageUrl(raw: string): string | null {
  const url = new URL(raw)
  if (PRIVATE_PATH.test(url.pathname)) return null
  // An app shared by link isn't listed anywhere, so its address isn't reported either. Our own templates are public.
  if (url.pathname.startsWith("/p/") && !url.pathname.startsWith("/p/template-")) return null
  for (const key of [...url.searchParams.keys()]) if (!key.startsWith("utm_")) url.searchParams.delete(key)
  url.hash = ""
  return url.toString()
}
