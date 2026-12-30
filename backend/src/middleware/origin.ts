import type { Request, Response, NextFunction } from "express"

// Frontend and backend are now different origins by design (different ports in dev,
// different subdomains in prod), so a mutating request's Origin header never equals
// this server's own Host -- the old single-app same-origin check (Origin.host === Host)
// cannot be reused as-is. Instead this validates Origin against the same trust boundary
// as CORS (the frontend's allowed origins), which is the correct equivalent for a split
// frontend/backend: it still blocks a cross-site <form> POST (which never triggers a CORS
// preflight and ignores what CORS would let the browser *read*), while still allowing the
// real frontend's calls through.
const allowedOrigins = [
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  // Two addresses can serve the frontend: the site (FRONTEND_URL) and the one OAuth callbacks and exported apps were
  // registered with (NEXT_PUBLIC_APP_URL), where a tab may still be open after the site moved.
  ...[process.env.FRONTEND_URL, process.env.NEXT_PUBLIC_APP_URL].filter((u): u is string => Boolean(u)).map((u) => u.replace(/\/+$/, "")),
]

/**
 * Outside production, any origin: local dev runs frontend/backend on different ports with no fixed set of LAN
 * addresses (this also drives index.ts's credentialed cors()). In production only the configured frontend addresses are trusted,
 * matched exactly: a prefix or suffix test on the string would also accept hosts like "http://10.evil.com".
 */
export function isAllowedOrigin(origin: string): boolean {
  if (process.env.NODE_ENV !== "production") return true
  return allowedOrigins.includes(origin)
}

/** Rejects cross-site requests. A request with no Origin (non-browser client, or a browser omitting it on some same-site requests) is allowed, same as the old isSameOrigin. */
export function requireTrustedOrigin(req: Request, res: Response, next: NextFunction) {
  const origin = req.headers.origin
  if (origin && !isAllowedOrigin(origin)) {
    res.status(400).json({ error: "Bad request" })
    return
  }
  next()
}

/** requireTrustedOrigin, plus rejects non-JSON bodies (for routes that only ever expect application/json). */
export function requireTrustedOriginJson(req: Request, res: Response, next: NextFunction) {
  const origin = req.headers.origin
  if (origin && !isAllowedOrigin(origin)) {
    res.status(400).json({ error: "Bad request" })
    return
  }
  if (!(req.headers["content-type"] ?? "").includes("application/json")) {
    res.status(400).json({ error: "Bad request" })
    return
  }
  next()
}
