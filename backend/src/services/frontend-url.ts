/** Where the browser app lives; redirects from the backend (OAuth returns, connect callbacks) land here. */
export const FRONTEND_URL = (process.env.FRONTEND_URL || process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/+$/, "")

/** The account page a connect flow started from when it wasn't a project's; the flow returns there. */
export type ConnectOrigin = "integrations"

export const connectOriginOf = (v: unknown): ConnectOrigin | undefined => (v === "integrations" ? v : undefined)

/** Where a connect flow returns, with its outcome in the query: the project's workspace, the page it started from, or home. */
export function connectReturnUrl(projectId: string, origin: ConnectOrigin | undefined, q: Record<string, string>) {
  const path = projectId ? `/workspace/${encodeURIComponent(projectId)}` : origin ? `/${origin}` : "/"
  const u = new URL(`${FRONTEND_URL}${path}`)
  for (const [k, v] of Object.entries(q)) u.searchParams.set(k, v)
  return u.toString()
}
