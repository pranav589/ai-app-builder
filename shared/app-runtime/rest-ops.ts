// A built app's REST call ("POST /collections/posts/query") as the { op, ...args } the op dispatcher
// runs (backend/src/services/app-backend/app-ops.ts). The table of routes is written out in several
// places that can't share code (the Express routes, the self-host export's server, the browser
// preview's RPC); anything that is TypeScript on this side of the boundary uses this one.
// docs/api-reference.md is the list of routes.

const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

/** `/collections/:name/:id` against `/collections/tasks/t1` gives { name: "tasks", id: "t1" }; a different shape is null. */
export function matchPath(pattern: string, path: string): Record<string, string> | null {
  const want = pattern.split("/").filter(Boolean)
  const have = path.split("?")[0].split("/").filter(Boolean)
  if (want.length !== have.length) return null
  const params: Record<string, string> = {}
  for (let i = 0; i < want.length; i++) {
    if (want[i].startsWith(":")) params[want[i].slice(1)] = decodeURIComponent(have[i])
    else if (want[i] !== have[i]) return null
  }
  return params
}

/** The op a route means, or null when there is no such route. `data` is the request body. */
export function restToOp(method: string, url: string, data?: unknown): Record<string, unknown> | null {
  const m = method.toUpperCase()
  let p: Record<string, string> | null
  if (m === "GET" && (p = matchPath("/collections/:name", url))) return { op: "list", collection: p.name }
  // A query's filters travel in the body; spread first so a body can never override the op or collection.
  if (m === "POST" && (p = matchPath("/collections/:name/query", url))) return { ...obj(data), op: "query", collection: p.name }
  if (m === "POST" && (p = matchPath("/collections/:name", url))) return { op: "insert", collection: p.name, values: obj(data) }
  if (m === "GET" && (p = matchPath("/collections/:name/:id", url))) return { op: "get", collection: p.name, id: p.id }
  if (m === "PATCH" && (p = matchPath("/collections/:name/:id", url))) return { op: "update", collection: p.name, id: p.id, patch: obj(data) }
  if (m === "DELETE" && (p = matchPath("/collections/:name/:id", url))) return { op: "remove", collection: p.name, id: p.id }
  if (m === "GET" && matchPath("/settings", url)) return { op: "settings" }
  if (m === "PUT" && (p = matchPath("/settings/:key", url))) return { op: "setSetting", key: p.key, value: obj(data).value }
  if (m === "POST" && matchPath("/auth/sign-up", url)) return { ...obj(data), op: "auth.signUp" }
  if (m === "POST" && matchPath("/auth/sign-in", url)) return { ...obj(data), op: "auth.signIn" }
  if (m === "POST" && matchPath("/auth/sign-out", url)) return { op: "auth.signOut" }
  if (m === "POST" && matchPath("/auth/reset-password", url)) return { ...obj(data), op: "auth.resetPassword" }
  if (m === "GET" && matchPath("/auth/me", url)) return { op: "auth.current" }
  if (m === "DELETE" && matchPath("/auth/me", url)) return { op: "auth.deleteAccount" }
  if (m === "POST" && matchPath("/uploads", url)) return { op: "upload", dataUrl: obj(data).dataUrl }
  return null
}
